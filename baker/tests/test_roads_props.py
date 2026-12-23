"""Offline tests for Pass 4.2 Baker Standard V2: roads, props, metadata and species."""

from __future__ import annotations

import math

import numpy as np
from shapely.geometry import Point, Polygon, box

from baker.buildings import BuildingFeature, build_chunk_buildings
from baker.constants import (
    AVENUE_TREE_SPACING_METERS,
    PHILIPPINE_HOUSE_WALL_TONES,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
    ROAD_SPECS,
)
from baker.elevation import ElevationField
from baker.geo import ChunkCell, local_to_lat_lon
from baker.props import generate_chunk_props
from baker.roads import build_road_network, parse_road_features
from baker.vegetation import extract_trees_for_chunk

CELL = ChunkCell(
    gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=250.0, min_z=-250.0, max_z=250.0
)
FIELD = ElevationField(
    heights=np.full((32, 32), 25.0), zoom=15, origin_px_x=0.0, origin_px_y=0.0
)
ROAD_KEYS = (
    "primary",
    "secondary",
    "tertiary",
    "residential",
    "service",
)
ALLOWED_SPECIES = {
    "rain_tree",
    "mango_narra",
    "coconut_palm",
    "royal_palm",
    "mangrove",
    "flame_tree",
}


def _geometry(points: list[tuple[float, float]]) -> list[dict]:
    geometry = []
    for x, z in points:
        coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        geometry.append({"lat": coord.lat, "lon": coord.lon})
    return geometry


def _way(element_id: int, points: list[tuple[float, float]], tags: dict[str, str]) -> dict:
    return {"type": "way", "id": element_id, "tags": tags, "geometry": _geometry(points)}


def _road_payload() -> dict:
    return {
        "elements": [
            _way(
                101,
                [(-300, 0), (0, 0), (300, 0)],
                {"highway": "primary", "name": "Alabang-Zapote Road"},
            ),
            _way(
                102,
                [(-300, 120), (0, 120), (300, 120)],
                {"highway": "residential", "name": "Pilar Street"},
            ),
            _way(
                103,
                [(-300, 200), (0, 200), (300, 200)],
                {"highway": "service", "name": "Service Lane"},
            ),
            _way(
                104,
                [(0, -300), (0, 0), (0, 300)],
                {"highway": "secondary", "name": "Zapote Avenue"},
            ),
        ]
    }


