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
