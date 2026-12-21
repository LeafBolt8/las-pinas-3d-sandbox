"""Offline tests for footprints, holes, Overture merge, archetypes, heights and roof RGB."""

from __future__ import annotations

import math

import numpy as np

from baker.buildings import (
    BuildingFeature,
    build_chunk_buildings,
    classify_archetype,
    estimate_height,
    merge_overture_and_osm,
    parse_height_tags,
    parse_overpass_buildings,
    sample_roof_rgb,
)
from baker.constants import (
    ARCHETYPE_COMMERCIAL_LARGE,
    ARCHETYPE_COMMERCIAL_STRIP,
    ARCHETYPE_MIDRISE_CONDO,
    ARCHETYPE_RESIDENTIAL_HOUSE,
    HEIGHT_VARIATION_MAX,
    HEIGHT_VARIATION_MIN,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
    WALL_PALETTE,
)
from baker.elevation import ElevationField
from baker.geo import ChunkCell, lat_lon_to_local, local_to_lat_lon
from shapely.geometry import Polygon


def _way(element_id: int, local_ring: list[tuple[float, float]], tags: dict[str, str]) -> dict:
    geometry = []
    for x, z in local_ring:
        coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        geometry.append({"lat": coord.lat, "lon": coord.lon})
    return {"type": "way", "id": element_id, "tags": tags, "geometry": geometry}


def _local_ring_to_geometry(local_ring: list[tuple[float, float]]) -> list[dict]:
    geometry = []
    for x, z in local_ring:
        coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        geometry.append({"lat": coord.lat, "lon": coord.lon})
    return geometry


def _feature(source_id: str, source: str, ring: list[tuple[float, float]], tags=None) -> BuildingFeature:
    return BuildingFeature(
        source_id=source_id,
        source=source,
        polygon=Polygon(ring),
        tags=tags or {},
    )


