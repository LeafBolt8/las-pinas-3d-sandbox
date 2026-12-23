"""Deterministic, collision-free street props: lights, poles, cars, signs and markers."""

from __future__ import annotations

import hashlib
import math
from typing import Any, Iterable

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union
from shapely.prepared import prep

from .constants import (
    BILLBOARD_MAX_PER_CHUNK,
    BILLBOARD_MAX_SPACING_METERS,
    BILLBOARD_MIN_SPACING_METERS,
    BILLBOARD_SETBACK_METERS,
    COORDINATE_DECIMALS,
    FRONT_APRON_OCCUPANCY,
    GAS_MARKER_OFFSET_METERS,
    MAX_PARKED_CARS_PER_AREA,
    MAX_PARKED_CARS_PER_CHUNK,
    PARKED_CAR_COLORS,
    PARKED_CAR_COLOR_WEIGHTS,
    PARKED_CAR_CURB_PROBABILITY,
    PARKED_CAR_CURB_SPACING_MULTIPLIER,
    PARKED_CAR_CURB_SIDE_OFFSET_METERS,
    PARKED_CAR_LENGTH_METERS,
    PARKED_CAR_OCCUPANCY_MAX,
    PARKED_CAR_OCCUPANCY_MIN,
    PARKED_CAR_SPACING_METERS,
    PARKED_CAR_VARIANTS,
    PARKED_CAR_VARIANT_WEIGHTS,
    PARKED_CAR_WIDTH_METERS,
    PARKING_ROW_SPACING_METERS,
    PARKING_STALL_DEPTH_METERS,
    PARKING_STALL_WIDTH_METERS,
    PROP_BUILDING_CLEARANCE_METERS,
    PROP_WATER_CLEARANCE_METERS,
    ROAD_MAJOR_CLASSES,
    ROAD_SPECS,
    SCHEMA_VERSION,
    STOREFRONT_SIGN_BLADE_PROBABILITY,
    STOREFRONT_SIGN_SLOT_COUNT,
    STOREFRONT_SIGN_SPACING_METERS,
    STREETLIGHT_RESIDENTIAL_SIGNAL_PROBABILITY,
    STREETLIGHT_SIDEWALK_OFFSET_METERS,
    TRAFFIC_LIGHT_CORNER_OFFSET_METERS,
    UTILITY_POLE_SIDEWALK_OFFSET_METERS,
    UTILITY_POLE_SIDE,
    UTILITY_POLE_STREETLIGHT_MIN_GAP_METERS,
)
from .elevation import ElevationField


def _hash_unit(key: str, salt: str = "") -> float:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") / float(2**32)


def _hash_int(key: str, salt: str = "") -> int:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big")


def _round(value: float, decimals: int = COORDINATE_DECIMALS) -> float:
    rounded = round(float(value), decimals)
    return 0.0 if rounded == 0.0 else rounded


def _weighted_pick(unit: float, labels: tuple[str, ...], weights: tuple[float, ...]) -> str:
    total = 0.0
    for index, weight in enumerate(weights):
        total += weight
        if unit <= total:
            return labels[index]
    return labels[-1]


def _weighted_unit(key: str, salt: str) -> float:
    """Returns a unit value scaled by the total weight of the matching option table."""
    del salt
    return _hash_unit(key, "pick")


def _pick_variant_color(key: str) -> tuple[str, str]:
    variant = _weighted_pick(_hash_unit(key, "variant"), PARKED_CAR_VARIANTS, PARKED_CAR_VARIANT_WEIGHTS)
    color = _weighted_pick(_hash_unit(key, "color"), PARKED_CAR_COLORS, PARKED_CAR_COLOR_WEIGHTS)
    return variant, color


