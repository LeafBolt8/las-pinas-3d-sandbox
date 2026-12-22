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


def _canopy_texture_pixels(rows: np.ndarray, cols: np.ndarray, seed: int = 7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    v = (
        42.0 * np.sin(cols * 1.05)
        + 30.0 * np.cos(rows * 0.95)
        + 14.0 * np.sin((rows + cols) * 0.6)
        + rng.normal(0.0, 3.0, size=rows.shape)
    )
    red = np.clip(36.0 + 0.30 * v, 12.0, 120.0)
    green = np.clip(72.0 + 0.72 * v, 22.0, 160.0)
    blue = np.clip(30.0 + 0.25 * v, 10.0, 90.0)
    return np.stack([red, green, blue], axis=-1).astype(np.uint8)


def _paint_canopy_patch(
    image: np.ndarray, col0: int, row0: int, col1: int, row1: int
) -> None:
    rows, cols = np.mgrid[row0:row1, col0:col1]
    image[row0:row1, col0:col1] = _canopy_texture_pixels(rows, cols, seed=row0 * 131 + col0)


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
    _paint_canopy_patch(image, 40, 40, 64, 64)
    _paint_canopy_patch(image, 160, 160, 184, 184)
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
    _paint_canopy_patch(image, 40, 40, 64, 64)
    _paint_canopy_patch(image, 160, 160, 184, 184)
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
    # Small riparian thicket patch wholly inside the 14 m mangrove distance band.
    _paint_canopy_patch(image, 169, 169, 175, 175)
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
    rows, cols = np.mgrid[0:size, 0:size]
    # Continuous textured tropical canopy: far more crowns than the per-chunk cap.
    image = _canopy_texture_pixels(rows, cols, seed=11)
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


def _canopy_vs_grass_image(size: int = 512) -> np.ndarray:
    rng = np.random.default_rng(7)
    image = np.full((size, size, 3), (118, 112, 104), dtype=np.uint8)
    # (a) Smooth bright flat grass field: high luminance, near-zero local texture.
    image[40:240, 40:240] = (108, 170, 80)
    # (b) Textured dark olive-green tropical woodland grove with sunlit/shaded crowns.
    rows, cols = np.mgrid[270:470, 280:480]
    crown_texture = (
        26.0 * np.sin(cols * 0.55)
        + 18.0 * np.cos(rows * 0.47)
        + 14.0 * np.sin((rows + cols) * 0.21)
        + rng.normal(0.0, 4.0, size=rows.shape)
    )
    red = np.clip(36.0 + 0.30 * crown_texture, 12.0, 120.0)
    green = np.clip(72.0 + 0.80 * crown_texture, 22.0, 160.0)
    blue = np.clip(30.0 + 0.25 * crown_texture, 10.0, 90.0)
    grove_pixels = np.stack([red, green, blue], axis=-1).astype(np.uint8)
    image[270:470, 280:480] = grove_pixels
    return image


def test_canopy_vs_flat_grass_separation() -> None:
    size = 512
    image = _canopy_vs_grass_image(size)
    trees = extract_trees_for_chunk(
        "c_0_0",
        image,
        CELL,
        500.0,
        [],
        [],
        [],
        FIELD,
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
    )

    def world_rect(col0: int, row0: int, col1: int, row1: int) -> tuple[float, float, float, float]:
        x0, z0 = _pixel_center(col0, row0, size)
        x1, z1 = _pixel_center(col1, row1, size)
        return min(x0, x1), min(z0, z1), max(x0, x1), max(z0, z1)

    gx0, gz0, gx1, gz1 = world_rect(45, 45, 235, 235)
    grass_trees = [
        t for t in trees if gx0 <= t["x"] <= gx1 and gz0 <= t["z"] <= gz1
    ]
    assert len(grass_trees) <= 2, f"flat grass sprouted {len(grass_trees)} stray trees"

    wx0, wz0, wx1, wz1 = world_rect(285, 275, 475, 465)
    grove_trees = [
        t for t in trees if wx0 <= t["x"] <= wx1 and wz0 <= t["z"] <= wz1
    ]
    assert len(grove_trees) >= 12, f"grove only produced {len(grove_trees)} trees"
    heights = {round(float(t["heightMeters"]), 1) for t in grove_trees}
    radii = {round(float(t["canopyRadiusMeters"]), 1) for t in grove_trees}
    assert len(heights) >= 4
    assert len(radii) >= 3


def test_creek_bank_carving_and_visible_water_level() -> None:
    from baker.constants import CREEK_CARVE_BANK_BLEND_METERS, CREEK_CARVE_DEPTH_METERS
    from baker.elevation import build_elevation_chunks, carve_water_channels
    from baker.geo import lat_lon_to_pixel
    from baker.water import WaterFeature, clip_water_to_chunks

    zoom = 15
    px, py = lat_lon_to_pixel(PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, zoom)
    heights = np.full((256, 256), 25.0, dtype=np.float64)
    field = ElevationField(heights=heights, zoom=zoom, origin_px_x=px - 128, origin_px_y=py - 128)
    creek = box(-120.0, -40.0, 120.0, 40.0)
    carved = carve_water_channels(
        field, [creek], PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    cells = [
        ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=0.0, min_z=-250.0, max_z=250.0),
        ChunkCell(gx=1, gz=0, chunk_id="c_1_0", min_x=0.0, max_x=250.0, min_z=-250.0, max_z=250.0),
    ]
    base, payloads = build_elevation_chunks(
        carved, cells, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, 500.0
    )
    left_heights = payloads["c_0_0"]["heightsMeters"]
    right_heights = payloads["c_1_0"]["heightsMeters"]
    grid_size = int(payloads["c_0_0"]["gridSize"])
    seam_diffs = []
    for row in range(grid_size):
        left_edge = left_heights[row * grid_size + (grid_size - 1)]
        right_edge = right_heights[row * grid_size + 0]
        seam_diffs.append(abs(float(left_edge) - float(right_edge)))
    assert max(seam_diffs) == 0.0

    features = [WaterFeature("creek/1", "creek", creek, False)]
    clipped = clip_water_to_chunks(
        features, cells, carved, base, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    checked = 0
    for cell in cells:
        for polygon_payload in clipped[cell.chunk_id]:
            rings = polygon_payload["rings"]
            polygon = Polygon(
                [(float(x), float(z)) for x, z in rings[0]],
                [[(float(x), float(z)) for x, z in ring] for ring in rings[1:]],
            )
            bed_samples = [
                carved.sample_local(float(x), float(z), PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON) - base
                for x, z in polygon.exterior.coords
            ]
            point = polygon.representative_point()
            bed_samples.append(
                carved.sample_local(point.x, point.y, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON) - base
            )
            min_bed = min(bed_samples)
            bank_x = cell.min_x + 25.0
            bank_z = 90.0
            bank_elevation = (
                carved.sample_local(float(bank_x), bank_z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON) - base
            )
            level = float(polygon_payload["waterLevelMeters"])
            assert level > min_bed + 0.15
            assert level < bank_elevation
            assert bank_elevation - min_bed >= CREEK_CARVE_DEPTH_METERS * 0.75
            checked += 1
    assert checked >= 2
