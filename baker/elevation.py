"""AWS Terrarium PNG DEM decoding, bilinear sampling and seam-matched chunk grids."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image

from .constants import (
    CHUNK_ID_TEMPLATE,
    CREEK_CARVE_BANK_BLEND_METERS,
    CREEK_CARVE_DEPTH_METERS,
    ELEVATION_DATUM_DECIMALS,
    ELEVATION_DATUM_PERCENTILE,
    ELEVATION_DECIMALS,
    ELEVATION_GRID_SIZE,
    SCHEMA_VERSION,
    TERRARIUM_OFFSET,
    TERRARIUM_TILE_URL_TEMPLATE,
    TERRARIUM_ZOOM,
    TERRAIN_OUTLIER_HIGH_PCT,
    TERRAIN_OUTLIER_LOW_PCT,
    TERRAIN_OUTLIER_MARGIN_METERS,
    TERRAIN_PAD_BLEND_METERS,
    TERRAIN_SMOOTH_SIGMA_METERS,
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


EARTH_CIRCUMFERENCE_METERS = 40_075_016.686


def meters_per_pixel(zoom: int, lat: float) -> float:
    """Returns Web Mercator ground resolution in meters per pixel at a latitude."""
    return (
        EARTH_CIRCUMFERENCE_METERS
        * math.cos(math.radians(lat))
        / (WEB_MERCATOR_TILE_PX * (2**zoom))
    )


def _gaussian_blur_2d(values: np.ndarray, sigma_px: float) -> np.ndarray:
    """Separable Gaussian blur in pure numpy (edge padding, normalized kernel)."""
    if sigma_px <= 0.0:
        return values
    radius = max(1, int(math.ceil(3.0 * sigma_px)))
    offsets = np.arange(-radius, radius + 1, dtype=np.float64)
    kernel = np.exp(-0.5 * (offsets / sigma_px) ** 2)
    kernel /= kernel.sum()
    rows, cols = values.shape
    padded_x = np.pad(values, ((0, 0), (radius, radius)), mode="edge")
    blurred_x = np.zeros_like(values)
    for index, weight in enumerate(kernel):
        blurred_x += weight * padded_x[:, index : index + cols]
    padded_y = np.pad(blurred_x, ((radius, radius), (0, 0)), mode="edge")
    blurred = np.zeros_like(blurred_x)
    for index, weight in enumerate(kernel):
        blurred += weight * padded_y[index : index + rows, :]
    return blurred


def smooth_urban_dem(
    field: ElevationField,
    origin_lat: float,
    sigma_meters: float = TERRAIN_SMOOTH_SIGMA_METERS,
) -> ElevationField:
    """Clips DSM crater/roof outliers and blurs the continuous region DEM."""
    heights = np.asarray(field.heights, dtype=np.float64).copy()
    finite = heights[np.isfinite(heights)]
    if finite.size > 0:
        low = float(np.percentile(finite, TERRAIN_OUTLIER_LOW_PCT)) - TERRAIN_OUTLIER_MARGIN_METERS
        high = float(np.percentile(finite, TERRAIN_OUTLIER_HIGH_PCT)) + TERRAIN_OUTLIER_MARGIN_METERS
        heights = np.clip(heights, low, high)
        sigma_px = sigma_meters / max(meters_per_pixel(field.zoom, origin_lat), 1e-6)
        heights = _gaussian_blur_2d(heights, sigma_px)
    return ElevationField(
        heights=heights,
        zoom=field.zoom,
        origin_px_x=field.origin_px_x,
        origin_px_y=field.origin_px_y,
    )


def carve_water_channels(
    field: ElevationField,
    water_polygons: list[Any],
    origin_lat: float,
    origin_lon: float,
    depth_meters: float = CREEK_CARVE_DEPTH_METERS,
    blend_meters: float = CREEK_CARVE_BANK_BLEND_METERS,
    pad_polygons: list[Any] | None = None,
) -> ElevationField:
    """Depresses the continuous region DEM inside water polygons with a cosine bank feather.

    Runs before chunk slicing so every chunk seam stays bit-identical. Building pads are
    excluded from carving so leveled pads are never cut by a channel.
    """
    usable = [
        polygon
        for polygon in water_polygons
        if polygon is not None and not polygon.is_empty and polygon.geom_type == "Polygon"
    ]
    if not usable:
        return field
    import shapely
    from shapely.geometry import Polygon, MultiPolygon
    from shapely.ops import unary_union

    from .geo import lat_lon_to_pixel, local_to_lat_lon

    heights = np.asarray(field.heights, dtype=np.float64).copy()
    rows, cols = heights.shape
    mpp = max(meters_per_pixel(field.zoom, origin_lat), 1e-6)
    blend_px = blend_meters / mpp
    pad_union = None
    if pad_polygons:
        usable_pads = [pad for pad in pad_polygons if pad is not None and not pad.is_empty]
        if usable_pads:
            try:
                pad_union = unary_union(usable_pads)
            except Exception:  # noqa: BLE001 - untrusted geometry
                pad_union = None

    def _pixel_ring(ring: Any) -> list[tuple[float, float]]:
        pixels: list[tuple[float, float]] = []
        for x, z in ring.coords:
            coord = local_to_lat_lon(float(x), float(z), origin_lat, origin_lon)
            px, py = lat_lon_to_pixel(coord.lat, coord.lon, field.zoom)
            pixels.append((px - field.origin_px_x - 0.5, py - field.origin_px_y - 0.5))
        return pixels

    regions: list[Polygon] = []
    for water in usable:
        region = water
        if pad_union is not None and not pad_union.is_empty:
            try:
                region = water.difference(pad_union)
            except Exception:  # noqa: BLE001 - untrusted geometry
                region = water
        if region is None or region.is_empty:
            continue
        if isinstance(region, Polygon):
            regions.append(region)
        elif isinstance(region, MultiPolygon):
            regions.extend(region.geoms)
        else:
            regions.extend(
                geom for geom in getattr(region, "geoms", []) if isinstance(geom, Polygon)
            )

    for region in regions:
        outer = _pixel_ring(region.exterior)
        if len(outer) < 3:
            continue
        holes = [_pixel_ring(interior) for interior in region.interiors]
        try:
            polygon_px = Polygon(outer, holes)
        except Exception:  # noqa: BLE001 - untrusted geometry
            continue
        if polygon_px.is_empty or polygon_px.area <= 0.0:
            continue
        min_x, min_y, max_x, max_y = polygon_px.bounds
        col0 = max(0, int(math.floor(min_x - blend_px)))
        col1 = min(cols - 1, int(math.ceil(max_x + blend_px)))
        row0 = max(0, int(math.floor(min_y - blend_px)))
        row1 = min(rows - 1, int(math.ceil(max_y + blend_px)))
        if col1 < col0 or row1 < row0:
            continue
        grid_cols, grid_rows = np.meshgrid(
            np.arange(col0, col1 + 1, dtype=np.float64),
            np.arange(row0, row1 + 1, dtype=np.float64),
        )
        points = shapely.points(grid_cols.ravel(), grid_rows.ravel())
        distance_m = shapely.distance(points, polygon_px).reshape(grid_cols.shape) * mpp
        weight = np.zeros_like(distance_m)
        weight[distance_m <= 0.0] = 1.0
        feather = (distance_m > 0.0) & (distance_m < blend_meters)
        weight[feather] = 0.5 * (
            1.0 + np.cos(np.pi * distance_m[feather] / blend_meters)
        )
        block = heights[row0 : row1 + 1, col0 : col1 + 1]
        heights[row0 : row1 + 1, col0 : col1 + 1] = block - depth_meters * weight
    return ElevationField(
        heights=heights,
        zoom=field.zoom,
        origin_px_x=field.origin_px_x,
        origin_px_y=field.origin_px_y,
    )


def level_large_building_pads(
    field: ElevationField,
    pad_polygons: list[Any],
    origin_lat: float,
    origin_lon: float,
    blend_meters: float = TERRAIN_PAD_BLEND_METERS,
) -> ElevationField:
    """Levels the continuous DEM beneath large building pads with a cosine feather apron."""
    if not pad_polygons:
        return field
    import shapely
    from shapely.geometry import Polygon

    from .geo import lat_lon_to_pixel, local_to_lat_lon

    heights = np.asarray(field.heights, dtype=np.float64).copy()
    rows, cols = heights.shape
    mpp = max(meters_per_pixel(field.zoom, origin_lat), 1e-6)
    blend_px = blend_meters / mpp
    for pad in pad_polygons:
        if pad is None or pad.is_empty or pad.area <= 0.0:
            continue
        ring_pixels: list[tuple[float, float]] = []
        for x, z in pad.exterior.coords:
            coord = local_to_lat_lon(x, z, origin_lat, origin_lon)
            px, py = lat_lon_to_pixel(coord.lat, coord.lon, field.zoom)
            ring_pixels.append(
                (px - field.origin_px_x - 0.5, py - field.origin_px_y - 0.5)
            )
        if len(ring_pixels) < 3:
            continue
        try:
            pad_px = Polygon(ring_pixels)
        except Exception:  # noqa: BLE001 - untrusted geometry
            continue
        if pad_px.is_empty or pad_px.area <= 0.0:
            continue
        min_x, min_y, max_x, max_y = pad_px.bounds
        col0 = max(0, int(math.floor(min_x - blend_px)))
        col1 = min(cols - 1, int(math.ceil(max_x + blend_px)))
        row0 = max(0, int(math.floor(min_y - blend_px)))
        row1 = min(rows - 1, int(math.ceil(max_y + blend_px)))
        if col1 < col0 or row1 < row0:
            continue
        grid_cols, grid_rows = np.meshgrid(
            np.arange(col0, col1 + 1, dtype=np.float64),
            np.arange(row0, row1 + 1, dtype=np.float64),
        )
        points = shapely.points(grid_cols.ravel(), grid_rows.ravel())
        inside = shapely.contains(pad_px, points).reshape(grid_cols.shape)
        block = heights[row0 : row1 + 1, col0 : col1 + 1]
        target = float(np.median(block[inside])) if inside.any() else float(np.median(block))
        distance_m = shapely.distance(points, pad_px).reshape(grid_cols.shape) * mpp
        weight = np.zeros_like(distance_m)
        weight[distance_m <= 0.0] = 1.0
        feather = (distance_m > 0.0) & (distance_m < blend_meters)
        weight[feather] = 0.5 * (1.0 + np.cos(np.pi * distance_m[feather] / blend_meters))
        heights[row0 : row1 + 1, col0 : col1 + 1] = block * (1.0 - weight) + target * weight
    return ElevationField(
        heights=heights,
        zoom=field.zoom,
        origin_px_x=field.origin_px_x,
        origin_px_y=field.origin_px_y,
    )
