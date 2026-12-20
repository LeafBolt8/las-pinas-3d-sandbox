"""Esri World Imagery XYZ tile mosaic and exact per-chunk satellite rendering."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass

import numpy as np
from PIL import Image

from .constants import (
    CHUNK_IMAGE_SIZE_PX,
    ESRI_TILE_URL_TEMPLATE,
    SATELLITE_RESAMPLE,
    SATELLITE_ZOOM,
    WEB_MERCATOR_TILE_PX,
)
from .fetchers import DataFetcher, FetchError
from .geo import Bounds, ChunkCell, lat_lon_to_pixel, lat_lon_to_tile_xy, local_to_lat_lon

_RESAMPLE = getattr(Image, "Resampling", Image).LANCZOS


def tile_range(
    bounds: Bounds, zoom: int, margin: int = 0
) -> tuple[int, int, int, int]:
    """Returns inclusive (tx_min, tx_max, ty_min, ty_max) tile indices covering the bounds."""
    tx_min_f, ty_min_f = lat_lon_to_tile_xy(bounds.max_lat, bounds.min_lon, zoom)
    tx_max_f, ty_max_f = lat_lon_to_tile_xy(bounds.min_lat, bounds.max_lon, zoom)
    limit = 2**zoom - 1
    tx_min = max(0, int(math.floor(tx_min_f)) - margin)
    tx_max = min(limit, int(math.floor(tx_max_f)) + margin)
    ty_min = max(0, int(math.floor(ty_min_f)) - margin)
    ty_max = min(limit, int(math.floor(ty_max_f)) + margin)
    return tx_min, tx_max, ty_min, ty_max


@dataclass
class ImageryMosaic:
    image: Image.Image
    zoom: int
    origin_px_x: float
    origin_px_y: float

    def pixel_to_lat_lon(self, px: float, py: float) -> tuple[float, float]:
        from .geo import pixel_to_lat_lon

        return pixel_to_lat_lon(px, py, self.zoom)


def build_imagery_mosaic(
    fetcher: DataFetcher,
    bounds: Bounds,
    zoom: int = SATELLITE_ZOOM,
    url_template: str = ESRI_TILE_URL_TEMPLATE,
) -> ImageryMosaic:
    """Fetches all Esri World Imagery tiles covering the bounds and stitches them."""
    tx_min, tx_max, ty_min, ty_max = tile_range(bounds, zoom)
    tile_px = int(WEB_MERCATOR_TILE_PX)
    width = (tx_max - tx_min + 1) * tile_px
    height = (ty_max - ty_min + 1) * tile_px
    mosaic = Image.new("RGB", (width, height))

    for ty in range(ty_min, ty_max + 1):
        for tx in range(tx_min, tx_max + 1):
            url = url_template.format(z=zoom, x=tx, y=ty)
            data = fetcher.fetch_bytes(url)
            try:
                tile = Image.open(io.BytesIO(data)).convert("RGB")
            except Exception as error:  # noqa: BLE001 - untrusted tile bytes
                raise FetchError(f"Invalid satellite tile image for {url}: {error}") from error
            if tile.size != (tile_px, tile_px):
                tile = tile.resize((tile_px, tile_px), _RESAMPLE)
            mosaic.paste(tile, ((tx - tx_min) * tile_px, (ty - ty_min) * tile_px))

    return ImageryMosaic(
        image=mosaic,
        zoom=zoom,
        origin_px_x=tx_min * tile_px,
        origin_px_y=ty_min * tile_px,
    )


def render_chunk_satellite(
    mosaic: ImageryMosaic,
    cell: ChunkCell,
    origin_lat: float,
    origin_lon: float,
    out_size: int = CHUNK_IMAGE_SIZE_PX,
) -> Image.Image:
    """Crops the mosaic to the exact chunk bounds and resamples to out_size x out_size.

    Row 0 is North (-Z), col 0 is West (-X).
    """
    north_west = local_to_lat_lon(cell.min_x, cell.min_z, origin_lat, origin_lon)
    south_east = local_to_lat_lon(cell.max_x, cell.max_z, origin_lat, origin_lon)
    left_px, top_px = lat_lon_to_pixel(north_west.lat, north_west.lon, mosaic.zoom)
    right_px, bottom_px = lat_lon_to_pixel(south_east.lat, south_east.lon, mosaic.zoom)
    box = (
        left_px - mosaic.origin_px_x,
        top_px - mosaic.origin_px_y,
        right_px - mosaic.origin_px_x,
        bottom_px - mosaic.origin_px_y,
    )
    mosaic_w, mosaic_h = mosaic.image.size
    if box[0] < -0.5 or box[1] < -0.5 or box[2] > mosaic_w + 0.5 or box[3] > mosaic_h + 0.5:
        raise FetchError(
            f"Chunk {cell.chunk_id} crop box {box} falls outside the imagery mosaic {mosaic.image.size}"
        )
    clamped = (
        max(0.0, box[0]),
        max(0.0, box[1]),
        min(float(mosaic_w), box[2]),
        min(float(mosaic_h), box[3]),
    )
    return mosaic.image.resize((out_size, out_size), _RESAMPLE, box=clamped)


def encode_jpeg(image: Image.Image, quality: int) -> bytes:
    buffer = io.BytesIO()
    image.convert("RGB").save(buffer, format="JPEG", quality=quality, optimize=True)
    return buffer.getvalue()


def image_to_array(image: Image.Image) -> np.ndarray:
    return np.asarray(image.convert("RGB"), dtype=np.uint8)
