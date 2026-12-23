"""OSM road network extraction, intersections, crosswalks, lanes and parking areas."""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass, field
from typing import Any, Iterable

from shapely.geometry import (
    GeometryCollection,
    LineString,
    MultiLineString,
    MultiPolygon,
    Point,
    Polygon,
    box,
)
from shapely.ops import unary_union
from shapely.validation import make_valid

from .constants import (
    COORDINATE_DECIMALS,
    PARKING_APRON_MIN_BUILDING_AREA_M2,
    PARKING_APRON_SETBACK_METERS,
    PARKING_MIN_AREA_M2,
    ROAD_CLASS_ALIASES,
    ROAD_CROSSWALK_EXTRA_LENGTH_METERS,
    ROAD_CROSSWALK_OFFSET_METERS,
    ROAD_CROSSWALK_WIDTH_METERS,
    ROAD_MAJOR_CLASSES,
    ROAD_MIN_SEGMENT_METERS,
    ROAD_PARSE_CLASSES,
    ROAD_SIGNAL_MIN_CLASSES,
    ROAD_SIMPLIFY_TOLERANCE_M,
    ROAD_SPECS,
    ROAD_SURFACE_OFFSET_METERS,
    ROAD_TRAFFIC_LANE_MIN_CLASSES,
    SCHEMA_VERSION,
)
from .elevation import ElevationField
from .geo import ChunkCell, lat_lon_to_local


@dataclass
class RoadFeature:
    source_id: str
    road_class: str
    name: str
    points: list[tuple[float, float]]
    width_meters: float
    lanes: int
    has_median: bool
    has_sidewalk: bool
    streetlight_spacing: float
    utility_pole_spacing: float
    speed_limit_mps: float
    tags: dict[str, Any] = field(default_factory=dict)


def _tag_str(tags: dict[str, Any], key: str) -> str | None:
    value = tags.get(key)
    if value is None:
        return None
    if isinstance(value, bool):
        return "yes" if value else "no"
    text = str(value).strip().lower()
    return text or None


def _hash_unit(key: str, salt: str = "") -> float:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") / float(2**32)


def _round(value: float, decimals: int = COORDINATE_DECIMALS) -> float:
    rounded = round(float(value), decimals)
    return 0.0 if rounded == 0.0 else rounded


def _canonical_class(raw: str) -> str | None:
    if raw in ROAD_CLASS_ALIASES:
        return ROAD_CLASS_ALIASES[raw]
    if raw in ROAD_PARSE_CLASSES:
        return raw
    return None