def test_concave_l_shape_polygon_is_preserved() -> None:
    l_shape = [(0, 0), (20, 0), (20, 10), (10, 10), (10, 20), (0, 20)]
    payload = {"elements": [_way(1, l_shape, {"building": "house"})]}
    features = parse_overpass_buildings(payload, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert len(features) == 1
    polygon = features[0].polygon
    assert isinstance(polygon, Polygon)
    assert len(polygon.exterior.coords) - 1 == 6
    assert math.isclose(polygon.area, 300.0, rel_tol=1e-3)
    # The concave notch corner is retained: the bbox is 20x20 but area is only 300.
    min_x, min_z, max_x, max_z = polygon.bounds
    assert abs(min_x) < 0.05 and abs(min_z) < 0.05
    assert abs(max_x - 20.0) < 0.05 and abs(max_z - 20.0) < 0.05
    assert len(polygon.interiors) == 0


def test_multipolygon_relation_preserves_inner_courtyard_hole() -> None:
    outer = [(60, 60), (100, 60), (100, 100), (60, 100)]
    inner = [(70, 70), (90, 70), (90, 90), (70, 90)]
    relation = {
        "type": "relation",
        "id": 99,
        "tags": {"type": "multipolygon", "building": "commercial"},
        "members": [
            {"type": "way", "ref": 1, "role": "outer", "geometry": _local_ring_to_geometry(outer)},
            {"type": "way", "ref": 2, "role": "inner", "geometry": _local_ring_to_geometry(inner)},
        ],
    }
    features = parse_overpass_buildings({"elements": [relation]}, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert len(features) == 1
    polygon = features[0].polygon
    assert isinstance(polygon, Polygon)
    assert len(polygon.interiors) == 1
    assert math.isclose(polygon.area, 1200.0, rel_tol=1e-2)
    hole_area = Polygon(polygon.interiors[0]).area
    assert math.isclose(hole_area, 400.0, rel_tol=1e-2)


def test_overture_dedup_drops_overlap_and_keeps_non_overlapping_house() -> None:
    osm = [_feature("osm/1", "osm", [(0, 0), (20, 0), (20, 20), (0, 20)], {"building": "house"})]
    overlapping = _feature(
        "overture/1", "overture", [(1, 0), (21, 0), (21, 20), (1, 20)], {"building": "house"}
    )
    distant = _feature(
        "overture/2", "overture", [(200, 200), (210, 200), (210, 210), (200, 210)], {"building": "house"}
    )
    merged = merge_overture_and_osm(osm, [overlapping, distant], iou_threshold=0.25)
    assert len(merged) == 2
    assert {feature.source_id for feature in merged} == {"osm/1", "overture/2"}
    assert [feature.source for feature in merged].count("overture") == 1


def test_all_four_archetype_classifications() -> None:
    assert (
        classify_archetype({"building": "house"}, 70.0, False, None, None)
        == ARCHETYPE_RESIDENTIAL_HOUSE
    )
    assert (
        classify_archetype({"building": "retail"}, 120.0, True, None, None)
        == ARCHETYPE_COMMERCIAL_STRIP
    )
    assert (
        classify_archetype({"building": "retail"}, 2000.0, False, None, None)
        == ARCHETYPE_COMMERCIAL_LARGE
    )
    assert (
        classify_archetype({"building": "apartments"}, 800.0, False, None, 8)
        == ARCHETYPE_MIDRISE_CONDO
    )
    # Explicit tall height forces a midrise condo even without a levels tag.
    assert (
        classify_archetype({"building": "yes"}, 300.0, False, 24.0, None)
        == ARCHETYPE_MIDRISE_CONDO
    )
    # A residential house far from major roads stays residential even when large.
    assert (
        classify_archetype({"building": "house"}, 240.0, False, None, None)
        == ARCHETYPE_RESIDENTIAL_HOUSE
    )


def test_explicit_height_overrides_fallback_and_fallback_is_deterministic() -> None:
    height, levels = parse_height_tags({"height": "15 m"})
    assert height == 15.0
    assert levels is None
    height_levels, levels_levels = parse_height_tags({"building:levels": "4"})
    assert levels_levels == 4
    assert height_levels is not None and abs(height_levels - 4 * 3.1) < 1e-6

    explicit = BuildingFeature(
        source_id="osm/10",
        source="osm",
        polygon=Polygon([(0, 0), (10, 0), (10, 10), (0, 10)]),
        explicit_height_m=15.0,
    )
    assert estimate_height(ARCHETYPE_COMMERCIAL_LARGE, 2000.0, explicit) == 15.0

    fallback = BuildingFeature(
        source_id="osm/11",
        source="osm",
        polygon=Polygon([(0, 0), (16, 0), (16, 15), (0, 15)]),
    )
    first = estimate_height(ARCHETYPE_RESIDENTIAL_HOUSE, 240.0, fallback)
    second = estimate_height(ARCHETYPE_RESIDENTIAL_HOUSE, 240.0, fallback)
    assert first == second
    assert 7.5 * HEIGHT_VARIATION_MIN <= first <= 7.5 * HEIGHT_VARIATION_MAX
    assert first not in (4.5, 6.0)
    # Different ids vary the stepped height fallback deterministically.
    small = BuildingFeature(
        source_id="osm/12", source="osm", polygon=Polygon([(0, 0), (10, 0), (10, 10), (0, 10)])
    )
    assert estimate_height(ARCHETYPE_COMMERCIAL_STRIP, 100.0, small) >= 4.5 * HEIGHT_VARIATION_MIN


def test_roof_rgb_samples_roof_color_and_ignores_dark_border_and_shadow() -> None:
    size = 1024
    image = np.full((size, size, 3), 12, dtype=np.uint8)  # near-black border
    cell = ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=250.0, min_z=-250.0, max_z=250.0)

    def to_px(value: float) -> int:
        return int(round((value + 250.0) / 500.0 * (size - 1)))

    # Roof rectangle covering local x in [90, 160], z in [90, 160] with color (180, 96, 72).
    image[to_px(90) : to_px(160) + 1, to_px(90) : to_px(160) + 1] = (180, 96, 72)
    # Sprinkle dark shadow pixels inside the roof (10 percent) that must be filtered out.
    for row in range(to_px(100), to_px(150), 5):
        for col in range(to_px(100), to_px(150), 5):
            image[row, col] = (8, 8, 10)

    footprint = Polygon([(110, 110), (140, 110), (140, 140), (110, 140)])
    rgb = sample_roof_rgb(image, cell, footprint, 500.0)
    assert all(isinstance(channel, int) for channel in rgb)
    assert abs(rgb[0] - 180) <= 2
    assert abs(rgb[1] - 96) <= 2
    assert abs(rgb[2] - 72) <= 2
    assert sum(rgb) > 95

    # A polygon that reaches into the dark border is eroded so the roof color wins.
    wide_footprint = Polygon([(85, 100), (160, 100), (160, 130), (85, 130)])
    rgb_wide = sample_roof_rgb(image, cell, wide_footprint, 500.0)
    assert rgb_wide[0] > 120


def test_build_chunk_buildings_assigns_centroid_chunk_and_valid_schema_values() -> None:
    cell_a = ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=0.0, min_z=-250.0, max_z=0.0)
    cell_b = ChunkCell(gx=1, gz=0, chunk_id="c_1_0", min_x=0.0, max_x=250.0, min_z=-250.0, max_z=0.0)
    image = np.full((64, 64, 3), (150, 120, 100), dtype=np.uint8)
    field = ElevationField(heights=np.full((32, 32), 30.0), zoom=15, origin_px_x=0.0, origin_px_y=0.0)
    crossing = _feature(
        "osm/50",
        "osm",
        [(-30, -80), (10, -80), (10, -60), (-30, -60)],
        {"building": "retail"},
    )
    house = _feature(
        "osm/51",
        "osm",
        [(100, -100), (112, -100), (112, -88), (100, -88)],
        {"building": "house"},
    )
    result = build_chunk_buildings(
        [crossing, house],
        [cell_a, cell_b],
        {"c_0_0": image, "c_1_0": image},
        field,
        [],
        base_elevation=30.0,
        origin_lat=PILOT_ORIGIN_LAT,
        origin_lon=PILOT_ORIGIN_LON,
        chunk_size_meters=250.0,
    )
    assert len(result["c_0_0"]) == 1
    assert len(result["c_1_0"]) == 1
    building = result["c_0_0"][0]
    for key in (
        "id",
        "archetype",
        "roofStyle",
        "footprint",
        "holes",
        "heightMeters",
        "baseElevationMeters",
        "roofRgb",
        "wallRgb",
        "wallRgbIndex",
        "roofPitchDeg",
        "source",
    ):
        assert key in building
    assert building["id"] == "b_0001"
    assert building["roofRgb"] == [150, 120, 100]
    assert building["wallRgb"] in [list(color) for color in WALL_PALETTE]
    assert abs(float(building["baseElevationMeters"])) < 1e-6
    assert result["c_1_0"][0]["archetype"] == ARCHETYPE_RESIDENTIAL_HOUSE
    assert result["c_1_0"][0]["roofStyle"] in ("gabled", "hipped")
    # No building is duplicated across the seam.
    all_ids = [b["footprint"] for b in result["c_0_0"] + result["c_1_0"]]
    assert len(all_ids) == 2


