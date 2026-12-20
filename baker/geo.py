"""Coordinate contract and Web Mercator tile math. Mirrors src/lib/geo/projection.ts."""

from __future__ import annotations

import math
from dataclasses import dataclass

from .constants import (
    CHUNK_ID_TEMPLATE,
    DEFAULT_CHUNK_SIZE_METERS,
    MAX_MERCATOR_LAT,
    METERS_PER_DEG_LAT,
    WEB_MERCATOR_TILE_PX,
)


@dataclass(frozen=True)
class Bounds:
    min_lat: float
    min_lon: float
    max_lat: float
    max_lon: float


@dataclass(frozen=True)
class LocalXZ:
    x: float
    z: float


@dataclass(frozen=True)
class LatLon:
    lat: float
    lon: float


@dataclass(frozen=True)
class ChunkCell:
    gx: int
    gz: int
    chunk_id: str
    min_x: float
    max_x: float
    min_z: float
    max_z: float

    @property
    def center_x(self) -> float:
        return (self.min_x + self.max_x) / 2.0

    @property
    def center_z(self) -> float:
        return (self.min_z + self.max_z) / 2.0

    def contains(self, x: float, z: float) -> bool:
        return self.min_x <= x < self.max_x and self.min_z <= z < self.max_z


def meters_per_deg_lon(origin_lat: float) -> float:
    return METERS_PER_DEG_LAT * math.cos(math.radians(origin_lat))


def _canonical_zero(value: float) -> float:
    return 0.0 if value == 0.0 else value


def lat_lon_to_local(
    lat: float, lon: float, origin_lat: float, origin_lon: float
) -> LocalXZ:
    """WGS84 lat/lon -> local meters. +X = East, -Z = North."""
    x = (lon - origin_lon) * meters_per_deg_lon(origin_lat)
    z = -(lat - origin_lat) * METERS_PER_DEG_LAT
    return LocalXZ(_canonical_zero(x), _canonical_zero(z))


def local_to_lat_lon(
    x: float, z: float, origin_lat: float, origin_lon: float
) -> LatLon:
    """Local meters -> WGS84 lat/lon. Exact inverse of lat_lon_to_local."""
    lat = origin_lat - z / METERS_PER_DEG_LAT
    lon = origin_lon + x / meters_per_deg_lon(origin_lat)
    return LatLon(lat, lon)


def _clamp_lat(lat: float) -> float:
    return max(-MAX_MERCATOR_LAT, min(MAX_MERCATOR_LAT, lat))


def lat_lon_to_tile_xy(lat: float, lon: float, zoom: int) -> tuple[float, float]:
    """Fractional Web Mercator tile coordinates at zoom."""
    n = float(2**zoom)
    x = (lon + 180.0) / 360.0 * n
    lat_rad = math.radians(_clamp_lat(lat))
    y = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    return x, y


def tile_xy_to_lat_lon(tx: float, ty: float, zoom: int) -> tuple[float, float]:
    """Fractional Web Mercator tile coordinates -> (lat, lon)."""
    n = float(2**zoom)
    lon = tx / n * 360.0 - 180.0
    lat_rad = math.atan(math.sinh(math.pi * (1.0 - 2.0 * ty / n)))
    return math.degrees(lat_rad), lon


def lat_lon_to_pixel(lat: float, lon: float, zoom: int) -> tuple[float, float]:
    """Global Web Mercator pixel coordinates (256 px tiles) at zoom."""
    tx, ty = lat_lon_to_tile_xy(lat, lon, zoom)
    return tx * WEB_MERCATOR_TILE_PX, ty * WEB_MERCATOR_TILE_PX


def pixel_to_lat_lon(px: float, py: float, zoom: int) -> tuple[float, float]:
    """Global Web Mercator pixel coordinates -> (lat, lon)."""
    tile = WEB_MERCATOR_TILE_PX
    return tile_xy_to_lat_lon(px / tile, py / tile, zoom)


def compute_chunk_grid(
    bounds: Bounds,
    origin_lat: float,
    origin_lon: float,
    chunk_size_meters: float = DEFAULT_CHUNK_SIZE_METERS,
) -> tuple[int, int, list[ChunkCell]]:
    """Computes the centered chunk grid covering the bounds. Cols West->East, rows North->South."""
    if bounds.min_lat >= bounds.max_lat or bounds.min_lon >= bounds.max_lon:
        raise ValueError("Bounds must have min < max for lat and lon")
    north_west = lat_lon_to_local(bounds.max_lat, bounds.min_lon, origin_lat, origin_lon)
    south_east = lat_lon_to_local(bounds.min_lat, bounds.max_lon, origin_lat, origin_lon)
    width = south_east.x - north_west.x
    depth = south_east.z - north_west.z
    cols = max(1, int(round(width / chunk_size_meters)))
    rows = max(1, int(round(depth / chunk_size_meters)))
    half_width = (cols * chunk_size_meters) / 2.0
    half_depth = (rows * chunk_size_meters) / 2.0
    cells: list[ChunkCell] = []
    for gz in range(rows):
        for gx in range(cols):
            min_x = gx * chunk_size_meters - half_width
            min_z = gz * chunk_size_meters - half_depth
            cells.append(
                ChunkCell(
                    gx=gx,
                    gz=gz,
                    chunk_id=CHUNK_ID_TEMPLATE.format(gx=gx, gz=gz),
                    min_x=min_x,
                    max_x=min_x + chunk_size_meters,
                    min_z=min_z,
                    max_z=min_z + chunk_size_meters,
                )
            )
    return cols, rows, cells


def local_to_chunk_cell(
    x: float, z: float, cells: list[ChunkCell]
) -> ChunkCell | None:
    """Returns the chunk cell containing a local point, or None when outside."""
    for cell in cells:
        if cell.contains(x, z):
            return cell
    return None
