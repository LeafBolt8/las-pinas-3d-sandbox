"""AWS Terrarium PNG DEM decoding, bilinear sampling and seam-matched chunk grids."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass

import numpy as np
from PIL import Image

from .constants import (
    CHUNK_ID_TEMPLATE,
    ELEVATION_DATUM_DECIMALS,
    ELEVATION_DATUM_PERCENTILE,
    ELEVATION_DECIMALS,
    ELEVATION_GRID_SIZE,
    SCHEMA_VERSION,
    TERRARIUM_OFFSET,
    TERRARIUM_TILE_URL_TEMPLATE,
    TERRARIUM_ZOOM,
    TILE_FETCH_MARGIN,
    WEB_MERCATOR_TILE_PX,
)
from .fetchers import DataFetcher, FetchError
from .geo import Bounds, ChunkCell, lat_lon_to_pixel, local_to_lat_lon


def decode_terrarium_array(rgb: np.ndarray) -> np.ndarray:
    """Decodes Terrarium RGB uint8 pixels into meters: R*256 + G + B/256 - 32768."""
    values = rgb.astype(np.float64)
    return values[..., 0] * 256.0 + values[..., 1] + values[..., 2] / 256.0 - TERRARIUM_OFFSET


def decode_terrarium_png(data: bytes) -> np.ndarray:
    try:
        image = Image.open(io.BytesIO(data)).convert("RGB")
    except Exception as error:  # noqa: BLE001 - untrusted tile bytes
        raise FetchError(f"Invalid Terrarium PNG tile: {error}") from error
    return decode_terrarium_array(np.asarray(image, dtype=np.uint8))


def encode_terrarium_png(elevation_meters: np.ndarray) -> bytes:
    """Encodes meter heights into a Terrarium RGB PNG. Used by tests and fixtures."""
    values = np.asarray(elevation_meters, dtype=np.float64) + TERRARIUM_OFFSET
    max_encodable = 255.0 * 256.0 + 255.0 + 255.0 / 256.0
    values = np.clip(values, 0.0, max_encodable)
    red = np.floor(values / 256.0)
    green = np.floor(values - red * 256.0)
    blue = np.floor((values - red * 256.0 - green) * 256.0)
    rgb = np.stack(
        [
            np.clip(red, 0, 255),
            np.clip(green, 0, 255),
            np.clip(blue, 0, 255),
        ],
        axis=-1,
    ).astype(np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(rgb, mode="RGB").save(buffer, format="PNG")
    return buffer.getvalue()


@dataclass
class ElevationField:
    """Continuous bilinear elevation field over a stitched Terrarium tile mosaic."""

    heights: np.ndarray
    zoom: int
    origin_px_x: float
    origin_px_y: float

    def sample_raw_pixel(self, px: float, py: float) -> float:
        fx = px - self.origin_px_x
        fy = py - self.origin_px_y
        rows, cols = self.heights.shape
        u = min(max(fx - 0.5, 0.0), cols - 1.0)
        v = min(max(fy - 0.5, 0.0), rows - 1.0)
        c0 = int(math.floor(u))
        r0 = int(math.floor(v))
        c1 = min(c0 + 1, cols - 1)
        r1 = min(r0 + 1, rows - 1)
        du = u - c0
        dv = v - r0
        top = self.heights[r0, c0] * (1.0 - du) + self.heights[r0, c1] * du
        bottom = self.heights[r1, c0] * (1.0 - du) + self.heights[r1, c1] * du
        return float(top * (1.0 - dv) + bottom * dv)

    def sample_raw(self, lat: float, lon: float) -> float:
        px, py = lat_lon_to_pixel(lat, lon, self.zoom)
        return self.sample_raw_pixel(px, py)

    def sample_local(
        self, x: float, z: float, origin_lat: float, origin_lon: float
    ) -> float:
        coord = local_to_lat_lon(x, z, origin_lat, origin_lon)
        return self.sample_raw(coord.lat, coord.lon)


def build_elevation_field(
    fetcher: DataFetcher,
    bounds: Bounds,
    zoom: int = TERRARIUM_ZOOM,
    url_template: str = TERRARIUM_TILE_URL_TEMPLATE,
) -> ElevationField:
    """Fetches Terrarium tiles covering the bounds (plus a one-tile margin) and decodes them."""
    from .imagery import tile_range

    tx_min, tx_max, ty_min, ty_max = tile_range(bounds, zoom, margin=TILE_FETCH_MARGIN)
    tile_px = int(WEB_MERCATOR_TILE_PX)
    rows = (ty_max - ty_min + 1) * tile_px
    cols = (tx_max - tx_min + 1) * tile_px
    heights = np.zeros((rows, cols), dtype=np.float64)

    for ty in range(ty_min, ty_max + 1):
        for tx in range(tx_min, tx_max + 1):
            url = url_template.format(z=zoom, x=tx, y=ty)
            data = fetcher.fetch_bytes(url)
            tile = decode_terrarium_png(data)
            if tile.shape != (tile_px, tile_px):
                raise FetchError(f"Unexpected Terrarium tile size {tile.shape} for {url}")
            top = (ty - ty_min) * tile_px
            left = (tx - tx_min) * tile_px
            heights[top : top + tile_px, left : left + tile_px] = tile

    return ElevationField(
        heights=heights,
        zoom=zoom,
        origin_px_x=tx_min * tile_px,
        origin_px_y=ty_min * tile_px,
    )


def sample_chunk_raw_grid(
    field: ElevationField,
    cell: ChunkCell,
    origin_lat: float,
    origin_lon: float,
    grid_size: int = ELEVATION_GRID_SIZE,
) -> list[list[float]]:
    """Samples raw DEM on the exact world vertex coordinates of a chunk grid."""
    step = (cell.max_x - cell.min_x) / (grid_size - 1)
    grid: list[list[float]] = []
    for row in range(grid_size):
        z = cell.min_z + row * step
        values: list[float] = []
        for col in range(grid_size):
            x = cell.min_x + col * step
            values.append(field.sample_local(x, z, origin_lat, origin_lon))
        grid.append(values)
    return grid


def round_coordinate(value: float, decimals: int = ELEVATION_DECIMALS) -> float:
    rounded = round(float(value), decimals)
    return 0.0 if rounded == 0.0 else rounded


def build_elevation_chunks(
    field: ElevationField,
    cells: list[ChunkCell],
    origin_lat: float,
    origin_lon: float,
    chunk_size_meters: float,
    grid_size: int = ELEVATION_GRID_SIZE,
) -> tuple[float, dict[str, dict[str, object]]]:
    """Builds the regional datum and every seam-matched chunk elevation payload."""
    raw_grids: dict[str, list[list[float]]] = {}
    all_samples: list[float] = []
    for cell in cells:
        grid = sample_chunk_raw_grid(field, cell, origin_lat, origin_lon, grid_size)
        raw_grids[cell.chunk_id] = grid
        for row in grid:
            all_samples.extend(row)
    if not all_samples:
        raise FetchError("No elevation samples were collected")
    base_elevation = round(
        float(np.percentile(np.asarray(all_samples, dtype=np.float64), ELEVATION_DATUM_PERCENTILE)),
        ELEVATION_DATUM_DECIMALS,
    )
    payloads: dict[str, dict[str, object]] = {}
    for cell in cells:
        grid = raw_grids[cell.chunk_id]
        heights: list[float] = []
        for row in grid:
            for raw in row:
                heights.append(round_coordinate(raw - base_elevation))
        payloads[cell.chunk_id] = {
            "schemaVersion": SCHEMA_VERSION,
            "chunkId": cell.chunk_id,
            "gridSize": grid_size,
            "gridWidth": grid_size,
            "gridHeight": grid_size,
            "chunkSizeMeters": int(round(chunk_size_meters)),
            "baseElevationMeters": float(base_elevation),
            "minElevationMeters": min(heights),
            "maxElevationMeters": max(heights),
            "heightsMeters": heights,
        }
    return float(base_elevation), payloads
