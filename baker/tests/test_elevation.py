"""Offline tests for Terrarium decoding, datum subtraction and chunk seam parity."""

from __future__ import annotations

import numpy as np

from baker.constants import (
    DEFAULT_CHUNK_SIZE_METERS,
    ELEVATION_GRID_SIZE,
    PILOT_BOUNDS,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
    TERRARIUM_ZOOM,
)
from baker.elevation import (
    ElevationField,
    build_elevation_chunks,
    build_elevation_field,
    decode_terrarium_array,
    decode_terrarium_png,
    encode_terrarium_png,
)
from baker.geo import Bounds, compute_chunk_grid


class TerrariumStubFetcher:
    """Serves one synthetic Terrarium tile for every tile URL."""

    def __init__(self, png_bytes: bytes) -> None:
        self.png_bytes = png_bytes
        self.calls = 0

    def fetch_bytes(self, url: str, *, cache_key: str | None = None) -> bytes:
        del cache_key
        assert "terrarium" in url
        self.calls += 1
        return self.png_bytes

    def fetch_text(self, url: str, *, cache_key: str | None = None) -> str:
        raise AssertionError("binary only")


def test_terrarium_rgb_decoding_is_exact() -> None:
    rgb = np.array(
        [
            [128, 0, 0],  # 0 m (sea level)
            [128, 12, 128],  # 12.5 m
            [128, 150, 64],  # 150.25 m
        ],
        dtype=np.uint8,
    )
    decoded = decode_terrarium_array(rgb)
    assert abs(decoded[0] - 0.0) < 1e-9
    assert abs(decoded[1] - 12.5) < 1e-9
    assert abs(decoded[2] - 150.25) < 1e-9


def test_terrarium_png_round_trip() -> None:
    heights = np.array(
        [[0.0, 12.5, 150.25], [3.75, 40.0, 999.5]], dtype=np.float64
    )
    png = encode_terrarium_png(heights)
    decoded = decode_terrarium_png(png)
    assert decoded.shape == heights.shape
    assert np.max(np.abs(decoded - heights)) < 0.01


def test_elevation_field_bilinear_sampling_and_datum() -> None:
    field = ElevationField(heights=np.full((64, 64), 42.0), zoom=15, origin_px_x=0.0, origin_px_y=0.0)
    assert field.sample_raw_pixel(10.0, 10.0) == 42.0
    gradient = ElevationField(
        heights=np.array([[10.0, 20.0], [30.0, 40.0]]), zoom=15, origin_px_x=0.0, origin_px_y=0.0
    )
    # Pixel (1.0, 1.0) is the center of pixel index (0, 0): u = 0.5, v = 0.5.
    assert abs(gradient.sample_raw_pixel(1.0, 1.0) - 25.0) < 1e-9
    assert abs(gradient.sample_raw_pixel(0.0, 0.0) - 10.0) < 1e-9
    assert abs(gradient.sample_raw_pixel(2.0, 2.0) - 40.0) < 1e-9


def test_build_elevation_field_from_stub_tiles() -> None:
    heights = np.full((256, 256), 33.0)
    heights[:, 128:] = 45.0
    png = encode_terrarium_png(heights)
    fetcher = TerrariumStubFetcher(png)
    bounds = Bounds(min_lat=14.426, min_lon=121.002, max_lat=14.438, max_lon=121.014)
    field = build_elevation_field(fetcher, bounds, TERRARIUM_ZOOM)
    assert fetcher.calls >= 1
    assert field.heights.shape[0] >= 256 and field.heights.shape[1] >= 256
    sample = field.sample_raw_pixel(field.origin_px_x + 10.0, field.origin_px_y + 10.0)
    assert abs(sample - 33.0) < 0.01


