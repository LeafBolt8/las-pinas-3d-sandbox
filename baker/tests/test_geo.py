"""Coordinate contract tests mirroring src/lib/geo/projection.ts."""

from __future__ import annotations

import math

import pytest

from baker.constants import (
    DEFAULT_CHUNK_SIZE_METERS,
    METERS_PER_DEG_LAT,
    PILOT_BOUNDS,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
)
from baker.geo import (
    Bounds,
    compute_chunk_grid,
    lat_lon_to_local,
    lat_lon_to_pixel,
    lat_lon_to_tile_xy,
    local_to_lat_lon,
    meters_per_deg_lon,
    pixel_to_lat_lon,
    tile_xy_to_lat_lon,
)

SAMPLE_POINTS = [
    (14.42606, 121.00154),
    (14.43954, 121.01546),
    (14.4328, 121.0085),
    (14.4352, 121.0106),
    (14.429, 121.003),
    (14.4306, 121.0068),
    (14.42606, 121.01546),
    (14.43954, 121.00154),
    (14.431111, 121.009999),
    (14.437777, 121.004444),
]


def test_origin_maps_to_zero() -> None:
    local = lat_lon_to_local(PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert local.x == 0.0
    assert local.z == 0.0
    assert not math.copysign(1.0, local.x) < 0
    assert not math.copysign(1.0, local.z) < 0


def test_axis_signs_east_is_positive_x_and_north_is_negative_z() -> None:
    east = lat_lon_to_local(PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON + 0.001, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    west = lat_lon_to_local(PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON - 0.001, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    north = lat_lon_to_local(PILOT_ORIGIN_LAT + 0.001, PILOT_ORIGIN_LON, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    south = lat_lon_to_local(PILOT_ORIGIN_LAT - 0.001, PILOT_ORIGIN_LON, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert east.x > 0 and west.x < 0
    assert north.z < 0 and south.z > 0
    assert east.z == 0.0 and north.x == 0.0
    assert math.isclose(abs(east.x), 0.001 * meters_per_deg_lon(PILOT_ORIGIN_LAT), rel_tol=1e-9)
    assert math.isclose(abs(north.z), 0.001 * METERS_PER_DEG_LAT, rel_tol=1e-9)


def test_round_trip_accuracy_below_1e_6_degrees() -> None:
    for lat, lon in SAMPLE_POINTS:
        local = lat_lon_to_local(lat, lon, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        back = local_to_lat_lon(local.x, local.z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        assert abs(back.lat - lat) < 1e-6
        assert abs(back.lon - lon) < 1e-6
        local_again = lat_lon_to_local(back.lat, back.lon, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        assert abs(local_again.x - local.x) < 1e-3
        assert abs(local_again.z - local.z) < 1e-3


def test_scale_parity_with_typescript_formula() -> None:
    scale = meters_per_deg_lon(14.4328)
    expected = METERS_PER_DEG_LAT * math.cos(14.4328 * math.pi / 180.0)
    assert math.isclose(scale, expected, rel_tol=1e-12)
    assert round(scale, 2) == 107806.81


def test_web_mercator_tile_round_trip() -> None:
    for lat, lon in SAMPLE_POINTS:
        for zoom in (15, 18):
            tx, ty = lat_lon_to_tile_xy(lat, lon, zoom)
            back_lat, back_lon = tile_xy_to_lat_lon(tx, ty, zoom)
            assert abs(back_lat - lat) < 1e-9
            assert abs(back_lon - lon) < 1e-9
            px, py = lat_lon_to_pixel(lat, lon, zoom)
            px_lat, px_lon = pixel_to_lat_lon(px, py, zoom)
            assert abs(px_lat - lat) < 1e-9
            assert abs(px_lon - lon) < 1e-9


def test_pilot_chunk_grid_is_three_by_three_centered_on_origin() -> None:
    bounds = Bounds(**PILOT_BOUNDS)
    cols, rows, cells = compute_chunk_grid(
        bounds, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, DEFAULT_CHUNK_SIZE_METERS
    )
    assert (cols, rows) == (3, 3)
    assert [cell.chunk_id for cell in cells] == [
        "c_0_0", "c_1_0", "c_2_0", "c_0_1", "c_1_1", "c_2_1", "c_0_2", "c_1_2", "c_2_2"
    ]
    first = cells[0]
    last = cells[-1]
    assert (first.gx, first.gz, first.min_x, first.max_x, first.min_z, first.max_z) == (
        0, 0, -750.0, -250.0, -750.0, -250.0
    )
    assert (last.gx, last.gz, last.min_x, last.max_x, last.min_z, last.max_z) == (
        2, 2, 250.0, 750.0, 250.0, 750.0
    )
    center = cells[4]
    assert center.chunk_id == "c_1_1"
    assert center.center_x == 0.0 and center.center_z == 0.0


def test_pilot_bounds_match_local_half_extent() -> None:
    bounds = Bounds(**PILOT_BOUNDS)
    north_west = lat_lon_to_local(
        bounds.max_lat, bounds.min_lon, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    south_east = lat_lon_to_local(
        bounds.min_lat, bounds.max_lon, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    assert abs(north_west.x + 750.0) < 1.0
    assert abs(north_west.z + 750.0) < 1.0
    assert abs(south_east.x - 750.0) < 1.0
    assert abs(south_east.z - 750.0) < 1.0


def test_chunk_grid_rejects_inverted_bounds() -> None:
    with pytest.raises(ValueError):
        compute_chunk_grid(
            Bounds(min_lat=14.44, min_lon=121.0, max_lat=14.43, max_lon=121.01),
            PILOT_ORIGIN_LAT,
            PILOT_ORIGIN_LON,
        )
