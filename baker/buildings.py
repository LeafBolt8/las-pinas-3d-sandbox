"""OSM Overpass buildings, optional Overture merge, Las Piñas archetypes and roof sampling."""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field
from typing import Any, Iterable

import numpy as np
from PIL import Image
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.validation import make_valid

from .constants import (
    ARCHETYPE_COMMERCIAL_LARGE,
    ARCHETYPE_COMMERCIAL_STRIP,
    ARCHETYPE_MIDRISE_CONDO,
    ARCHETYPE_RESIDENTIAL_HOUSE,
    COMMERCIAL_BUILDING_TAGS,
    COMMERCIAL_LARGE_MALL_MIN_AREA_M2,
    COMMERCIAL_LARGE_MIN_AREA_M2,
    COMMERCIAL_STRIP_MIN_AREA_M2,
    COORDINATE_DECIMALS,
    DEFAULT_ROOF_RGB,
    DEFAULT_ROOF_STYLES,
    HEIGHT_ROUNDING_METERS,
    HEIGHT_VARIATION_MAX,
    HEIGHT_VARIATION_MIN,
    HIPPED_ROOF_HASH_MODULUS,
    INDUSTRIAL_BUILDING_TAGS,
    MIDRISE_BUILDING_TAGS,
    MIDRISE_MIN_HEIGHT_METERS,
    MIDRISE_MIN_LEVELS,
    MIN_BUILDING_AREA_M2,
    NEAR_PRIMARY_ROAD_METERS,
    OVERPASS_TIMEOUT_SECONDS,
    OVERTURE_IOU_THRESHOLD,
    OVERTURE_STAC_CATALOG_URL,
    POLYGON_SIMPLIFY_TOLERANCE_M,
    RESIDENTIAL_BUILDING_TAGS,
    ROAD_CLASSES_FOR_PROXIMITY,
    ROOF_PITCH_DEGREES,
    ROOF_SAMPLE_INSET_METERS,
    ROOF_SAMPLE_MAX_POINTS,
    ROOF_SAMPLE_TARGET_POINTS,
    ROOF_SHADOW_MAX_LUMA,
    ROOF_SHADOW_MIN_LUMA,
    ROOF_SHADOW_MIN_SUM,
    SCHEMA_VERSION,
    STORY_HEIGHT_METERS,
    WALL_PALETTE,
    fallback_height_meters,
)
from .elevation import ElevationField
from .fetchers import DataFetcher, FetchError, fetch_overpass_json
from .geo import Bounds, ChunkCell, lat_lon_to_local, local_to_chunk_cell


@dataclass
class BuildingFeature:
    """A footprint in local meters with its untrusted OSM/Overture attributes."""

    source_id: str
    source: str
    polygon: Polygon
    tags: dict[str, Any] = field(default_factory=dict)
    explicit_height_m: float | None = None
    explicit_levels: int | None = None


def _tag_str(tags: dict[str, Any], key: str) -> str | None:
    value = tags.get(key)
    if value is None:
        return None
    if isinstance(value, bool):
        return "yes" if value else "no"
    text = str(value).strip().lower()
    return text or None