def test_shared_edges_match_exactly_across_adjacent_chunks() -> None:
    bounds = Bounds(**PILOT_BOUNDS)
    cols, rows, cells = compute_chunk_grid(
        bounds, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, DEFAULT_CHUNK_SIZE_METERS
    )
    assert (cols, rows) == (3, 3)

    # Synthetic regional DEM field with a smooth non-planar surface.
    x = np.linspace(0.0, 1.0, 512)[None, :]
    y = np.linspace(0.0, 1.0, 512)[:, None]
    heights = 12.0 + 25.0 * x + 18.0 * y + 7.5 * np.sin(x * 9.0) * np.cos(y * 7.0)
    field = ElevationField(
        heights=heights, zoom=15, origin_px_x=0.0, origin_px_y=0.0
    )
    # Place the field origin so the pilot region samples the middle of the array.
    from baker.geo import lat_lon_to_pixel

    px, py = lat_lon_to_pixel(PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, 15)
    field = ElevationField(
        heights=heights, zoom=15, origin_px_x=px - 256.0, origin_px_y=py - 256.0
    )

    base, payloads = build_elevation_chunks(
        field, cells, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, DEFAULT_CHUNK_SIZE_METERS
    )
    assert isinstance(base, float)
    for cell in cells:
        payload = payloads[cell.chunk_id]
        assert payload["gridSize"] == ELEVATION_GRID_SIZE
        assert len(payload["heightsMeters"]) == ELEVATION_GRID_SIZE * ELEVATION_GRID_SIZE
        assert payload["minElevationMeters"] == min(payload["heightsMeters"])
        assert payload["maxElevationMeters"] == max(payload["heightsMeters"])

    max_vertical_seam_diff = 0.0
    max_horizontal_seam_diff = 0.0
    size = ELEVATION_GRID_SIZE
    for cell in cells:
        grid = payloads[cell.chunk_id]["heightsMeters"]
        east = payloads.get(f"c_{cell.gx + 1}_{cell.gz}")
        if cell.gx + 1 < cols and east is not None:
            east_grid = east["heightsMeters"]
            for row in range(size):
                max_vertical_seam_diff = max(
                    max_vertical_seam_diff,
                    abs(grid[row * size + (size - 1)] - east_grid[row * size]),
                )
        south = payloads.get(f"c_{cell.gx}_{cell.gz + 1}")
        if cell.gz + 1 < rows and south is not None:
            south_grid = south["heightsMeters"]
            for col in range(size):
                max_horizontal_seam_diff = max(
                    max_horizontal_seam_diff,
                    abs(grid[(size - 1) * size + col] - south_grid[col]),
                )
    assert max_vertical_seam_diff == 0.0
    assert max_horizontal_seam_diff == 0.0

    # Datum subtraction: the minimum local height sits close to zero.
    global_min = min(
        min(payload["heightsMeters"]) for payload in payloads.values()
    )
    global_max = max(
        max(payload["heightsMeters"]) for payload in payloads.values()
    )
    # The datum is the 5th percentile, so the lowest sample may sit below zero.
    assert -8.0 <= global_min <= 0.0
    assert global_max > global_min