def _polygon_from_payload(payload: dict[str, Any]) -> Polygon | None:
    footprint = payload.get("footprint")
    if not isinstance(footprint, list) or len(footprint) < 3:
        return None
    try:
        return Polygon(
            [(float(x), float(z)) for x, z in footprint],
            [[(float(x), float(z)) for x, z in hole] for hole in payload.get("holes", [])],
        )
    except Exception:  # noqa: BLE001
        return None


def _polygon_from_rings(rings: list[Any]) -> Polygon | None:
    if not rings or len(rings[0]) < 3:
        return None
    try:
        return Polygon(
            [(float(x), float(z)) for x, z in rings[0]],
            [
                [(float(x), float(z)) for x, z in ring]
                for ring in rings[1:]
            ],
        )
    except Exception:  # noqa: BLE001
        return None


def _road_samples(
    road: dict[str, Any], spacing: float, phase: float, max_samples: int = 400
) -> list[tuple[float, float, float, float, float]]:
    """Returns (distance, x, z, tx, tz) samples along a road polyline."""
    points = [(float(p[0]), float(p[1])) for p in road.get("points", [])]
    if len(points) < 2 or spacing <= 0.0:
        return []
    line = LineString(points)
    total = float(line.length)
    if total < spacing * 0.5:
        return []
    samples: list[tuple[float, float, float, float, float]] = []
    distance = phase % spacing
    if distance < spacing * 0.25:
        distance += spacing * 0.5
    while distance <= total and len(samples) < max_samples:
        start = max(distance - 0.5, 0.0)
        end = min(distance + 0.5, total)
        p0 = line.interpolate(start)
        p1 = line.interpolate(end)
        tx = float(p1.x - p0.x)
        tz = float(p1.y - p0.y)
        length = math.hypot(tx, tz)
        if length > 1e-9:
            tx /= length
            tz /= length
        centre = line.interpolate(distance)
        samples.append((distance, float(centre.x), float(centre.y), tx, tz))
        distance += spacing
    return samples


def _right_normal(tx: float, tz: float) -> tuple[float, float]:
    """Right-hand side of travel in the +X east / +Z south plane (Philippines RHT)."""
    return (-tz, tx)


def _nearest_road_for_point(
    x: float, z: float, road_lines: list[tuple[LineString, dict[str, Any]]]
) -> tuple[LineString, dict[str, Any]] | None:
    point = Point(x, z)
    best: tuple[float, LineString, dict[str, Any]] | None = None
    for line, road in road_lines:
        distance = float(line.distance(point))
        if best is None or distance < best[0]:
            best = (distance, line, road)
    if best is None:
        return None
    return best[1], best[2]


def _frontage_edge(
    polygon: Polygon, road_line: LineString
) -> tuple[float, float, float, float, float, float, float] | None:
    """Returns (mid_x, mid_z, tangent_x, tangent_z, normal_x, normal_z, length) facing a road."""
    coords = list(polygon.exterior.coords)
    if len(coords) < 4:
        return None
    centroid = polygon.centroid
    best: tuple[float, float, float, float, float, float, float, float] | None = None
    for start, end in zip(coords, coords[1:]):
        ax, az = float(start[0]), float(start[1])
        bx, bz = float(end[0]), float(end[1])
        length = math.hypot(bx - ax, bz - az)
        if length < 1.5:
            continue
        mx, mz = (ax + bx) * 0.5, (az + bz) * 0.5
        distance = float(road_line.distance(Point(mx, mz)))
        if best is None or distance < best[0]:
            tx = (bx - ax) / length
            tz = (bz - az) / length
            nx, nz = -tz, tx
            # Point the normal outward, away from the footprint centroid.
            if (mx - centroid.x) * nx + (mz - centroid.y) * nz < 0.0:
                nx, nz = -nx, -nz
            best = (distance, mx, mz, tx, tz, nx, nz, length)
    if best is None:
        return None
    return best[1], best[2], best[3], best[4], best[5], best[6], best[7]