def _parse_measure(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        text = str(value).strip().lower().replace(",", ".")
        text = text.replace("meters", "").replace("meter", "").replace("m", "").strip()
        try:
            number = float(text)
        except ValueError:
            parts = text.split()
            try:
                number = float(parts[0])
            except (ValueError, IndexError):
                return None
    if not math.isfinite(number) or number <= 0.0:
        return None
    return number


def parse_height_tags(tags: dict[str, Any]) -> tuple[float | None, int | None]:
    """Extracts explicit height (meters) and level count from tags when valid."""
    height = _parse_measure(tags.get("height"))
    levels_raw = _parse_measure(tags.get("building:levels"))
    levels = int(round(levels_raw)) if levels_raw is not None and levels_raw >= 1 else None
    if height is None and levels is not None:
        height = levels * STORY_HEIGHT_METERS
    if height is not None and (height < 2.0 or height > 300.0):
        height = None
    return height, levels


def _local_ring(
    geometry_points: Any, origin_lat: float, origin_lon: float
) -> list[tuple[float, float]]:
    if not isinstance(geometry_points, list):
        return []
    coords: list[tuple[float, float]] = []
    for point in geometry_points:
        if not isinstance(point, dict):
            continue
        try:
            lat = float(point["lat"])
            lon = float(point["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        local = lat_lon_to_local(lat, lon, origin_lat, origin_lon)
        coords.append((local.x, local.z))
    if len(coords) >= 2 and coords[0] == coords[-1]:
        coords = coords[:-1]
    return coords


def _clean_polygon_parts(raw: Polygon) -> list[Polygon]:
    parts: list[Polygon] = []
    if raw.is_empty:
        return parts
    if not raw.is_valid:
        raw = make_valid(raw)
    candidates: list[Polygon] = []
    if isinstance(raw, Polygon):
        candidates.append(raw)
    elif isinstance(raw, MultiPolygon):
        candidates.extend(raw.geoms)
    else:
        for geom in getattr(raw, "geoms", []):
            if isinstance(geom, Polygon):
                candidates.append(geom)
    for candidate in candidates:
        if candidate.is_empty or candidate.area < MIN_BUILDING_AREA_M2:
            continue
        simplified = candidate.simplify(
            POLYGON_SIMPLIFY_TOLERANCE_M, preserve_topology=True
        )
        if not isinstance(simplified, Polygon) or simplified.is_empty:
            continue
        if not simplified.is_valid:
            simplified = make_valid(simplified)
        if isinstance(simplified, Polygon) and simplified.area >= MIN_BUILDING_AREA_M2:
            parts.append(simplified)
    return parts


def parse_overpass_buildings(
    payload: dict[str, Any], origin_lat: float, origin_lon: float
) -> list[BuildingFeature]:
    """Parses Overpass ways and multipolygon relations, preserving concave rings and holes."""
    features: list[BuildingFeature] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict):
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        if _tag_str(tags, "building") is None and "building:part" not in tags:
            continue
        element_type = element.get("type")
        element_id = element.get("id")
        if element_id is None:
            continue
        explicit_height, explicit_levels = parse_height_tags(tags)
        base_id = f"{element_type}/{element_id}"
        if element_type == "way":
            outer = _local_ring(element.get("geometry"), origin_lat, origin_lon)
            if len(outer) < 3:
                continue
            try:
                raw = Polygon(outer)
            except Exception:  # noqa: BLE001 - untrusted geometry
                continue
            for index, part in enumerate(_clean_polygon_parts(raw)):
                features.append(
                    BuildingFeature(
                        source_id=f"{base_id}#{index}",
                        source="osm",
                        polygon=part,
                        tags=dict(tags),
                        explicit_height_m=explicit_height,
                        explicit_levels=explicit_levels,
                    )
                )
        elif element_type == "relation":
            members = element.get("members")
            if not isinstance(members, list):
                continue
            outers: list[list[tuple[float, float]]] = []
            inners: list[list[tuple[float, float]]] = []
            for member in members:
                if not isinstance(member, dict) or member.get("type") != "way":
                    continue
                ring = _local_ring(member.get("geometry"), origin_lat, origin_lon)
                if len(ring) < 3:
                    continue
                if member.get("role") == "inner":
                    inners.append(ring)
                else:
                    outers.append(ring)
            for outer_index, outer in enumerate(outers):
                try:
                    raw = Polygon(outer, inners)
                except Exception:  # noqa: BLE001 - untrusted geometry
                    continue
                for part_index, part in enumerate(_clean_polygon_parts(raw)):
                    features.append(
                        BuildingFeature(
                            source_id=f"{base_id}#{outer_index}_{part_index}",
                            source="osm",
                            polygon=part,
                            tags=dict(tags),
                            explicit_height_m=explicit_height,
                            explicit_levels=explicit_levels,
                        )
                    )
    return features


def parse_overpass_roads(
    payload: dict[str, Any], origin_lat: float, origin_lon: float
) -> list[Any]:
    """Parses major road centerlines into local-meter LineStrings for proximity tests."""
    from shapely.geometry import LineString

    roads: list[Any] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict) or element.get("type") != "way":
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        road_class = _tag_str(tags, "highway")
        if road_class not in ROAD_CLASSES_FOR_PROXIMITY:
            continue
        ring = _local_ring(element.get("geometry"), origin_lat, origin_lon)
        if len(ring) >= 2:
            roads.append(LineString(ring))
    return roads


def intersection_over_union(first: Polygon, second: Polygon) -> float:
    try:
        intersection = first.intersection(second).area
        if intersection <= 0.0:
            return 0.0
        union = first.union(second).area
        return float(intersection / union) if union > 0.0 else 0.0
    except Exception:  # noqa: BLE001 - invalid untrusted geometry
        return 0.0


def merge_overture_and_osm(
    osm_buildings: list[BuildingFeature],
    overture_buildings: list[BuildingFeature],
    iou_threshold: float = OVERTURE_IOU_THRESHOLD,
) -> list[BuildingFeature]:
    """Keeps Overture footprints only when they do not overlap an OSM footprint above the IoU threshold."""
    merged: list[BuildingFeature] = list(osm_buildings)
    for candidate in overture_buildings:
        duplicate = False
        for existing in osm_buildings:
            if not candidate.polygon.intersects(existing.polygon):
                continue
            if intersection_over_union(candidate.polygon, existing.polygon) >= iou_threshold:
                duplicate = True
                break
        if not duplicate:
            merged.append(candidate)
    return merged


def fetch_overture_buildings(
    fetcher: DataFetcher, bounds: Bounds, origin_lat: float, origin_lon: float
) -> tuple[list[BuildingFeature], str]:
    """Optional Overture Maps GeoParquet path via duckdb. Returns (features, status)."""
    try:
        import duckdb  # type: ignore[import-not-found]
    except Exception:  # noqa: BLE001 - optional dependency
        return [], "skipped:duckdb-unavailable"

    try:
        catalog_text = fetcher.fetch_text(OVERTURE_STAC_CATALOG_URL)
        catalog = json.loads(catalog_text)
        parquet_url = _find_overture_parquet_url(catalog)
        if parquet_url is None:
            return [], "skipped:overture-parquet-not-found"
        connection = duckdb.connect()
        try:
            connection.execute("INSTALL httpfs")
            connection.execute("LOAD httpfs")
            query = (
                "SELECT id, ST_AsGeoJSON(geometry) AS geojson, height, num_floors, subtype "
                f"FROM read_parquet('{parquet_url}') "
                "WHERE bbox.xmin <= ? AND bbox.xmax >= ? AND bbox.ymin <= ? AND bbox.ymax >= ?"
            )
            rows = connection.execute(
                query,
                [bounds.max_lon, bounds.min_lon, bounds.min_lat, bounds.max_lat],
            ).fetchall()
        finally:
            connection.close()
    except Exception as error:  # noqa: BLE001 - optional path must never crash the bake
        return [], f"skipped:overture-unreachable:{type(error).__name__}"

    features: list[BuildingFeature] = []
    for row in rows:
        try:
            identifier, geojson_text, height, num_floors, subtype = row[0], row[1], row[2], row[3], row[4]
            geometry = json.loads(geojson_text)
            polygons = (
                [geometry["coordinates"]]
                if geometry.get("type") == "Polygon"
                else geometry.get("coordinates", [])
                if geometry.get("type") == "MultiPolygon"
                else []
            )
            for polygon_index, rings in enumerate(polygons):
                if not rings:
                    continue
                outer_ring = _local_ring(
                    [{"lat": lat, "lon": lon} for lon, lat in rings[0]],
                    origin_lat,
                    origin_lon,
                )
                inner_rings = [
                    _local_ring(
                        [{"lat": lat, "lon": lon} for lon, lat in hole],
                        origin_lat,
                        origin_lon,
                    )
                    for hole in rings[1:]
                ]
                raw = Polygon(outer_ring, inner_rings)
                tags: dict[str, Any] = {"building": str(subtype) if subtype else "yes"}
                explicit_height, explicit_levels = parse_height_tags(
                    {"height": height, "building:levels": num_floors}
                )
                for part_index, part in enumerate(_clean_polygon_parts(raw)):
                    features.append(
                        BuildingFeature(
                            source_id=f"overture/{identifier}#{polygon_index}_{part_index}",
                            source="overture",
                            polygon=part,
                            tags=tags,
                            explicit_height_m=explicit_height,
                            explicit_levels=explicit_levels,
                        )
                    )
        except Exception:  # noqa: BLE001 - untrusted row
            continue
    return features, "used:overture-overturemaps"


def _find_overture_parquet_url(catalog: Any) -> str | None:
    """Searches a STAC catalog for a buildings parquet asset href."""
    stack: list[Any] = [catalog]
    visited = 0
    while stack and visited < 200:
        visited += 1
        node = stack.pop()
        if isinstance(node, dict):
            node_type = str(node.get("type", "")).lower()
            node_id = str(node.get("id", "")).lower()
            if "buildings" in node_id:
                assets = node.get("assets")
                if isinstance(assets, dict):
                    for asset in assets.values():
                        href = asset.get("href") if isinstance(asset, dict) else None
                        if isinstance(href, str) and href.endswith(".parquet"):
                            return href
            for key in ("links", "children", "assets"):
                child = node.get(key)
                if isinstance(child, dict):
                    stack.extend(child.values())
                elif isinstance(child, list):
                    stack.extend(child)
            for key in ("href",):
                href = node.get(key)
                if (
                    isinstance(href, str)
                    and href.endswith(".parquet")
                    and "building" in href.lower()
                    and node_type != "application/json"
                ):
                    return href
        elif isinstance(node, list):
            stack.extend(node)
    return None


def _hash_unit(key: str, salt: str = "") -> float:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") / float(2**32)


def _hash_int(key: str, salt: str = "") -> int:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big")


def _nearest_road_distance(
    polygon: Polygon, road_union: Any, road_prepared: Any
) -> float:
    if road_union is None or road_union.is_empty:
        return math.inf
    if road_prepared is not None and road_prepared.intersects(polygon):
        return 0.0
    try:
        return float(polygon.distance(road_union))
    except Exception:  # noqa: BLE001
        return math.inf


def classify_archetype(
    tags: dict[str, Any],
    area_m2: float,
    near_primary_road: bool,
    height_m: float | None,
    levels: int | None,
) -> str:
    """Classifies a building into one of the four Las Piñas archetypes."""
    building = _tag_str(tags, "building") or "yes"
    if building in {"garage", "garages", "roof", "kiosk", "shed", "hut"}:
        return ARCHETYPE_RESIDENTIAL_HOUSE

    effective_height = height_m
    if effective_height is None and levels is not None:
        effective_height = levels * STORY_HEIGHT_METERS

    if (
        (effective_height is not None and effective_height >= MIDRISE_MIN_HEIGHT_METERS)
        or (levels is not None and levels >= MIDRISE_MIN_LEVELS)
    ):
        return ARCHETYPE_MIDRISE_CONDO
    if building in MIDRISE_BUILDING_TAGS and (
        area_m2 >= COMMERCIAL_LARGE_MIN_AREA_M2 or (near_primary_road and area_m2 >= 300.0)
    ):
        return ARCHETYPE_MIDRISE_CONDO

    if building in COMMERCIAL_BUILDING_TAGS or building in INDUSTRIAL_BUILDING_TAGS:
        if area_m2 >= COMMERCIAL_LARGE_MIN_AREA_M2:
            return ARCHETYPE_COMMERCIAL_LARGE
        if (
            building in {"mall", "supermarket", "department_store", "wholesale"}
            and area_m2 >= 400.0
        ) or area_m2 >= COMMERCIAL_LARGE_MALL_MIN_AREA_M2:
            return ARCHETYPE_COMMERCIAL_LARGE
        if near_primary_road and area_m2 >= 60.0:
            return ARCHETYPE_COMMERCIAL_STRIP
        if area_m2 >= 600.0:
            return ARCHETYPE_COMMERCIAL_STRIP
        return ARCHETYPE_RESIDENTIAL_HOUSE

    if near_primary_road and area_m2 >= COMMERCIAL_STRIP_MIN_AREA_M2 * 3.0:
        return ARCHETYPE_COMMERCIAL_STRIP
    if building in RESIDENTIAL_BUILDING_TAGS:
        return ARCHETYPE_RESIDENTIAL_HOUSE
    if area_m2 >= COMMERCIAL_LARGE_MALL_MIN_AREA_M2:
        return ARCHETYPE_COMMERCIAL_LARGE
    return ARCHETYPE_RESIDENTIAL_HOUSE


def estimate_height(
    archetype: str, area_m2: float, feature: BuildingFeature
) -> float:
    if feature.explicit_height_m is not None:
        return round(feature.explicit_height_m, COORDINATE_DECIMALS)
    base = fallback_height_meters(archetype, area_m2)
    jitter = HEIGHT_VARIATION_MIN + (HEIGHT_VARIATION_MAX - HEIGHT_VARIATION_MIN) * _hash_unit(
        feature.source_id, "height"
    )
    stepped = base * jitter
    stepped = round(stepped / HEIGHT_ROUNDING_METERS) * HEIGHT_ROUNDING_METERS
    minimum = max(HEIGHT_ROUNDING_METERS, base * HEIGHT_VARIATION_MIN)
    return float(max(minimum, stepped))


def choose_roof_style(
    archetype: str, feature: BuildingFeature, near_primary_road: bool
) -> str:
    if archetype == ARCHETYPE_RESIDENTIAL_HOUSE:
        corner_lot = near_primary_road and (
            _hash_int(feature.source_id, "hip") % HIPPED_ROOF_HASH_MODULUS == 0
        )
        return "hipped" if corner_lot else "gabled"
    return DEFAULT_ROOF_STYLES[archetype]


def _round_coord(value: float) -> float:
    rounded = round(float(value), COORDINATE_DECIMALS)
    return 0.0 if rounded == 0.0 else rounded


def _round_ring(coords: Iterable[tuple[float, float]]) -> list[list[float]]:
    ring = [[_round_coord(x), _round_coord(z)] for x, z in coords]
    if len(ring) >= 2 and ring[0] == ring[-1]:
        ring = ring[:-1]
    return ring


def sample_roof_rgb(
    image_array: np.ndarray,
    cell: ChunkCell,
    polygon: Polygon,
    chunk_size_meters: float,
) -> tuple[int, int, int]:
    """Median satellite RGB inside the eroded footprint, ignoring dark shadow pixels."""
    height_px, width_px = image_array.shape[:2]
    eroded = polygon.buffer(-ROOF_SAMPLE_INSET_METERS)
    sample_polygon = eroded if (not eroded.is_empty and eroded.area > 1.0) else polygon
    min_x, min_z, max_x, max_z = sample_polygon.bounds
    area = max(sample_polygon.area, 1.0)
    step = max(0.35, math.sqrt(area) / ROOF_SAMPLE_TARGET_POINTS)
    prepared = prep(sample_polygon)

    points: list[tuple[float, float]] = []
    z = min_z + step / 2.0
    guard = 0
    while z <= max_z and guard < ROOF_SAMPLE_MAX_POINTS * 4:
        x = min_x + step / 2.0
        while x <= max_x and guard < ROOF_SAMPLE_MAX_POINTS * 4:
            guard += 1
            if prepared.contains(_point(x, z)):
                points.append((x, z))
                if len(points) >= ROOF_SAMPLE_MAX_POINTS:
                    break
            x += step
        if len(points) >= ROOF_SAMPLE_MAX_POINTS:
            break
        z += step

    if not points:
        representative = sample_polygon.representative_point()
        points.append((representative.x, representative.y))

    samples: list[tuple[int, int, int]] = []
    for x, z in points:
        col = int((x - cell.min_x) / chunk_size_meters * (width_px - 1))
        row = int((z - cell.min_z) / chunk_size_meters * (height_px - 1))
        col = min(max(col, 0), width_px - 1)
        row = min(max(row, 0), height_px - 1)
        pixel = image_array[row, col]
        samples.append((int(pixel[0]), int(pixel[1]), int(pixel[2])))

    filtered: list[tuple[int, int, int]] = []
    for r, g, b in samples:
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        if (
            ROOF_SHADOW_MIN_LUMA <= luma <= ROOF_SHADOW_MAX_LUMA
            and (r + g + b) >= ROOF_SHADOW_MIN_SUM
        ):
            filtered.append((r, g, b))
    usable = filtered if filtered else samples
    if not usable:
        return DEFAULT_ROOF_RGB
    red = int(round(float(np.median([p[0] for p in usable]))))
    green = int(round(float(np.median([p[1] for p in usable]))))
    blue = int(round(float(np.median([p[2] for p in usable]))))
    return (min(max(red, 0), 255), min(max(green, 0), 255), min(max(blue, 0), 255))


def _point(x: float, z: float) -> Any:
    from shapely.geometry import Point

    return Point(x, z)


def build_chunk_buildings(
    features: list[BuildingFeature],
    cells: list[ChunkCell],
    chunk_images: dict[str, np.ndarray],
    field: ElevationField,
    roads: list[Any],
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    chunk_size_meters: float,
) -> dict[str, list[dict[str, object]]]:
    """Assigns each building to one chunk by centroid, then enriches geometry and colors."""
    road_union = unary_union(roads) if roads else None
    road_prepared = prep(road_union) if road_union is not None else None
    per_chunk: dict[str, list[tuple[tuple[float, float, str], dict[str, object]]]] = {
        cell.chunk_id: [] for cell in cells
    }
    for feature in features:
        polygon = feature.polygon
        if polygon.is_empty or not isinstance(polygon, Polygon):
            continue
        centroid = polygon.centroid
        cell = local_to_chunk_cell(centroid.x, centroid.y, cells)
        if cell is None:
            continue
        area = float(polygon.area)
        near_road_distance = _nearest_road_distance(polygon, road_union, road_prepared)
        near_primary_road = near_road_distance <= NEAR_PRIMARY_ROAD_METERS
        archetype = classify_archetype(
            feature.tags,
            area,
            near_primary_road,
            feature.explicit_height_m,
            feature.explicit_levels,
        )
        height = estimate_height(archetype, area, feature)
        roof_style = choose_roof_style(archetype, feature, near_primary_road)
        wall_index = _hash_int(feature.source_id, "wall") % len(WALL_PALETTE)
        wall_rgb = WALL_PALETTE[wall_index]
        roof_rgb = sample_roof_rgb(
            chunk_images[cell.chunk_id], cell, polygon, chunk_size_meters
        )
        exterior = list(polygon.exterior.coords)
        elevations = [
            field.sample_local(x, z, origin_lat, origin_lon) - base_elevation
            for x, z in exterior
        ]
        ground_min = round(min(elevations), COORDINATE_DECIMALS) if elevations else 0.0
        ground_min = 0.0 if ground_min == 0.0 else ground_min

        footprint = _round_ring(polygon.exterior.coords)
        holes = [_round_ring(interior.coords) for interior in polygon.interiors]
        if len(footprint) < 3:
            continue
        payload: dict[str, object] = {
            "id": "",
            "archetype": archetype,
            "roofStyle": roof_style,
            "footprint": footprint,
            "holes": holes,
            "heightMeters": height,
            "baseElevationMeters": ground_min,
            "roofRgb": [roof_rgb[0], roof_rgb[1], roof_rgb[2]],
            "wallRgb": [wall_rgb[0], wall_rgb[1], wall_rgb[2]],
            "wallRgbIndex": wall_index,
            "roofPitchDeg": ROOF_PITCH_DEGREES[roof_style],
            "source": feature.source,
        }
        sort_key = (round(centroid.y, 2), round(centroid.x, 2), feature.source_id)
        per_chunk[cell.chunk_id].append((sort_key, payload))

    result: dict[str, list[dict[str, object]]] = {}
    for cell in cells:
        entries = sorted(per_chunk[cell.chunk_id], key=lambda item: item[0])
        buildings: list[dict[str, object]] = []
        for index, (_key, payload) in enumerate(entries, start=1):
            payload["id"] = f"b_{index:04d}"
            buildings.append(payload)
        result[cell.chunk_id] = buildings
    return result


def buildings_chunk_payload(
    chunk_id: str, buildings: list[dict[str, object]]
) -> dict[str, object]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "chunkId": chunk_id,
        "buildings": buildings,
    }