def test_lat_lon_to_local_used_by_parser_matches_projection() -> None:
    coord = local_to_lat_lon(123.0, -456.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    local = lat_lon_to_local(coord.lat, coord.lon, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert abs(local.x - 123.0) < 1e-6
    assert abs(local.z + 456.0) < 1e-6


def test_large_untagged_footprint_never_classifies_as_residential_house() -> None:
    from baker.constants import LARGE_NON_RESIDENTIAL_AREA_SQM

    assert classify_archetype({"building": "yes"}, 450.0, False, None, None) == ARCHETYPE_COMMERCIAL_LARGE
    assert classify_archetype({}, 5000.0, False, None, None) == ARCHETYPE_COMMERCIAL_LARGE
    assert classify_archetype({"building": "school"}, 900.0, False, None, None) == ARCHETYPE_COMMERCIAL_LARGE
    # Genuine tagged subdivision houses stay residential; generic/untagged large slabs do not.
    assert classify_archetype({"building": "yes"}, 450.0, True, None, None) != ARCHETYPE_RESIDENTIAL_HOUSE
    assert (
        classify_archetype({"building": "yes"}, LARGE_NON_RESIDENTIAL_AREA_SQM - 1.0, False, None, None)
        == ARCHETYPE_RESIDENTIAL_HOUSE
    )
    assert classify_archetype({"building": "house"}, 80.0, False, None, None) == ARCHETYPE_RESIDENTIAL_HOUSE


def test_mall_gets_realistic_height_and_flat_satellite_roof() -> None:
    from baker.buildings import choose_roof_style

    mall = _feature(
        "osm/900",
        "osm",
        [(0, 0), (300, 0), (300, 200), (0, 200)],
        {"building": "commercial", "shop": "mall", "building:levels": "3"},
    )
    mall.explicit_height_m = 9.3  # building:levels=3 under-tagged like SM Southmall
    assert classify_archetype(mall.tags, 60000.0, True, None, 3) == ARCHETYPE_COMMERCIAL_LARGE
    height = estimate_height(ARCHETYPE_COMMERCIAL_LARGE, 60000.0, mall)
    assert 16.0 <= height <= 22.0
    assert choose_roof_style(ARCHETYPE_COMMERCIAL_LARGE, mall, True) == "flat_satellite"

    large_untagged = _feature(
        "osm/901", "osm", [(0, 0), (140, 0), (140, 145), (0, 145)], {"building": "commercial"}
    )
    assert classify_archetype(large_untagged.tags, 20300.0, False, None, None) == ARCHETYPE_COMMERCIAL_LARGE
    assert estimate_height(ARCHETYPE_COMMERCIAL_LARGE, 20300.0, large_untagged) >= 16.0

    southmall = _feature(
        "osm/902",
        "osm",
        [(0, 0), (300, 0), (300, 200), (0, 200)],
        {
            "building": "commercial",
            "name": "SM Southmall Main Building",
            "building:levels": "3",
        },
    )
    southmall.explicit_height_m = 9.3  # building:levels=3 real OSM tag
    assert estimate_height(ARCHETYPE_COMMERCIAL_LARGE, 58624.0, southmall) >= 16.0

    small_shop = _feature(
        "osm/903", "osm", [(0, 0), (25, 0), (25, 40), (0, 40)], {"building": "retail"}
    )
    assert estimate_height(ARCHETYPE_COMMERCIAL_LARGE, 1000.0, small_shop) < 16.0


def test_building_relation_dedupes_outline_and_keeps_taller_part_height() -> None:
    outline_ring = [(60, 60), (100, 60), (100, 100), (60, 100)]
    part_ring = [(66, 66), (94, 66), (94, 94), (66, 94)]
    outline_way = _way(2, outline_ring, {"building": "commercial", "height": "10 m"})
    relation = {
        "type": "relation",
        "id": 4,
        "tags": {"type": "building", "building": "commercial"},
        "members": [
            {
                "type": "way",
                "ref": 2,
                "role": "outline",
                "geometry": _local_ring_to_geometry(outline_ring),
            },
            {
                "type": "way",
                "ref": 3,
                "role": "part",
                "tags": {"building:part": "commercial", "height": "24 m"},
                "geometry": _local_ring_to_geometry(part_ring),
            },
        ],
    }
    features = parse_overpass_buildings(
        {"elements": [outline_way, relation]}, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    # The relation's outline/part members must not duplicate the way footprint.
    assert len(features) == 1
    assert math.isclose(features[0].polygon.area, 1600.0, rel_tol=1e-2)
    # The taller explicit wing/relation height wins cleanly over the outline's 10 m.
    assert features[0].explicit_height_m is not None
    assert features[0].explicit_height_m >= 24.0


def test_midrise_condo_uses_crisp_light_condo_palette() -> None:
    from baker.buildings import build_chunk_buildings
    from baker.constants import CONDO_WALL_PALETTE_RGB

    cell = ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=250.0, min_z=-250.0, max_z=250.0)
    image = np.full((64, 64, 3), (150, 120, 100), dtype=np.uint8)
    field = ElevationField(heights=np.full((32, 32), 30.0), zoom=15, origin_px_x=0.0, origin_px_y=0.0)
    condo = _feature(
        "osm/950",
        "osm",
        [(10, 10), (50, 10), (50, 40), (10, 40)],
        {"building": "apartments", "building:levels": "12"},
    )
    result = build_chunk_buildings(
        [condo],
        [cell],
        {"c_0_0": image},
        field,
        [],
        base_elevation=30.0,
        origin_lat=PILOT_ORIGIN_LAT,
        origin_lon=PILOT_ORIGIN_LON,
        chunk_size_meters=500.0,
    )
    building = result["c_0_0"][0]
    assert building["archetype"] == ARCHETYPE_MIDRISE_CONDO
    wall = building["wallRgb"]
    assert wall in [list(color) for color in CONDO_WALL_PALETTE_RGB]
    assert min(wall) >= 195