def generate_chunk_props(
    chunk_id: str,
    cell: Any,
    roads_payload: dict[str, Any],
    building_payloads: list[dict[str, Any]],
    water_polygons: list[Any],
    field: ElevationField,
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    fuel_features: list[dict[str, Any]] | None = None,
    court_features: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Generates deterministic, collision-free props for one chunk."""
    del chunk_id
    building_polygons: list[Polygon] = []
    for payload in building_payloads:
        polygon = _polygon_from_payload(payload)
        if polygon is not None and not polygon.is_empty:
            building_polygons.append(polygon)
    building_union = unary_union(building_polygons) if building_polygons else None
    building_exclusion = (
        building_union.buffer(PROP_BUILDING_CLEARANCE_METERS)
        if building_union is not None and not building_union.is_empty
        else None
    )
    building_prepared = prep(building_exclusion) if building_exclusion is not None else None
    usable_water = [
        polygon
        for polygon in water_polygons
        if isinstance(polygon, Polygon) and not polygon.is_empty
    ]
    water_union = unary_union(usable_water) if usable_water else None
    water_exclusion = (
        water_union.buffer(PROP_WATER_CLEARANCE_METERS)
        if water_union is not None and not water_union.is_empty
        else None
    )
    water_prepared = prep(water_exclusion) if water_exclusion is not None else None

    roads = list(roads_payload.get("roads", []))
    road_lines: list[tuple[LineString, dict[str, Any]]] = []
    road_corridor_polygons: list[Polygon] = []
    for road in roads:
        points = [(float(p[0]), float(p[1])) for p in road.get("points", [])]
        if len(points) < 2:
            continue
        line = LineString(points)
        road_lines.append((line, road))
        width = float(road.get("widthMeters", 6.0))
        road_corridor_polygons.append(line.buffer(width * 0.5 + 0.4, cap_style="flat"))
    road_union = unary_union(road_corridor_polygons) if road_corridor_polygons else None
    road_prepared = prep(road_union) if road_union is not None else None

    props: list[dict[str, Any]] = []
    seen_points: dict[str, list[tuple[float, float]]] = {}
    streetlight_points: list[tuple[float, float]] = []
    parked_count = 0

    def in_bounds(x: float, z: float) -> bool:
        return cell.min_x <= x <= cell.max_x and cell.min_z <= z <= cell.max_z

    def point_free(x: float, z: float, *, allow_road: bool = True) -> bool:
        if not (math.isfinite(x) and math.isfinite(z)) or not in_bounds(x, z):
            return False
        point = Point(x, z)
        if building_prepared is not None and building_prepared.covers(point):
            return False
        if water_prepared is not None and water_prepared.covers(point):
            return False
        if not allow_road and road_prepared is not None and road_prepared.covers(point):
            return False
        return True

    def add_prop(
        kind: str,
        x: float,
        z: float,
        yaw: float,
        *,
        variant: str | None = None,
        allow_road: bool = True,
        extra: dict[str, Any] | None = None,
        min_gap_key: str | None = None,
        min_gap: float = 0.0,
    ) -> bool:
        if not point_free(x, z, allow_road=allow_road):
            return False
        if min_gap_key is not None and min_gap > 0.0:
            for other_x, other_z in seen_points.get(min_gap_key, []):
                if math.hypot(other_x - x, other_z - z) < min_gap:
                    return False
        elevation = _round(
            field.sample_local(x, z, origin_lat, origin_lon) - base_elevation
        )
        prop: dict[str, Any] = {
            "id": "",
            "kind": kind,
            "x": _round(x),
            "z": _round(z),
            "groundElevation": elevation,
            "yawRad": _round(yaw, 4),
        }
        if variant is not None:
            prop["variant"] = variant
        if extra:
            prop.update(extra)
        props.append(prop)
        seen_points.setdefault(kind, []).append((x, z))
        if min_gap_key is not None:
            seen_points.setdefault(min_gap_key, []).append((x, z))
        return True

    # 1. Streetlights along primary/secondary/tertiary sidewalks (and busy signals).
    for road in roads:
        road_class = str(road.get("class", ""))
        spacing = float(ROAD_SPECS.get(road_class, {}).get("streetlightSpacingM", 0.0))
        if spacing <= 0.0 or road_class not in ROAD_MAJOR_CLASSES:
            continue
        if road_class == "trunk":
            spacing *= 1.25
        road_id = str(road.get("id", "road"))
        phase = _hash_unit(road_id, "streetlight-phase") * spacing
        width = float(road.get("widthMeters", 6.0))
        sidewalk_offset = (
            STREETLIGHT_SIDEWALK_OFFSET_METERS if bool(road.get("hasSidewalk")) else 0.4
        )
        offset = width * 0.5 + sidewalk_offset
        paired = bool(road.get("hasMedian")) or road_class == "trunk"
        for index, (_distance, x, z, tx, tz) in enumerate(
            _road_samples(road, spacing / (2.0 if paired else 1.0), phase)
        ):
            nx, nz = _right_normal(tx, tz)
            if paired:
                sides = (1.0, -1.0)
            else:
                sides = (1.0,) if index % 2 == 0 else (-1.0,)
            for side in sides:
                px = x + nx * offset * side
                pz = z + nz * offset * side
                yaw = math.atan2(-nz * side, -nx * side)
                placed = add_prop(
                    "streetlight",
                    px,
                    pz,
                    yaw,
                    variant="boulevard_double" if paired else "sidewalk_arm",
                    extra={"heightMeters": 8.5, "roadId": road_id},
                    allow_road=True,
                )
                if placed:
                    streetlight_points.append((px, pz))
        # Occasional warm lamp at busy residential signal intersections.
    for intersection in roads_payload.get("intersections", []):
        if not bool(intersection.get("hasTrafficSignal")):
            continue
        key = str(intersection.get("id", "i"))
        if _hash_unit(key, "residential-lamp") > 0.6:
            continue
        ix = float(intersection.get("x", 0.0))
        iz = float(intersection.get("z", 0.0))
        radius = float(intersection.get("radiusMeters", 5.0))
        px = ix + radius + STREETLIGHT_SIDEWALK_OFFSET_METERS
        pz = iz + radius + STREETLIGHT_SIDEWALK_OFFSET_METERS
        placed = add_prop(
            "streetlight",
            px,
            pz,
            math.atan2(-pz + iz, -px + ix),
            variant="warm_signal_lamp",
            extra={"heightMeters": 6.2},
            allow_road=True,
        )
        if placed:
            streetlight_points.append((px, pz))

    # 2. Traffic lights at the four corners of every signalised intersection.
    for intersection in roads_payload.get("intersections", []):
        if not bool(intersection.get("hasTrafficSignal")):
            continue
        ix = float(intersection.get("x", 0.0))
        iz = float(intersection.get("z", 0.0))
        radius = float(intersection.get("radiusMeters", 5.0))
        corner = radius + TRAFFIC_LIGHT_CORNER_OFFSET_METERS
        for sx, sz in ((-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)):
            px = ix + sx * corner
            pz = iz + sz * corner
            add_prop(
                "traffic_light",
                px,
                pz,
                math.atan2(-sz, -sx),
                variant="mast_arm",
                allow_road=True,
                extra={"heightMeters": 6.8, "intersectionId": intersection.get("id", "")},
            )

    # 3. Meralco-style concrete utility poles along one sidewalk side.
    for road in roads:
        road_class = str(road.get("class", ""))
        if road_class not in ROAD_MAJOR_CLASSES or road_class == "trunk":
            continue
        spacing = float(ROAD_SPECS.get(road_class, {}).get("utilityPoleSpacingM", 0.0))
        if spacing <= 0.0:
            continue
        road_id = str(road.get("id", "road"))
        phase = _hash_unit(road_id, "pole-phase") * spacing
        width = float(road.get("widthMeters", 6.0))
        offset = width * 0.5 + UTILITY_POLE_SIDEWALK_OFFSET_METERS
        for _distance, x, z, tx, tz in _road_samples(road, spacing, phase):
            nx, nz = _right_normal(tx, tz)
            px = x + nx * offset * UTILITY_POLE_SIDE
            pz = z + nz * offset * UTILITY_POLE_SIDE
            if any(
                math.hypot(sx - px, sz - pz) < UTILITY_POLE_STREETLIGHT_MIN_GAP_METERS
                for sx, sz in streetlight_points
            ):
                continue
            add_prop(
                "utility_pole",
                px,
                pz,
                math.atan2(nz * UTILITY_POLE_SIDE, nx * UTILITY_POLE_SIDE),
                variant="concrete_crossarm",
                allow_road=True,
                extra={"heightMeters": 9.5, "roadId": road_id},
            )

    # 4a. Parked cars in organized rows inside parking lots / commercial aprons.
    for area in roads_payload.get("parkingAreas", []):
        if parked_count >= MAX_PARKED_CARS_PER_CHUNK:
            break
        polygon = _polygon_from_rings(area.get("rings", []))
        if polygon is None or polygon.is_empty:
            continue
        area_id = str(area.get("id", "pa"))
        occupancy = PARKED_CAR_OCCUPANCY_MIN + (
            PARKED_CAR_OCCUPANCY_MAX - PARKED_CAR_OCCUPANCY_MIN
        ) * _hash_unit(area_id, "occupancy")
        prepared_area = prep(polygon)
        min_x, min_z, max_x, max_z = polygon.bounds
        row_index = 0
        area_count = 0
        z = min_z + PARKING_STALL_DEPTH_METERS * 0.5
        while z <= max_z and parked_count < MAX_PARKED_CARS_PER_CHUNK:
            if area_count >= MAX_PARKED_CARS_PER_AREA:
                break
            col_index = 0
            x = min_x + PARKING_STALL_WIDTH_METERS * 0.5
            while x <= max_x and area_count < MAX_PARKED_CARS_PER_AREA:
                key = f"{area_id}:{row_index}:{col_index}"
                if (
                    _hash_unit(key, "car-occ") <= occupancy
                    and prepared_area.covers(Point(x, z))
                ):
                    variant, color = _pick_variant_color(key)
                    yaw = (math.pi / 2.0) * (1.0 if row_index % 2 == 0 else -1.0)
                    yaw += (_hash_unit(key, "car-yaw") - 0.5) * 0.04
                    if add_prop(
                        "parked_car",
                        x,
                        z,
                        yaw,
                        variant=variant,
                        allow_road=False,
                        extra={
                            "colorKey": color,
                            "lengthMeters": PARKED_CAR_LENGTH_METERS,
                            "widthMeters": PARKED_CAR_WIDTH_METERS,
                            "areaId": area_id,
                        },
                    ):
                        parked_count += 1
                        area_count += 1
                col_index += 1
                x += PARKING_STALL_WIDTH_METERS
            row_index += 1
            z += PARKING_ROW_SPACING_METERS

    # 4b. Front-apron parked cars and 5b. storefront signs along commercial strips.
    strip_buildings = [
        (payload, _polygon_from_payload(payload))
        for payload in building_payloads
        if str(payload.get("archetype")) == "commercial_strip"
    ]
    for payload, polygon in strip_buildings:
        if polygon is None or polygon.is_empty:
            continue
        building_id = str(payload.get("id", "b"))
        centroid = polygon.centroid
        nearest = _nearest_road_for_point(centroid.x, centroid.y, road_lines)
        if nearest is None:
            continue
        road_line, road = nearest
        if float(road_line.distance(centroid)) > 28.0:
            continue
        frontage = _frontage_edge(polygon, road_line)
        if frontage is None:
            continue
        mid_x, mid_z, tx, tz, nx, nz, edge_length = frontage
        # Parallel row of front-apron parked cars just outside the frontage wall.
        car_offset = PROP_BUILDING_CLEARANCE_METERS + PARKED_CAR_WIDTH_METERS * 0.5 + 0.3
        stations = max(1, int(edge_length / PARKED_CAR_SPACING_METERS))
        for index in range(stations):
            if parked_count >= MAX_PARKED_CARS_PER_CHUNK:
                break
            key = f"{building_id}:front:{index}"
            if _hash_unit(key, "apron-occ") > FRONT_APRON_OCCUPANCY:
                continue
            along = (index - (stations - 1) / 2.0) * PARKED_CAR_SPACING_METERS
            px = mid_x + tx * along + nx * car_offset
            pz = mid_z + tz * along + nz * car_offset
            variant, color = _pick_variant_color(key)
            yaw = math.atan2(nz, nx)
            if add_prop(
                "parked_car",
                px,
                pz,
                yaw,
                variant=variant,
                allow_road=False,
                extra={
                    "colorKey": color,
                    "lengthMeters": PARKED_CAR_LENGTH_METERS,
                    "widthMeters": PARKED_CAR_WIDTH_METERS,
                    "buildingId": building_id,
                },
            ):
                parked_count += 1
        # Horizontal fascia / projecting blade storefront sign anchors.
        sign_offset = PROP_BUILDING_CLEARANCE_METERS + 0.15
        sign_count = max(1, int(edge_length / STOREFRONT_SIGN_SPACING_METERS))
        for index in range(sign_count):
            key = f"{building_id}:sign:{index}"
            along = (index - (sign_count - 1) / 2.0) * STOREFRONT_SIGN_SPACING_METERS
            px = mid_x + tx * along + nx * sign_offset
            pz = mid_z + tz * along + nz * sign_offset
            blade = _hash_unit(key, "sign-blade") < STOREFRONT_SIGN_BLADE_PROBABILITY
            add_prop(
                "storefront_sign",
                px,
                pz,
                math.atan2(nz, nx),
                variant="projecting_blade" if blade else "horizontal_fascia",
                allow_road=True,
                extra={
                    "signSlot": _hash_int(key, "sign-slot") % STOREFRONT_SIGN_SLOT_COUNT,
                    "widthMeters": 1.1 if blade else 3.4,
                    "heightMeters": 1.4 if blade else 0.9,
                    "buildingId": building_id,
                },
            )

    # 4c. Sparse parallel curb parking along residential lanes.
    for road in roads:
        if parked_count >= MAX_PARKED_CARS_PER_CHUNK:
            break
        road_class = str(road.get("class", ""))
        if road_class not in {"residential", "unclassified"}:
            continue
        width = float(road.get("widthMeters", 6.0))
        if width < float(ROAD_SPECS["residential"]["widthMeters"]) * 0.95:
            continue
        road_id = str(road.get("id", "road"))
        spacing = PARKED_CAR_SPACING_METERS * PARKED_CAR_CURB_SPACING_MULTIPLIER
        phase = _hash_unit(road_id, "curb-phase") * spacing
        offset = width * 0.5 + PARKED_CAR_CURB_SIDE_OFFSET_METERS
        for index, (_distance, x, z, tx, tz) in enumerate(
            _road_samples(road, spacing, phase, max_samples=120)
        ):
            key = f"{road_id}:curb:{index}"
            if _hash_unit(key, "curb-occ") > PARKED_CAR_CURB_PROBABILITY:
                continue
            side = 1.0 if index % 2 == 0 else -1.0
            nx, nz = _right_normal(tx, tz)
            px = x + nx * offset * side
            pz = z + nz * offset * side
            variant, color = _pick_variant_color(key)
            yaw = math.atan2(tz * side, tx * side)
            if add_prop(
                "parked_car",
                px,
                pz,
                yaw,
                variant=variant,
                allow_road=False,
                extra={
                    "colorKey": color,
                    "lengthMeters": PARKED_CAR_LENGTH_METERS,
                    "widthMeters": PARKED_CAR_WIDTH_METERS,
                    "roadId": road_id,
                },
            ):
                parked_count += 1

    # 5a. Roadside elevated billboards spaced along primary/secondary boulevards.
    billboards = 0
    for road in roads:
        if billboards >= BILLBOARD_MAX_PER_CHUNK:
            break
        road_class = str(road.get("class", ""))
        if road_class not in {"primary", "secondary", "trunk"}:
            continue
        road_id = str(road.get("id", "road"))
        spacing = BILLBOARD_MIN_SPACING_METERS + (
            BILLBOARD_MAX_SPACING_METERS - BILLBOARD_MIN_SPACING_METERS
        ) * _hash_unit(road_id, "billboard-spacing")
        phase = _hash_unit(road_id, "billboard-phase") * spacing
        width = float(road.get("widthMeters", 12.0))
        offset = width * 0.5 + BILLBOARD_SETBACK_METERS
        for index, (_distance, x, z, tx, tz) in enumerate(
            _road_samples(road, spacing, phase, max_samples=40)
        ):
            if billboards >= BILLBOARD_MAX_PER_CHUNK:
                break
            nx, nz = _right_normal(tx, tz)
            side = 1.0 if index % 2 == 0 else -1.0
            px = x + nx * offset * side
            pz = z + nz * offset * side
            if add_prop(
                "billboard",
                px,
                pz,
                math.atan2(-nz * side, -nx * side),
                variant="roadside_elevated",
                allow_road=True,
                extra={
                    "widthMeters": 8.0,
                    "heightMeters": 4.5,
                    "baseHeightMeters": 4.0,
                    "roadId": road_id,
                },
            ):
                billboards += 1

    # 6. Covered-court and gas-station canopy markers from OSM POIs.
    for court in court_features or []:
        x = float(court.get("x", math.nan))
        z = float(court.get("z", math.nan))
        if not math.isfinite(x) or not math.isfinite(z):
            continue
        if not point_free(x, z):
            continue
        add_prop(
            "covered_court",
            x,
            z,
            0.0,
            variant="covered" if bool(court.get("covered")) else "open",
            allow_road=True,
            extra={"sport": str(court.get("sport", ""))},
        )
    for fuel in fuel_features or []:
        x = float(fuel.get("x", math.nan))
        z = float(fuel.get("z", math.nan))
        if not math.isfinite(x) or not math.isfinite(z):
            continue
        placed = add_prop(
            "gas_station_canopy",
            x,
            z,
            0.0,
            variant="canopy",
            allow_road=True,
            extra={"name": str(fuel.get("name", ""))},
        )
        if placed:
            continue
        geometry = fuel.get("geometry")
        if isinstance(geometry, Polygon) and not geometry.is_empty:
            try:
                ring = geometry.buffer(
                    PROP_BUILDING_CLEARANCE_METERS + GAS_MARKER_OFFSET_METERS
                ).exterior
            except Exception:  # noqa: BLE001
                continue
            for corner_x, corner_z in ring.coords:
                if point_free(float(corner_x), float(corner_z)):
                    add_prop(
                        "gas_station_canopy",
                        float(corner_x),
                        float(corner_z),
                        0.0,
                        variant="canopy",
                        allow_road=True,
                        extra={"name": str(fuel.get("name", ""))},
                    )
                    break

    props.sort(
        key=lambda prop: (
            str(prop["kind"]),
            round(float(prop["z"]), 2),
            round(float(prop["x"]), 2),
            str(prop.get("variant", "")),
        )
    )
    for index, prop in enumerate(props, start=1):
        prop["id"] = f"p_{index:04d}"
    return props


def props_chunk_payload(chunk_id: str, props: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "chunkId": chunk_id,
        "props": props,
    }