def overpass_buildings_query(bounds: Bounds) -> str:
    bbox = f"{bounds.min_lat},{bounds.min_lon},{bounds.max_lat},{bounds.max_lon}"
    return (
        f"[out:json][timeout:{OVERPASS_TIMEOUT_SECONDS}];"
        "("
        f'way["building"]({bbox});'
        f'relation["building"]({bbox});'
        f'way["highway"~"^(trunk|primary|secondary|tertiary)$"]({bbox});'
        f'relation["highway"~"^(trunk|primary|secondary|tertiary)$"]({bbox});'
        ");"
        "out body geom;"
    )


def load_buildings(
    fetcher: DataFetcher,
    bounds: Bounds,
    origin_lat: float,
    origin_lon: float,
) -> tuple[list[BuildingFeature], list[Any], str, dict[str, Any]]:
    """Fetches OSM buildings and roads, then merges optional Overture footprints."""
    payload = fetch_overpass_json(fetcher, overpass_buildings_query(bounds))
    elements = payload.get("elements")
    if not isinstance(elements, list) or not elements:
        raise FetchError("Overpass returned no building or road elements")
    osm_buildings = parse_overpass_buildings(payload, origin_lat, origin_lon)
    roads = parse_overpass_roads(payload, origin_lat, origin_lon)
    overture_buildings, overture_status = fetch_overture_buildings(
        fetcher, bounds, origin_lat, origin_lon
    )
    if overture_buildings:
        merged = merge_overture_and_osm(osm_buildings, overture_buildings)
        status = f"merged:osm+overture({overture_status})"
    else:
        merged = osm_buildings
        status = f"osm-overpass({overture_status})"
    counts = {
        "osmParsed": len(osm_buildings),
        "overtureParsed": len(overture_buildings),
        "merged": len(merged),
    }
    return merged, roads, status, counts