def _local_coords(geometry: Any, origin_lat: float, origin_lon: float) -> list[tuple[float, float]]:
    if not isinstance(geometry, list):
        return []
    coords: list[tuple[float, float]] = []
    for point in geometry:
        if not isinstance(point, dict):
            continue
        try:
            lat = float(point["lat"])
            lon = float(point["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        local = lat_lon_to_local(lat, lon, origin_lat, origin_lon)
        if not coords or (abs(coords[-1][0] - local.x) > 1e-6 or abs(coords[-1][1] - local.z) > 1e-6):
            coords.append((local.x, local.z))
    return coords


def _dedupe_points(points: Iterable[tuple[float, float]]) -> list[tuple[float, float]]:
    cleaned: list[tuple[float, float]] = []
    for x, z in points:
        if not (math.isfinite(x) and math.isfinite(z)):
            continue
        if not cleaned or abs(cleaned[-1][0] - x) > 0.01 or abs(cleaned[-1][1] - z) > 0.01:
            cleaned.append((float(x), float(z)))
    return cleaned


def parse_road_features(
    payload: dict[str, Any], origin_lat: float, origin_lon: float
) -> list[RoadFeature]:
    """Parses OSM highway ways into canonical Las Piñas road features (local meters)."""
    features: list[RoadFeature] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict) or element.get("type") != "way":
            continue
        element_id = element.get("id")
        if element_id is None:
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        raw_class = _tag_str(tags, "highway")
        if raw_class is None:
            continue
        road_class = _canonical_class(raw_class)
        if road_class is None:
            continue
        spec = ROAD_SPECS[road_class]
        coords = _local_coords(element.get("geometry"), origin_lat, origin_lon)
        if len(coords) < 2:
            continue
        try:
            line = LineString(coords)
            simplified = line.simplify(ROAD_SIMPLIFY_TOLERANCE_M, preserve_topology=False)
        except Exception:  # noqa: BLE001 - untrusted geometry
            continue
        if simplified.is_empty or simplified.geom_type != "LineString":
            continue
        points = _dedupe_points(list(simplified.coords))
        if len(points) < 2:
            continue
        if LineString(points).length < ROAD_MIN_SEGMENT_METERS:
            continue
        name = _tag_str(tags, "name") or ""
        name = (tags.get("name") if isinstance(tags.get("name"), str) else "") or ""
        features.append(
            RoadFeature(
                source_id=f"way/{element_id}",
                road_class=road_class,
                name=name.strip(),
                points=points,
                width_meters=float(spec["widthMeters"]),
                lanes=int(spec["lanes"]),
                has_median=bool(spec["hasMedian"]),
                has_sidewalk=bool(spec["hasSidewalk"]),
                streetlight_spacing=float(spec["streetlightSpacingM"]),
                utility_pole_spacing=float(spec["utilityPoleSpacingM"]),
                speed_limit_mps=float(spec["speedLimitMps"]),
                tags=dict(tags),
            )
        )
    features.sort(key=lambda feature: feature.source_id)
    return features


def parse_traffic_signal_points(
    payload: dict[str, Any], origin_lat: float, origin_lon: float
) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict):
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        if _tag_str(tags, "highway") != "traffic_signals":
            continue
        if element.get("type") == "node":
            try:
                local = lat_lon_to_local(
                    float(element["lat"]), float(element["lon"]), origin_lat, origin_lon
                )
            except (KeyError, TypeError, ValueError):
                continue
            points.append((local.x, local.z))
        elif element.get("type") == "way":
            coords = _local_coords(element.get("geometry"), origin_lat, origin_lon)
            if coords:
                points.append(coords[len(coords) // 2])
    points.sort(key=lambda item: (round(item[1], 2), round(item[0], 2)))
    return points


def _polygon_from_element(
    element: dict[str, Any], origin_lat: float, origin_lon: float
) -> list[Polygon]:
    element_type = element.get("type")
    rings: list[list[tuple[float, float]]] = []
    if element_type == "way":
        coords = _local_coords(element.get("geometry"), origin_lat, origin_lon)
        if len(coords) >= 4 and abs(coords[0][0] - coords[-1][0]) < 0.05 and abs(
            coords[0][1] - coords[-1][1]
        ) < 0.05:
            rings.append(coords[:-1])
        else:
            return []
    elif element_type == "relation":
        members = element.get("members")
        if not isinstance(members, list):
            return []
        outers: list[list[tuple[float, float]]] = []
        inners: list[list[tuple[float, float]]] = []
        for member in members:
            if not isinstance(member, dict) or member.get("type") != "way":
                continue
            coords = _local_coords(member.get("geometry"), origin_lat, origin_lon)
            if len(coords) < 4:
                continue
            ring = coords[:-1] if coords[0] == coords[-1] else coords
            if len(ring) < 3:
                continue
            if member.get("role") == "inner":
                inners.append(ring)
            else:
                outers.append(ring)
        for outer in outers:
            try:
                polygon = Polygon(outer, inners)
                if not polygon.is_valid:
                    polygon = make_valid(polygon)
            except Exception:  # noqa: BLE001
                continue
            parts = [polygon] if isinstance(polygon, Polygon) else list(getattr(polygon, "geoms", []))
            return [part for part in parts if isinstance(part, Polygon) and not part.is_empty]
        return []
    else:
        return []
    try:
        polygon = Polygon(rings[0])
        if not polygon.is_valid:
            polygon = make_valid(polygon)
    except Exception:  # noqa: BLE001
        return []
    if isinstance(polygon, Polygon) and not polygon.is_empty:
        return [polygon]
    return []


def parse_poi_features(
    payload: dict[str, Any], origin_lat: float, origin_lon: float
) -> dict[str, list[dict[str, Any]]]:
    """Parses parking, fuel and covered-court POI features from the roads/POIs payload."""
    parking: list[dict[str, Any]] = []
    fuel: list[dict[str, Any]] = []
    courts: list[dict[str, Any]] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict):
            continue
        element_type = element.get("type")
        element_id = element.get("id")
        if element_id is None:
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        source_id = f"{element_type}/{element_id}"
        amenity = _tag_str(tags, "amenity")
        leisure = _tag_str(tags, "leisure")
        if amenity == "parking":
            for index, polygon in enumerate(_polygon_from_element(element, origin_lat, origin_lon)):
                if polygon.area >= PARKING_MIN_AREA_M2:
                    parking.append(
                        {"source_id": f"{source_id}#{index}", "kind": "osm", "polygon": polygon}
                    )
        if amenity == "fuel":
            geometry: Any = None
            if element_type == "node":
                try:
                    local = lat_lon_to_local(
                        float(element["lat"]), float(element["lon"]), origin_lat, origin_lon
                    )
                    geometry = Point(local.x, local.z)
                except (KeyError, TypeError, ValueError):
                    geometry = None
            else:
                polygons = _polygon_from_element(element, origin_lat, origin_lon)
                if polygons:
                    geometry = polygons[0]
                else:
                    coords = _local_coords(element.get("geometry"), origin_lat, origin_lon)
                    if coords:
                        geometry = Point(coords[len(coords) // 2])
            if geometry is not None:
                representative = geometry.representative_point()
                fuel.append(
                    {
                        "source_id": source_id,
                        "geometry": geometry,
                        "x": float(representative.x),
                        "z": float(representative.y),
                        "name": str(tags.get("name", "") or ""),
                    }
                )
        if leisure == "pitch":
            covered = _tag_str(tags, "covered") in {"yes", "true", "1"}
            sport = _tag_str(tags, "sport") or ""
            geometry = None
            if element_type == "node":
                try:
                    local = lat_lon_to_local(
                        float(element["lat"]), float(element["lon"]), origin_lat, origin_lon
                    )
                    geometry = Point(local.x, local.z)
                except (KeyError, TypeError, ValueError):
                    geometry = None
            else:
                polygons = _polygon_from_element(element, origin_lat, origin_lon)
                if polygons:
                    geometry = polygons[0]
            if geometry is not None:
                representative = geometry.representative_point()
                courts.append(
                    {
                        "source_id": source_id,
                        "geometry": geometry,
                        "x": float(representative.x),
                        "z": float(representative.y),
                        "covered": covered,
                        "sport": sport,
                    }
                )
    parking.sort(key=lambda item: item["source_id"])
    fuel.sort(key=lambda item: item["source_id"])
    courts.sort(key=lambda item: item["source_id"])
    return {"parking": parking, "fuel": fuel, "courts": courts}


def derive_parking_apron_polygons(
    building_lists: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    """Derives ring-shaped commercial apron parking lots around large buildings."""
    aprons: list[dict[str, Any]] = []
    for chunk_id in sorted(building_lists):
        for building in building_lists[chunk_id]:
            if str(building.get("archetype")) != "commercial_large":
                continue
            footprint = building.get("footprint")
            if not isinstance(footprint, list) or len(footprint) < 3:
                continue
            try:
                polygon = Polygon(
                    [(float(x), float(z)) for x, z in footprint],
                    [
                        [(float(x), float(z)) for x, z in hole]
                        for hole in building.get("holes", [])
                    ],
                )
            except Exception:  # noqa: BLE001
                continue
            if polygon.is_empty or polygon.area < PARKING_APRON_MIN_BUILDING_AREA_M2:
                continue
            try:
                apron = polygon.buffer(PARKING_APRON_SETBACK_METERS, join_style="mitre").difference(
                    polygon
                )
                apron = apron.simplify(ROAD_SIMPLIFY_TOLERANCE_M, preserve_topology=True)
            except Exception:  # noqa: BLE001
                continue
            if apron.is_empty:
                continue
            parts = [apron] if isinstance(apron, Polygon) else list(getattr(apron, "geoms", []))
            for index, part in enumerate(parts):
                if isinstance(part, Polygon) and part.area >= PARKING_MIN_AREA_M2:
                    aprons.append(
                        {
                            "source_id": f"apron:{building.get('id', chunk_id)}#{index}",
                            "kind": "apron",
                            "polygon": part,
                        }
                    )
    aprons.sort(key=lambda item: item["source_id"])
    return aprons


def _line_parts(geometry: Any) -> list[LineString]:
    if geometry is None or geometry.is_empty:
        return []
    if isinstance(geometry, LineString):
        return [geometry]
    if isinstance(geometry, MultiLineString):
        return list(geometry.geoms)
    if isinstance(geometry, GeometryCollection):
        parts: list[LineString] = []
        for geom in geometry.geoms:
            parts.extend(_line_parts(geom))
        return parts
    return []


def _polygon_parts(geometry: Any) -> list[Polygon]:
    if geometry is None or geometry.is_empty:
        return []
    if isinstance(geometry, Polygon):
        return [geometry]
    if isinstance(geometry, MultiPolygon):
        return list(geometry.geoms)
    if isinstance(geometry, GeometryCollection):
        parts: list[Polygon] = []
        for geom in geometry.geoms:
            parts.extend(_polygon_parts(geom))
        return parts
    return []


def _segment_tangent(line: LineString, point: Point, span_meters: float = 3.0) -> float:
    length = float(line.length)
    if length <= 1e-6:
        return 0.0
    distance = float(line.project(point))
    start = min(max(distance - span_meters, 0.0), length)
    end = min(max(distance + span_meters, 0.0), length)
    if end - start < 1e-6:
        start = 0.0
        end = length
    p0 = line.interpolate(start)
    p1 = line.interpolate(end)
    return math.atan2(float(p1.y - p0.y), float(p1.x - p0.x))


def _offset_polyline(
    points: list[tuple[float, float]], offset: float, reverse: bool
) -> list[tuple[float, float]]:
    """Offsets a polyline to the right (+offset, RHT) or left (-offset) of travel."""
    if len(points) < 2 or abs(offset) < 1e-9:
        return list(points)
    normal_segments: list[tuple[float, float]] = []
    for start, end in zip(points, points[1:]):
        dx = end[0] - start[0]
        dz = end[1] - start[1]
        length = math.hypot(dx, dz)
        if length < 1e-9:
            normal_segments.append((0.0, 0.0))
        else:
            # Right-hand normal in the x-east / z-south plane.
            normal_segments.append((-dz / length, dx / length))
    result: list[tuple[float, float]] = []
    for index, (x, z) in enumerate(points):
        if index == 0:
            nx, nz = normal_segments[0]
        elif index == len(points) - 1:
            nx, nz = normal_segments[-1]
        else:
            a = normal_segments[index - 1]
            b = normal_segments[index]
            nx = a[0] + b[0]
            nz = a[1] + b[1]
            length = math.hypot(nx, nz)
            if length < 1e-9:
                nx, nz = b
            else:
                nx, nz = nx / length, nz / length
        result.append((x + nx * offset, z + nz * offset))
    if reverse:
        result.reverse()
    return result


def _detect_intersections(
    features: list[RoadFeature],
    traffic_signal_points: list[tuple[float, float]],
) -> list[dict[str, Any]]:
    features_by_id = {feature.source_id: feature for feature in features}
    major = [feature for feature in features if feature.road_class in ROAD_MAJOR_CLASSES]
    lines = {feature.source_id: LineString(feature.points) for feature in major}
    bounds = {source_id: line.bounds for source_id, line in lines.items()}
    candidates: list[tuple[float, float, set[str], set[str]]] = []
    for i, first in enumerate(major):
        line_a = lines[first.source_id]
        a_bounds = bounds[first.source_id]
        for second in major[i + 1 :]:
            b_bounds = bounds[second.source_id]
            if (
                a_bounds[2] < b_bounds[0]
                or b_bounds[2] < a_bounds[0]
                or a_bounds[3] < b_bounds[1]
                or b_bounds[3] < a_bounds[1]
            ):
                continue
            line_b = lines[second.source_id]
            if not line_a.intersects(line_b):
                continue
            try:
                intersection = line_a.intersection(line_b)
            except Exception:  # noqa: BLE001
                continue
            if intersection.is_empty:
                continue
            if hasattr(intersection, "length") and float(intersection.length) > 25.0:
                continue
            points: list[Point] = []
            if isinstance(intersection, Point):
                points.append(intersection)
            else:
                for geom in getattr(intersection, "geoms", []):
                    if isinstance(geom, Point):
                        points.append(geom)
                    elif not geom.is_empty:
                        points.append(geom.representative_point())
                if not points and not intersection.is_empty:
                    points.append(intersection.representative_point())
            for point in points:
                candidates.append(
                    (
                        float(point.x),
                        float(point.y),
                        {first.road_class, second.road_class},
                        {first.source_id, second.source_id},
                    )
                )
    for x, z in traffic_signal_points:
        candidates.append((float(x), float(z), set(), set()))

    candidates.sort(key=lambda item: (round(item[1], 2), round(item[0], 2)))
    from .constants import ROAD_INTERSECTION_MERGE_METERS

    clusters: list[dict[str, Any]] = []
    for x, z, classes, source_ids in candidates:
        matched = None
        for cluster in clusters:
            if math.hypot(cluster["x"] - x, cluster["z"] - z) <= ROAD_INTERSECTION_MERGE_METERS:
                matched = cluster
                break
        if matched is None:
            clusters.append(
                {
                    "x": x,
                    "z": z,
                    "count": 1,
                    "classes": set(classes),
                    "source_ids": set(source_ids),
                    "explicit_signal": not classes and not source_ids,
                }
            )
        else:
            matched["count"] += 1
            matched["x"] += (x - matched["x"]) / matched["count"]
            matched["z"] += (z - matched["z"]) / matched["count"]
            matched["classes"].update(classes)
            matched["source_ids"].update(source_ids)

    intersections: list[dict[str, Any]] = []
    for cluster in clusters:
        signal_sources = [
            source_id
            for source_id in cluster["source_ids"]
            if features_by_id.get(source_id) is not None
            and features_by_id[source_id].road_class in ROAD_SIGNAL_MIN_CLASSES
        ]
        has_signal = bool(cluster["explicit_signal"]) or len(set(signal_sources)) >= 2
        incident = sorted(cluster["source_ids"])
        if not incident:
            continue
        radius = max(
            (features_by_id[source_id].width_meters for source_id in incident if source_id in features_by_id),
            default=6.0,
        ) / 2.0
        intersections.append(
            {
                "x": cluster["x"],
                "z": cluster["z"],
                "has_traffic_signal": has_signal,
                "radius_meters": radius,
                "classes": sorted(cluster["classes"]),
                "source_ids": incident,
            }
        )
    intersections.sort(key=lambda item: (round(item["z"], 2), round(item["x"], 2)))
    return intersections


def build_road_network(
    road_features: list[RoadFeature],
    cells: list[ChunkCell],
    field: ElevationField,
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    chunk_size_meters: float,
    parking_polygons: list[Any] | None = None,
    traffic_signal_points: list[tuple[float, float]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Clips roads, lanes, intersections, crosswalks and parking lots into chunk payloads."""
    del chunk_size_meters
    features_by_id = {feature.source_id: feature for feature in road_features}
    intersections = _detect_intersections(road_features, list(traffic_signal_points or []))

    parking_inputs: list[dict[str, Any]] = []
    for item in parking_polygons or []:
        if isinstance(item, dict):
            polygon = item.get("polygon")
            kind = str(item.get("kind", "osm"))
            source_id = str(item.get("source_id", "parking"))
        else:
            polygon = item
            kind = "osm"
            source_id = "parking"
        if isinstance(polygon, Polygon) and not polygon.is_empty and polygon.area >= PARKING_MIN_AREA_M2:
            parking_inputs.append({"source_id": source_id, "kind": kind, "polygon": polygon})

    result: dict[str, dict[str, Any]] = {}
    for cell in cells:
        cell_box = box(cell.min_x, cell.min_z, cell.max_x, cell.max_z)
        road_entries: list[dict[str, Any]] = []
        for feature in road_features:
            line = LineString(feature.points)
            if not line.intersects(cell_box):
                continue
            try:
                clipped = line.intersection(cell_box)
            except Exception:  # noqa: BLE001
                continue
            parts = _line_parts(clipped)
            for part_index, part in enumerate(parts):
                if part.length < ROAD_MIN_SEGMENT_METERS:
                    continue
                points = _dedupe_points(
                    [(_round(x), _round(z)) for x, z in part.coords]
                )
                if len(points) < 2:
                    continue
                if LineString(points).length < ROAD_MIN_SEGMENT_METERS:
                    continue
                elevations = [
                    _round(
                        field.sample_local(x, z, origin_lat, origin_lon)
                        - base_elevation
                        + ROAD_SURFACE_OFFSET_METERS
                    )
                    for x, z in points
                ]
                road_entries.append(
                    {
                        "source_id": feature.source_id,
                        "part_index": part_index,
                        "class": feature.road_class,
                        "name": feature.name,
                        "widthMeters": feature.width_meters,
                        "lanes": feature.lanes,
                        "hasMedian": feature.has_median,
                        "hasSidewalk": feature.has_sidewalk,
                        "speedLimitMps": feature.speed_limit_mps,
                        "points": [[x, z] for x, z in points],
                        "elevationMeters": elevations,
                    }
                )
        road_entries.sort(
            key=lambda entry: (
                entry["source_id"],
                entry["part_index"],
                entry["points"][0][1],
                entry["points"][0][0],
            )
        )
        roads_payload: list[dict[str, Any]] = []
        for index, entry in enumerate(road_entries, start=1):
            entry["id"] = f"r_{index:04d}"
            roads_payload.append(entry)
        feature_road_ids: dict[str, list[tuple[str, LineString]]] = {}
        for entry in roads_payload:
            line = LineString([(float(x), float(z)) for x, z in entry["points"]])
            feature_road_ids.setdefault(str(entry["source_id"]), []).append(
                (str(entry["id"]), line)
            )

        lanes_payload: list[dict[str, Any]] = []
        for entry in roads_payload:
            if entry["class"] not in ROAD_TRAFFIC_LANE_MIN_CLASSES:
                continue
            points = [(float(x), float(z)) for x, z in entry["points"]]
            elevations = [float(value) for value in entry["elevationMeters"]]
            lanes = int(entry["lanes"])
            lane_width = float(entry["widthMeters"]) / max(lanes, 1)
            half = max(lanes // 2, 1)
            for direction, sign in (("forward", 1.0), ("reverse", -1.0)):
                for lane_index in range(half):
                    offset = sign * lane_width * (0.5 + lane_index)
                    shifted = _offset_polyline(points, offset, reverse=direction == "reverse")
                    if direction == "reverse":
                        lane_elevations = list(reversed(elevations))
                    else:
                        lane_elevations = elevations
                    lanes_payload.append(
                        {
                            "id": f"l_{entry['id']}_{'f' if direction == 'forward' else 'r'}{lane_index + 1}",
                            "roadId": entry["id"],
                            "class": entry["class"],
                            "direction": direction,
                            "laneIndex": lane_index,
                            "speedLimitMps": entry["speedLimitMps"],
                            "points": [
                                [
                                    _round(x),
                                    _round(z),
                                    _round(elevation),
                                ]
                                for (x, z), elevation in zip(shifted, lane_elevations)
                            ],
                        }
                    )

        intersections_payload: list[dict[str, Any]] = []
        crosswalks_payload: list[dict[str, Any]] = []
        for intersection in intersections:
            x = float(intersection["x"])
            z = float(intersection["z"])
            if not (cell.min_x <= x < cell.max_x and cell.min_z <= z < cell.max_z):
                continue
            elevation = _round(
                field.sample_local(x, z, origin_lat, origin_lon)
                - base_elevation
                + ROAD_SURFACE_OFFSET_METERS
            )
            intersections_payload.append(
                {
                    "id": "",
                    "x": _round(x),
                    "z": _round(z),
                    "y": elevation,
                    "hasTrafficSignal": bool(intersection["has_traffic_signal"]),
                    "radiusMeters": _round(intersection["radius_meters"]),
                    "roadClasses": list(intersection["classes"]),
                }
            )
            point = Point(x, z)
            for source_id in intersection["source_ids"]:
                feature = features_by_id.get(source_id)
                if feature is None or feature.road_class not in ROAD_MAJOR_CLASSES:
                    continue
                candidates = feature_road_ids.get(source_id, [])
                if not candidates:
                    continue
                road_id, nearest_line = min(
                    candidates, key=lambda item: item[1].distance(point)
                )
                global_id = feature.source_id
                tangent = _segment_tangent(LineString(feature.points), point)
                offset = (
                    feature.width_meters * 0.5
                    + ROAD_CROSSWALK_OFFSET_METERS
                    + ROAD_CROSSWALK_WIDTH_METERS * 0.5
                )
                for sign in (-1.0, 1.0):
                    cx = x + math.cos(tangent) * offset * sign
                    cz = z + math.sin(tangent) * offset * sign
                    if not (cell.min_x <= cx < cell.max_x and cell.min_z <= cz < cell.max_z):
                        continue
                    crosswalks_payload.append(
                        {
                            "id": "",
                            "roadId": road_id,
                            "roadSourceId": global_id,
                            "x": _round(cx),
                            "z": _round(cz),
                            "y": _round(
                                field.sample_local(cx, cz, origin_lat, origin_lon)
                                - base_elevation
                                + ROAD_SURFACE_OFFSET_METERS
                            ),
                            # Long axis runs across the road, perpendicular to the tangent.
                            "yawRad": _round(tangent + math.pi / 2.0, 4),
                            "widthMeters": ROAD_CROSSWALK_WIDTH_METERS,
                            "lengthMeters": _round(
                                feature.width_meters + ROAD_CROSSWALK_EXTRA_LENGTH_METERS
                            ),
                        }
                    )
        intersections_payload.sort(key=lambda item: (item["z"], item["x"]))
        for index, item in enumerate(intersections_payload, start=1):
            item["id"] = f"i_{index:04d}"
        crosswalks_payload.sort(key=lambda item: (item["roadSourceId"], item["z"], item["x"]))
        for index, item in enumerate(crosswalks_payload, start=1):
            item["id"] = f"c_{index:04d}"

        parking_payload: list[dict[str, Any]] = []
        for item in parking_inputs:
            polygon = item["polygon"]
            if not polygon.intersects(cell_box):
                continue
            try:
                clipped = polygon.intersection(cell_box)
            except Exception:  # noqa: BLE001
                continue
            for part in _polygon_parts(clipped):
                if part.is_empty or part.area < PARKING_MIN_AREA_M2:
                    continue
                rings = [
                    [[_round(x), _round(z)] for x, z in part.exterior.coords[:-1]]
                ]
                for interior in part.interiors:
                    rings.append([[_round(x), _round(z)] for x, z in interior.coords[:-1]])
                if len(rings[0]) < 3:
                    continue
                parking_payload.append(
                    {
                        "id": "",
                        "kind": item["kind"],
                        "sourceId": item["source_id"],
                        "areaM2": _round(part.area),
                        "rings": rings,
                    }
                )
        parking_payload.sort(key=lambda item: (item["sourceId"], item["rings"][0][0][1], item["rings"][0][0][0]))
        for index, item in enumerate(parking_payload, start=1):
            item["id"] = f"pa_{index:04d}"

        result[cell.chunk_id] = {
            "roads": roads_payload,
            "trafficLanes": lanes_payload,
            "intersections": intersections_payload,
            "crosswalks": crosswalks_payload,
            "parkingAreas": parking_payload,
        }
    return result


def roads_chunk_payload(chunk_id: str, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "chunkId": chunk_id,
        "roads": data.get("roads", []),
        "trafficLanes": data.get("trafficLanes", []),
        "intersections": data.get("intersections", []),
        "crosswalks": data.get("crosswalks", []),
        "parkingAreas": data.get("parkingAreas", []),
    }
