"""Offline tests for Excess-Green canopy detection, tree masks and water buffering."""

from __future__ import annotations

import math

import numpy as np
from shapely.geometry import Polygon, box

from baker.constants import (
    EXG_MIN,
    GREEN_RATIO_MIN,
    MAX_TREES_PER_CHUNK,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
)
from baker.elevation import ElevationField
from baker.geo import ChunkCell, local_to_lat_lon
from baker.vegetation import (
    detect_canopy_from_raster,
    excess_green_mask,
    extract_trees_for_chunk,
)
from baker.water import clip_water_to_chunks, parse_overpass_water

CELL = ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=250.0, min_z=-250.0, max_z=250.0)
FIELD = ElevationField(heights=np.full((32, 32), 25.0), zoom=15, origin_px_x=0.0, origin_px_y=0.0)


def _base_image(size: int = 256) -> np.ndarray:
    return np.full((size, size, 3), (95, 95, 90), dtype=np.uint8)


def _paint_rect(image: np.ndarray, col0: int, row0: int, col1: int, row1: int, rgb=(40, 150, 45)) -> None:
    image[row0:row1, col0:col1] = rgb


def _pixel_center(col: float, row: float, size: int = 256) -> tuple[float, float]:
    x = -250.0 + col / (size - 1) * 500.0
    z = -250.0 + row / (size - 1) * 500.0
    return x, z


def test_excess_green_mask_finds_green_blobs_on_gray_background() -> None:
    image = _base_image(128)
    _paint_rect(image, 20, 20, 40, 40)
    _paint_rect(image, 90, 80, 110, 100)
    # Add gray concrete, dark shadow, and bright white that must not count as canopy.
    _paint_rect(image, 0, 60, 10, 70, (128, 128, 128))
    _paint_rect(image, 0, 90, 10, 100, (10, 10, 10))
    _paint_rect(image, 0, 105, 10, 115, (250, 250, 250))
    mask = excess_green_mask(image)
    assert mask[30, 30]
    assert mask[90, 100]
    assert not mask[65, 5]
    assert not mask[95, 5]
    assert not mask[110, 5]
    # Formula sanity with the constants.
    rgb = np.array([[[60, 150, 80]]], dtype=np.uint8)
    exg = 2 * 150 - 60 - 80
    ratio = 150 / (60 + 150 + 80 + 1)
    assert exg >= EXG_MIN and ratio >= GREEN_RATIO_MIN
    assert bool(excess_green_mask(rgb)[0, 0])