def test_road_classes_widths_lanes_and_chunk_clipping() -> None:
    assert "primary" in ROAD_SPECS and "residential" in ROAD_SPECS
    assert 16.0 <= ROAD_SPECS["primary"]["widthMeters"] <= 20.0
    assert ROAD_SPECS["primary"]["lanes"] == 4
    assert ROAD_SPECS["primary"]["hasMedian"] is True
    assert ROAD_SPECS["primary"]["hasSidewalk"] is True
    assert 6.0 <= ROAD_SPECS["residential"]["widthMeters"] <= 7.0
    assert ROAD_SPECS["residential"]["lanes"] == 2

    features = parse_road_features(_road_payload(), PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    by_class = {feature.road_class: feature for feature in features}
    assert {"primary", "secondary", "residential", "service"} <= set(by_class)
    assert by_class["primary"].width_meters == ROAD_SPECS["primary"]["widthMeters"]
    assert by_class["primary"].lanes == 4
    assert by_class["residential"].has_median is False
    assert by_class["residential"].lanes == 2

    cells = [
        ChunkCell(gx=0, gz=0, chunk_id="c_0_0", min_x=-250.0, max_x=0.0, min_z=-250.0, max_z=250.0),
        ChunkCell(gx=1, gz=0, chunk_id="c_1_0", min_x=0.0, max_x=250.0, min_z=-250.0, max_z=250.0),
    ]
    network = build_road_network(
        features, cells, FIELD, 25.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, 500.0
    )
    for cell in cells:
        roads = network[cell.chunk_id]["roads"]
        assert roads
        for road in roads:
            assert len(road["points"]) >= 2
            assert len(road["elevationMeters"]) == len(road["points"])
            for x, z in road["points"]:
                assert cell.min_x - 0.01 <= x <= cell.max_x + 0.01
                assert cell.min_z - 0.01 <= z <= cell.max_z + 0.01
            for elevation in road["elevationMeters"]:
                assert math.isfinite(float(elevation))

    # The primary road clipped at the seam x=0 ends at the same point and height in both chunks.
    left_primary = next(
        road
        for road in network["c_0_0"]["roads"]
        if road["class"] == "primary" and abs(road["points"][0][1]) < 0.05
    )
    right_primary = next(
        road
        for road in network["c_1_0"]["roads"]
        if road["class"] == "primary" and abs(road["points"][0][1]) < 0.05
    )
    left_end = left_primary["points"][-1]
    right_start = right_primary["points"][0]
    assert abs(left_end[0]) < 0.01 and abs(right_start[0]) < 0.01
    assert abs(left_end[1] - right_start[1]) < 0.01
    assert abs(
        float(left_primary["elevationMeters"][-1])
        - float(right_primary["elevationMeters"][0])
    ) < 0.02


def test_crossing_arterials_emit_signal_intersection_and_perpendicular_crosswalks() -> None:
    payload = {
        "elements": [
            _way(
                201,
                [(-220, 0), (220, 0)],
                {"highway": "primary", "name": "Alabang-Zapote Road"},
            ),
            _way(
                202,
                [(0, -220), (0, 220)],
                {"highway": "secondary", "name": "Marcos Alvarez Avenue"},
            ),
        ]
    }
    features = parse_road_features(payload, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    network = build_road_network(
        features, [CELL], FIELD, 25.0, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON, 500.0
    )
    data = network["c_0_0"]
    assert data["intersections"], "expected a detected intersection"
    signal = next(item for item in data["intersections"] if item["hasTrafficSignal"])
    assert abs(signal["x"]) < 1.0 and abs(signal["z"]) < 1.0
    assert data["crosswalks"], "expected crosswalk anchors"
    assert len(data["crosswalks"]) >= 2

    roads_by_id = {road["id"]: road for road in data["roads"]}
    for crosswalk in data["crosswalks"]:
        for key in ("x", "z", "y", "yawRad", "widthMeters", "lengthMeters"):
            assert key in crosswalk
            assert math.isfinite(float(crosswalk[key]))
        road = roads_by_id[crosswalk["roadId"]]
        points = road["points"]
        best_cos = 1.0
        for start, end in zip(points, points[1:]):
            dx = float(end[0]) - float(start[0])
            dz = float(end[1]) - float(start[1])
            if abs(dx) + abs(dz) < 1e-6:
                continue
            tangent = math.atan2(dz, dx)
            cosine = abs(math.cos(float(crosswalk["yawRad"]) - tangent))
            best_cos = min(best_cos, cosine)
        # Crosswalk long axis runs across the road: perpendicular to its road tangent.
        assert best_cos < 0.2, f"crosswalk not perpendicular: cos={best_cos}"


def test_props_never_collide_with_buildings_or_water() -> None:
    features = parse_road_features(_road_payload(), PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    parking = [box(60.0, 20.0, 150.0, 70.0)]
    network = build_road_network(
        features,
        [CELL],
        FIELD,
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
        500.0,
        parking_polygons=parking,
    )
    buildings = [
        {
            "id": "b_0001",
            "archetype": "commercial_strip",
            "footprint": [[-90, 8], [-40, 8], [-40, 28], [-90, 28]],
            "holes": [],
        },
        {
            "id": "b_0002",
            "archetype": "commercial_large",
            "footprint": [[160, 10], [230, 10], [230, 90], [160, 90]],
            "holes": [],
        },
    ]
    building_polys = [
        Polygon([(float(x), float(z)) for x, z in building["footprint"]])
        for building in buildings
    ]
    water_polys = [box(-20.0, 30.0, 5.0, 45.0)]
    props = generate_chunk_props(
        "c_0_0",
        CELL,
        network["c_0_0"],
        buildings,
        water_polys,
        FIELD,
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
    )
    kinds = {prop["kind"] for prop in props}
    assert "streetlight" in kinds
    assert "traffic_light" in kinds
    assert "utility_pole" in kinds
    assert "parked_car" in kinds
    collision_kinds = {
        "streetlight",
        "traffic_light",
        "utility_pole",
        "parked_car",
        "billboard",
        "storefront_sign",
    }
    building_union = Polygon()
    for polygon in building_polys:
        building_union = building_union.union(polygon)
    water_union = Polygon()
    for polygon in water_polys:
        water_union = water_union.union(polygon)
    for prop in props:
        if prop["kind"] not in collision_kinds:
            continue
        point = Point(float(prop["x"]), float(prop["z"]))
        assert not building_union.contains(point), f"{prop['kind']} inside a building"
        assert not water_union.contains(point), f"{prop['kind']} inside water"
        assert math.isfinite(float(prop["groundElevation"]))


def test_building_v2_metadata_deterministic_and_varied() -> None:
    image = np.full((64, 64, 3), (150, 120, 100), dtype=np.uint8)
    features: list[BuildingFeature] = []
    for index in range(40):
        x = -230.0 + (index % 8) * 28.0
        z = -230.0 + (index // 8) * 32.0
        features.append(
            BuildingFeature(
                source_id=f"osm/{index}",
                source="osm",
                polygon=Polygon([(x, z), (x + 16, z), (x + 16, z + 14), (x, z + 14)]),
                tags={"building": "house"},
            )
        )
    for index in range(40, 80):
        x = -230.0 + ((index - 40) % 8) * 55.0
        z = -180.0 + ((index - 40) // 8) * 55.0
        features.append(
            BuildingFeature(
                source_id=f"osm/{index}",
                source="osm",
                polygon=Polygon([(x, z), (x + 42, z), (x + 42, z + 38), (x, z + 38)]),
                tags={"building": "warehouse"},
            )
        )
    fuel_polygon = Polygon([(-230, -230), (-208, -230), (-208, -214), (-230, -214)])
    first = build_chunk_buildings(
        features,
        [CELL],
        {"c_0_0": image},
        FIELD,
        [],
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
        500.0,
        fuel_geometries=[fuel_polygon],
    )["c_0_0"]
    second = build_chunk_buildings(
        features,
        [CELL],
        {"c_0_0": image},
        FIELD,
        [],
        25.0,
        PILOT_ORIGIN_LAT,
        PILOT_ORIGIN_LON,
        500.0,
        fuel_geometries=[fuel_polygon],
    )["c_0_0"]
    assert first == second
    assert len(first) == 80
    tone_names = {name for name, _rgb in PHILIPPINE_HOUSE_WALL_TONES}
    conditions = {"fresh", "weathered", "rusted"}
    variants = {"gabled", "hipped", "shed", "flat_deck", "warehouse_bay", "multi_wing"}
    for building in first:
        assert building["roofCondition"] in conditions
        assert building["roofVariant"] in variants
        assert building["wallTone"] in tone_names
        assert isinstance(building["hasRooftopWaterTank"], bool)
        assert isinstance(building["hasSolarHeater"], bool)
        assert isinstance(building["hasPerimeterFence"], bool)
        assert isinstance(building["isFuelCanopy"], bool)
        assert isinstance(building["isCoveredCourt"], bool)
    residential = [b for b in first if b["archetype"] == "residential_house"]
    warehouses = [b for b in first if b["archetype"] == "commercial_large"]
    assert len({b["wallTone"] for b in residential}) >= 3
    weathered_share = sum(
        1 for b in warehouses if b["roofCondition"] in {"weathered", "rusted"}
    ) / len(warehouses)
    assert weathered_share >= 0.25
    assert any(b["hasRooftopWaterTank"] for b in first)
    assert any(b["isFuelCanopy"] for b in first)


def _dense_canopy_image(size: int = 384) -> np.ndarray:
    rows, cols = np.mgrid[0:size, 0:size]
    rng = np.random.default_rng(17)
    texture = (
        42.0 * np.sin(cols * 1.05)
        + 30.0 * np.cos(rows * 0.95)
        + 14.0 * np.sin((rows + cols) * 0.6)
        + rng.normal(0.0, 3.0, size=rows.shape)
    )
    red = np.clip(36.0 + 0.30 * texture, 12.0, 120.0)
    green = np.clip(72.0 + 0.72 * texture, 22.0, 160.0)
    blue = np.clip(30.0 + 0.25 * texture, 10.0, 90.0)
    return np.stack([red, green, blue], axis=-1).astype(np.uint8)


def test_flame_tree_species_only_in_mature_broadleaf_groves() -> None:
    image = _dense_canopy_image(384)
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
    assert trees
    assert AVENUE_TREE_SPACING_METERS > 0.0
    for tree in trees:
        assert tree["kind"] in ("tropical_broadleaf", "palm", "mangrove_cluster")
        assert tree["species"] in ALLOWED_SPECIES
        if tree["kind"] in ("palm", "mangrove_cluster"):
            assert tree["species"] != "flame_tree"
    broadleaf = [tree for tree in trees if tree["kind"] == "tropical_broadleaf"]
    flame = [tree for tree in broadleaf if tree["species"] == "flame_tree"]
    assert flame, "expected sparse flame trees inside the dense mature grove"
    share = len(flame) / len(broadleaf)
    assert 0.005 <= share <= 0.06, f"flame tree share out of range: {share}"