def test_urban_dem_smoothing_and_pad_leveling_remove_dsm_artifacts_with_zero_seams() -> None:
    from shapely.geometry import Polygon

    from baker.constants import TERRAIN_PAD_BLEND_METERS, TERRAIN_PAD_MIN_AREA_SQM
    from baker.elevation import level_large_building_pads, smooth_urban_dem
    from baker.geo import lat_lon_to_pixel, local_to_lat_lon

    zoom = TERRARIUM_ZOOM
    size = 640
    center_px, center_py = lat_lon_to_pixel(PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, zoom)
    origin_x = center_px - size / 2.0
    origin_y = center_py - size / 2.0

    # Gentle natural slope (~3 m across the region) plus a bumpy parking lot.
    base = 18.0 + np.linspace(0.0, 3.0, size)[None, :] * np.ones((size, 1))
    rows, cols = np.mgrid[0:size, 0:size]
    row_grid = rows.astype(np.float64) / size
    col_grid = cols.astype(np.float64) / size
    lot_bumps = 2.2 * np.sin(col_grid * 48.0) * np.cos(row_grid * 32.0)
    lot_mask = (col_grid > 0.3) & (col_grid < 0.7) & (row_grid > 0.3) & (row_grid < 0.7)
    heights = base + np.where(lot_mask, lot_bumps, 0.0)
    # Isolated DSM artifacts: a deep crater pit and a tall roof mound.
    pit_row, pit_col = 150, 150
    mound_row, mound_col = 470, 470
    heights[pit_row, pit_col] -= 10.0
    heights[mound_row, mound_col] += 14.0
    field = ElevationField(
        heights=heights, zoom=zoom, origin_px_x=origin_x, origin_px_y=origin_y
    )

    # Pad polygon in local meters, derived from the pixel lot rectangle.
    def index_to_local(col: int, row: int) -> tuple[float, float]:
        px = origin_x + col + 0.5
        py = origin_y + row + 0.5
        lat = (1.0 - py / (256.0 * (2**zoom))) * 360.0 - 180.0
        lat = 180.0 / np.pi * (2.0 * np.arctan(np.exp(lat * np.pi / 180.0)) - np.pi / 2.0)
        lon = px / (256.0 * (2**zoom)) * 360.0 - 180.0
        from baker.geo import lat_lon_to_local

        local = lat_lon_to_local(lat, lon, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        return (local.x, local.z)

    c0, r0 = int(size * 0.3), int(size * 0.3)
    c1, r1 = int(size * 0.7), int(size * 0.7)
    pad_ring = [
        index_to_local(c0, r0),
        index_to_local(c1, r0),
        index_to_local(c1, r1),
        index_to_local(c0, r1),
    ]
    pad = Polygon(pad_ring)
    assert pad.area >= TERRAIN_PAD_MIN_AREA_SQM

    smoothed = smooth_urban_dem(field, PILOT_ORIGIN_LAT)
    # The isolated crater and mound are strongly attenuated by outlier clipping + Gaussian blur.
    assert abs(smoothed.heights[pit_row, pit_col] - base[pit_row, pit_col]) < 2.0
    assert abs(smoothed.heights[mound_row, mound_col] - base[mound_row, mound_col]) < 2.0

    leveled = level_large_building_pads(
        smoothed, [pad], PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, TERRAIN_PAD_BLEND_METERS
    )
    # Peak-to-peak relief under the large pad must be nearly flat.
    sample_values = []
    for col in np.linspace(c0, c1, 24):
        for row in np.linspace(r0, r1, 24):
            x, z = index_to_local(int(col), int(row))
            sample_values.append(leveled.sample_local(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON))
    assert max(sample_values) - min(sample_values) <= 0.5

    bounds = Bounds(**PILOT_BOUNDS)
    _cols, _rows, cells = compute_chunk_grid(
        bounds, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, DEFAULT_CHUNK_SIZE_METERS
    )
    _base, payloads = build_elevation_chunks(
        leveled, cells, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, DEFAULT_CHUNK_SIZE_METERS
    )
    size_grid = ELEVATION_GRID_SIZE
    max_seam = 0.0
    for cell in cells:
        grid = payloads[cell.chunk_id]["heightsMeters"]
        east = payloads.get(f"c_{cell.gx + 1}_{cell.gz}")
        if east is not None:
            east_grid = east["heightsMeters"]
            for row in range(size_grid):
                max_seam = max(
                    max_seam,
                    abs(grid[row * size_grid + (size_grid - 1)] - east_grid[row * size_grid]),
                )
        south = payloads.get(f"c_{cell.gx}_{cell.gz + 1}")
        if south is not None:
            south_grid = south["heightsMeters"]
            for col in range(size_grid):
                max_seam = max(
                    max_seam,
                    abs(grid[(size_grid - 1) * size_grid + col] - south_grid[col]),
                )
    assert max_seam == 0.0