def test_trees_detected_on_green_blobs() -> None:
    image = _base_image(256)
    _paint_rect(image, 40, 40, 64, 64)
    _paint_rect(image, 160, 160, 184, 184)
    trees = extract_trees_for_chunk(
        "c_0_0", image, CELL, 500.0, [], [], [], FIELD, 25.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    assert len(trees) >= 2
    center_a = _pixel_center(52, 52)
    center_b = _pixel_center(172, 172)
    near_a = [t for t in trees if math.hypot(t["x"] - center_a[0], t["z"] - center_a[1]) < 20.0]
    near_b = [t for t in trees if math.hypot(t["x"] - center_b[0], t["z"] - center_b[1]) < 20.0]
    assert near_a and near_b
    for tree in trees:
        for key in (
            "id",
            "kind",
            "x",
            "z",
            "elevationMeters",
            "heightMeters",
            "canopyRadiusMeters",
            "rotationDeg",
            "rgb",
        ):
            assert key in tree
        assert tree["kind"] in ("tropical_broadleaf", "palm", "mangrove_cluster")
        assert 0.0 <= tree["rotationDeg"] < 360.0
        assert len(tree["rgb"]) == 3
        assert all(0 <= int(channel) <= 255 for channel in tree["rgb"])


def test_building_and_water_masks_prevent_trees_on_roofs_or_in_water() -> None:
    image = _base_image(256)
    _paint_rect(image, 40, 40, 64, 64)
    _paint_rect(image, 160, 160, 184, 184)
    center_a = _pixel_center(52, 52)
    center_b = _pixel_center(172, 172)

    roof = box(center_a[0] - 25.0, center_a[1] - 25.0, center_a[0] + 25.0, center_a[1] + 25.0)
    trees = extract_trees_for_chunk(
        "c_0_0",
        image,
        CELL,
        500.0,
        [roof],
        [],
        [],
        FIELD,
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
    )
    assert not [
        t for t in trees if math.hypot(t["x"] - center_a[0], t["z"] - center_a[1]) < 25.0
    ]
    assert [t for t in trees if math.hypot(t["x"] - center_b[0], t["z"] - center_b[1]) < 20.0]

    pond = box(center_b[0] - 35.0, center_b[1] - 35.0, center_b[0] + 35.0, center_b[1] + 35.0)
    trees_pond = extract_trees_for_chunk(
        "c_0_0",
        image,
        CELL,
        500.0,
        [],
        [pond],
        [],
        FIELD,
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
    )
    assert not [
        t for t in trees_pond if math.hypot(t["x"] - center_b[0], t["z"] - center_b[1]) < 35.0
    ]
    assert [t for t in trees_pond if math.hypot(t["x"] - center_a[0], t["z"] - center_a[1]) < 20.0]


def test_tree_adjacent_to_creek_is_classified_mangrove_cluster() -> None:
    image = _base_image(256)
    _paint_rect(image, 160, 160, 184, 184)
    center_b = _pixel_center(172, 172)
    # Water polygon ends 8 m away from the crown center: inside the mangrove distance band.
    creek = box(center_b[0] - 40.0, center_b[1] + 8.0, center_b[0] + 40.0, center_b[1] + 24.0)
    trees = extract_trees_for_chunk(
        "c_0_0",
        image,
        CELL,
        500.0,
        [],
        [creek],
        [],
        FIELD,
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
    )
    assert trees
    assert all(t["kind"] == "mangrove_cluster" for t in trees)


def test_tree_count_is_capped_per_chunk() -> None:
    size = 1024
    image = np.full((size, size, 3), (95, 95, 90), dtype=np.uint8)
    # Checkerboard of 8 px green blocks separated by 8 px gray blocks: thousands of crowns.
    for by in range(0, size, 16):
        for bx in range(0, size, 16):
            image[by : by + 8, bx : bx + 8] = (40, 150, 45)
    trees = extract_trees_for_chunk(
        "c_0_0", image, CELL, 500.0, [], [], [], FIELD, 25.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    assert len(trees) == MAX_TREES_PER_CHUNK


def test_canopy_raster_hook_finds_peaks() -> None:
    canopy = np.zeros((32, 32), dtype=np.float64)
    canopy[10:16, 12:18] = 12.0
    canopy[22:26, 22:26] = 8.0
    blobs = detect_canopy_from_raster(canopy, CELL, 500.0)
    assert len(blobs) == 2
    assert all(blob.height_meters is not None and blob.height_meters >= 8.0 for blob in blobs)


def _local_line_geometry(points: list[tuple[float, float]]) -> list[dict]:
    geometry = []
    for x, z in points:
        coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        geometry.append({"lat": coord.lat, "lon": coord.lon})
    return geometry


def test_linear_creek_is_buffered_and_clipped_to_both_chunks() -> None:
    way = {
        "type": "way",
        "id": 501,
        "tags": {"waterway": "stream", "name": "Talon Creek"},
        "geometry": _local_line_geometry([(-60, 0), (-20, 0), (20, 0), (60, 0)]),
    }
    features = parse_overpass_water({"elements": [way]}, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert len(features) == 1
    assert features[0].kind == "creek"
    assert features[0].linear is True
    assert isinstance(features[0].geometry, Polygon)
    # 120 m creek buffered to 5 m width with round caps: area is a bit over 120 * 5.
    assert 590.0 <= features[0].geometry.area <= 700.0

    cells = [
        ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=0.0, min_z=-250.0, max_z=250.0),
        ChunkCell(gx=1, gz=0, chunk_id="c_1_0", min_x=0.0, max_x=250.0, min_z=-250.0, max_z=250.0),
    ]
    clipped = clip_water_to_chunks(
        features, cells, FIELD, 25.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    assert len(clipped["c_0_0"]) == 1
    assert len(clipped["c_1_0"]) == 1
    for cell in cells:
        polygon = clipped[cell.chunk_id][0]
        assert polygon["id"] == "w_0001"
        assert polygon["kind"] == "creek"
        assert len(polygon["rings"]) == 1
        assert len(polygon["rings"][0]) >= 3
        for x, z in polygon["rings"][0]:
            assert cell.min_x - 0.01 <= x <= cell.max_x + 0.01
            assert cell.min_z - 0.01 <= z <= cell.max_z + 0.01
            assert round(x, 2) == x and round(z, 2) == z
        # Water sits below the 25 m bank datum.
        assert polygon["waterLevelMeters"] < 0.0


def test_water_polygon_relation_keeps_kind_and_hole() -> None:
    outer = [(20, 20), (80, 20), (80, 80), (20, 80)]
    inner = [(40, 40), (60, 40), (60, 60), (40, 60)]
    relation = {
        "type": "relation",
        "id": 700,
        "tags": {"type": "multipolygon", "natural": "water", "water": "pond"},
        "members": [
            {"type": "way", "ref": 1, "role": "outer", "geometry": _local_line_geometry(outer + [outer[0]])},
            {"type": "way", "ref": 2, "role": "inner", "geometry": _local_line_geometry(inner + [inner[0]])},
        ],
    }
    features = parse_overpass_water({"elements": [relation]}, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert len(features) == 1
    assert features[0].kind == "pond"
    assert features[0].geometry.area > 0
    cell = ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=250.0, min_z=-250.0, max_z=250.0)
    clipped = clip_water_to_chunks(features, [cell], FIELD, 25.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    polygon = clipped["c_0_0"][0]
    assert len(polygon["rings"]) >= 1
    assert polygon["waterLevelMeters"] < 0.0
