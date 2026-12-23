"""OSM Overpass buildings, optional Overture merge, Las Piñas archetypes and roof sampling."""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field
from typing import Any, Iterable

import numpy as np
from PIL import Image
from shapely import from_wkb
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
    CONDO_WALL_PALETTE_RGB,
    HIPPED_ROOF_HASH_MODULUS,
    INDUSTRIAL_BUILDING_TAGS,
    LARGE_NON_RESIDENTIAL_AREA_SQM,
    MALL_DEFAULT_HEIGHT_METERS,
    MALL_MAX_HEIGHT_METERS,
    MALL_MIN_AREA_SQM,
    MALL_MIN_HEIGHT_METERS,
    MALL_NAME_TOKENS,
    MIDRISE_BUILDING_TAGS,
    MIDRISE_MIN_HEIGHT_METERS,
    MIDRISE_MIN_LEVELS,
    MIN_BUILDING_AREA_M2,
    NEAR_PRIMARY_ROAD_METERS,
    OVERPASS_TIMEOUT_SECONDS,
    OVERTURE_IOU_THRESHOLD,
    PERIMETER_FENCE_RESIDENTIAL_PROBABILITY,
    PHILIPPINE_HOUSE_WALL_TONES,
    ROOF_CONDITION_THRESHOLDS,
    SOLAR_HEATER_CONDO_PROBABILITY,
    SOLAR_HEATER_RESIDENTIAL_MIN_AREA_M2,
    SOLAR_HEATER_RESIDENTIAL_PROBABILITY,
    WATER_TANK_FLAT_PROBABILITY,
    WATER_TANK_MIDRISE_PROBABILITY,
    WATER_TANK_OTHER_PROBABILITY,
    OVERTURE_ROOF_SHAPE_MAP,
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
    TERRAIN_PAD_MIN_AREA_SQM,
    WALL_PALETTE,
    WAREHOUSE_MAX_HEIGHT_METERS,
    WAREHOUSE_MIN_HEIGHT_METERS,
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
    explicit_roof_style: str | None = None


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
    # 3D-building relations (outline + part) carry optional taller landmark heights.
    outline_hints: dict[Any, tuple[float | None, int | None]] = {}
    for element in payload.get("elements", []):
        if not isinstance(element, dict) or element.get("type") != "relation":
            continue
        members = element.get("members")
        if not isinstance(members, list):
            continue
        rel_tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        hint_height, hint_levels = parse_height_tags(rel_tags)
        outline_refs: set[Any] = set()
        for member in members:
            if not isinstance(member, dict) or member.get("type") != "way":
                continue
            role = member.get("role")
            if role == "outline" and member.get("ref") is not None:
                outline_refs.add(member.get("ref"))
            elif role == "part":
                part_tags = member.get("tags") if isinstance(member.get("tags"), dict) else {}
                part_height, part_levels = parse_height_tags(part_tags)
                if part_height is not None and (hint_height is None or part_height > hint_height):
                    hint_height = part_height
                if part_levels is not None and (hint_levels is None or part_levels > hint_levels):
                    hint_levels = part_levels
        for ref in outline_refs:
            current_height, current_levels = outline_hints.get(ref, (None, None))
            merged_height = max(current_height or 0.0, hint_height or 0.0)
            merged_levels = max(current_levels or 0, hint_levels or 0)
            outline_hints[ref] = (
                merged_height if merged_height > 0.0 else None,
                merged_levels if merged_levels > 0 else None,
            )

    features: list[BuildingFeature] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict):
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        if _tag_str(tags, "building") is None:
            continue
        element_type = element.get("type")
        element_id = element.get("id")
        if element_id is None:
            continue
        explicit_height, explicit_levels = parse_height_tags(tags)
        base_id = f"{element_type}/{element_id}"
        if element_type == "way":
            hint = outline_hints.get(element_id)
            if hint is not None:
                hint_height, hint_levels = hint
                if hint_height is not None and (explicit_height is None or hint_height > explicit_height):
                    explicit_height = hint_height
                if hint_levels is not None and (explicit_levels is None or hint_levels > explicit_levels):
                    explicit_levels = hint_levels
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
            roles = {
                str(member.get("role", ""))
                for member in members
                if isinstance(member, dict)
            }
            # Outline/part building relations must not duplicate the outline way footprint.
            if "outline" in roles or "part" in roles:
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


def _overture_building_tag(row: dict[str, Any]) -> str:
    """Maps Overture subtype/class fields onto the OSM building tag vocabulary."""
    known = (
        RESIDENTIAL_BUILDING_TAGS
        | MIDRISE_BUILDING_TAGS
        | COMMERCIAL_BUILDING_TAGS
        | INDUSTRIAL_BUILDING_TAGS
    )
    for key in ("subtype", "class"):
        value = _tag_str(row, key)
        if value is None:
            continue
        if value in known:
            return value
        if value in {"condo", "condominium"}:
            return "apartments"
        if value in {"shop", "store"}:
            return "retail"
        if value in {"outbuilding"}:
            return "shed"
    return "yes"


def parse_overture_rows(
    rows: list[dict[str, Any]], origin_lat: float, origin_lon: float
) -> list[BuildingFeature]:
    """Parses cached Overture WKB rows into local-meter features, keeping concave rings and holes."""
    features: list[BuildingFeature] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        identifier = row.get("id")
        wkb_value = row.get("wkb")
        if identifier is None or not isinstance(wkb_value, (str, bytes, bytearray, memoryview)):
            continue
        try:
            wkb_bytes = (
                bytes.fromhex(wkb_value) if isinstance(wkb_value, str) else bytes(wkb_value)
            )
            geometry = from_wkb(wkb_bytes)
        except Exception:  # noqa: BLE001 - untrusted WKB bytes
            continue
        if geometry is None or geometry.is_empty:
            continue
        if isinstance(geometry, Polygon):
            polygons = [geometry]
        elif isinstance(geometry, MultiPolygon):
            polygons = list(geometry.geoms)
        else:
            continue
        tags: dict[str, Any] = {"building": _overture_building_tag(row)}
        for key in ("subtype", "class", "roof_shape"):
            value = row.get(key)
            if value is not None:
                tags[f"overture:{key}"] = str(value)
        roof_shape = _tag_str(row, "roof_shape")
        if roof_shape is not None:
            tags["roof:shape"] = roof_shape
        explicit_height, explicit_levels = parse_height_tags(
            {"height": row.get("height"), "building:levels": row.get("num_floors")}
        )
        explicit_roof_style = OVERTURE_ROOF_SHAPE_MAP.get(roof_shape or "")
        for polygon_index, polygon in enumerate(polygons):
            outer = [
                _local_xz(lon, lat, origin_lat, origin_lon)
                for lon, lat in polygon.exterior.coords
            ]
            holes = [
                [_local_xz(lon, lat, origin_lat, origin_lon) for lon, lat in interior.coords]
                for interior in polygon.interiors
            ]
            if len(outer) < 3:
                continue
            try:
                raw = Polygon(outer, holes)
            except Exception:  # noqa: BLE001 - untrusted geometry
                continue
            for part_index, part in enumerate(_clean_polygon_parts(raw)):
                features.append(
                    BuildingFeature(
                        source_id=f"overture/{identifier}#{polygon_index}_{part_index}",
                        source="overture",
                        polygon=part,
                        tags=dict(tags),
                        explicit_height_m=explicit_height,
                        explicit_levels=explicit_levels,
                        explicit_roof_style=explicit_roof_style,
                    )
                )
    features.sort(key=lambda feature: feature.source_id)
    return features


def _local_xz(lon: float, lat: float, origin_lat: float, origin_lon: float) -> tuple[float, float]:
    local = lat_lon_to_local(float(lat), float(lon), origin_lat, origin_lon)
    return (local.x, local.z)


def fetch_overture_buildings(
    fetcher: DataFetcher, bounds: Bounds, origin_lat: float, origin_lon: float
) -> tuple[list[BuildingFeature], str]:
    """Fetches Overture building rows through the fetcher, with graceful OSM-only fallback."""
    fetch_method = getattr(fetcher, "fetch_overture_buildings", None)
    if fetch_method is None:
        return [], "skipped:overture-fetcher-unavailable"
    try:
        rows, release = fetch_method(bounds)
    except FetchError as error:
        reason = str(error) or "unreachable"
        return [], f"skipped:overture-{reason}"
    except Exception as error:  # noqa: BLE001 - optional path must never crash the bake
        return [], f"skipped:overture-unreachable:{type(error).__name__}"
    features = parse_overture_rows(rows, origin_lat, origin_lon)
    if not features:
        return [], f"empty:overture({release})"
    return features, f"overture({release})"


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
        if area_m2 >= LARGE_NON_RESIDENTIAL_AREA_SQM:
            return ARCHETYPE_COMMERCIAL_LARGE
        return ARCHETYPE_RESIDENTIAL_HOUSE

    if near_primary_road and area_m2 >= COMMERCIAL_STRIP_MIN_AREA_M2 * 3.0:
        return ARCHETYPE_COMMERCIAL_STRIP
    if building in RESIDENTIAL_BUILDING_TAGS and not (
        building == "yes" and area_m2 >= LARGE_NON_RESIDENTIAL_AREA_SQM
    ):
        return ARCHETYPE_RESIDENTIAL_HOUSE
    if area_m2 >= LARGE_NON_RESIDENTIAL_AREA_SQM:
        return ARCHETYPE_COMMERCIAL_LARGE
    return ARCHETYPE_RESIDENTIAL_HOUSE


def is_mall_building(tags: dict[str, Any], area_m2: float) -> bool:
    """True for explicit malls, named Southmall/mall landmarks, or huge retail slabs."""
    building = _tag_str(tags, "building") or ""
    shop = _tag_str(tags, "shop") or ""
    name = _tag_str(tags, "name") or ""
    if shop in {"mall", "department_store"} or building == "mall":
        return True
    if any(token in name for token in MALL_NAME_TOKENS):
        return True
    return area_m2 >= MALL_MIN_AREA_SQM


def estimate_height(
    archetype: str, area_m2: float, feature: BuildingFeature
) -> float:
    if archetype == ARCHETYPE_COMMERCIAL_LARGE and is_mall_building(feature.tags, area_m2):
        base = max(MALL_DEFAULT_HEIGHT_METERS, feature.explicit_height_m or 0.0)
        jitter = HEIGHT_VARIATION_MIN + (HEIGHT_VARIATION_MAX - HEIGHT_VARIATION_MIN) * _hash_unit(
            feature.source_id, "mall-height"
        )
        stepped = round(base * jitter / HEIGHT_ROUNDING_METERS) * HEIGHT_ROUNDING_METERS
        return float(max(MALL_MIN_HEIGHT_METERS, min(MALL_MAX_HEIGHT_METERS, stepped)))
    if feature.explicit_height_m is not None:
        return round(feature.explicit_height_m, COORDINATE_DECIMALS)
    base = fallback_height_meters(archetype, area_m2)
    jitter = HEIGHT_VARIATION_MIN + (HEIGHT_VARIATION_MAX - HEIGHT_VARIATION_MIN) * _hash_unit(
        feature.source_id, "height"
    )
    stepped = base * jitter
    if archetype == ARCHETYPE_COMMERCIAL_LARGE:
        stepped = min(max(stepped, WAREHOUSE_MIN_HEIGHT_METERS), WAREHOUSE_MAX_HEIGHT_METERS)
    stepped = round(stepped / HEIGHT_ROUNDING_METERS) * HEIGHT_ROUNDING_METERS
    minimum = max(HEIGHT_ROUNDING_METERS, base * HEIGHT_VARIATION_MIN)
    height = float(max(minimum, stepped))
    if archetype == ARCHETYPE_COMMERCIAL_LARGE:
        height = min(max(height, WAREHOUSE_MIN_HEIGHT_METERS), WAREHOUSE_MAX_HEIGHT_METERS)
    return height


def select_pad_polygons(features: list[BuildingFeature], roads: list[Any]) -> list[Polygon]:
    """Returns large commercial_large footprints that need flat terrain pads."""
    road_union = unary_union(roads) if roads else None
    road_prepared = prep(road_union) if road_union is not None else None
    pads: list[Polygon] = []
    for feature in features:
        polygon = feature.polygon
        if polygon.is_empty or not isinstance(polygon, Polygon):
            continue
        area = float(polygon.area)
        if area < TERRAIN_PAD_MIN_AREA_SQM:
            continue
        near_primary = (
            _nearest_road_distance(polygon, road_union, road_prepared)
            <= NEAR_PRIMARY_ROAD_METERS
        )
        archetype = classify_archetype(
            feature.tags,
            area,
            near_primary,
            feature.explicit_height_m,
            feature.explicit_levels,
        )
        if archetype == ARCHETYPE_COMMERCIAL_LARGE:
            pads.append(polygon)
    if not pads:
        return []
    # Overlapping pads (mall + towers/wings) must share one level elevation.
    merged = unary_union(pads)
    if isinstance(merged, Polygon):
        return [merged]
    return [geom for geom in getattr(merged, "geoms", []) if isinstance(geom, Polygon)]


def choose_roof_variant(
    archetype: str, roof_style: str, feature: BuildingFeature, area_m2: float
) -> str:
    """Additive V2 roof silhouette hint; existing roofStyle values stay unchanged."""
    unit = _hash_unit(feature.source_id, "roof-variant")
    if archetype == ARCHETYPE_RESIDENTIAL_HOUSE:
        if roof_style == "hipped" or unit < 0.16:
            return "hipped"
        if unit < 0.34:
            return "flat_deck"
        if unit < 0.40 and area_m2 >= 140.0:
            return "multi_wing"
        return "gabled"
    if archetype == ARCHETYPE_COMMERCIAL_STRIP:
        if unit < 0.45:
            return "flat_deck"
        if unit < 0.67:
            return "shed"
        if unit < 0.84:
            return "gabled"
        return "multi_wing"
    if archetype == ARCHETYPE_COMMERCIAL_LARGE:
        if is_mall_building(feature.tags, area_m2):
            return "multi_wing"
        if unit < 0.70:
            return "warehouse_bay"
        if unit < 0.90:
            return "flat_deck"
        return "multi_wing"
    return "flat_deck" if unit < 0.70 else "multi_wing"


def choose_roof_condition(archetype: str, feature: BuildingFeature) -> str:
    """Deterministic weathering state: fresh, weathered or rusted GI sheet roofs."""
    rust_threshold, weathered_threshold = ROOF_CONDITION_THRESHOLDS.get(
        archetype, (0.08, 0.32)
    )
    unit = _hash_unit(feature.source_id, "roof-condition")
    if unit < rust_threshold:
        return "rusted"
    if unit < weathered_threshold:
        return "weathered"
    return "fresh"


def _wall_tone_name(feature: BuildingFeature) -> str:
    index = _hash_int(feature.source_id, "wall-tone") % len(PHILIPPINE_HOUSE_WALL_TONES)
    return str(PHILIPPINE_HOUSE_WALL_TONES[index][0])


def _v2_flags(
    archetype: str,
    roof_variant: str,
    area_m2: float,
    feature: BuildingFeature,
) -> dict[str, bool]:
    id_key = feature.source_id
    tank_unit = _hash_unit(id_key, "water-tank")
    if archetype == ARCHETYPE_MIDRISE_CONDO and roof_variant == "flat_deck":
        has_tank = tank_unit < WATER_TANK_MIDRISE_PROBABILITY
    elif roof_variant == "flat_deck":
        has_tank = tank_unit < WATER_TANK_FLAT_PROBABILITY
    else:
        has_tank = tank_unit < WATER_TANK_OTHER_PROBABILITY
    solar_unit = _hash_unit(id_key, "solar-heater")
    if archetype == ARCHETYPE_RESIDENTIAL_HOUSE:
        has_solar = (
            area_m2 >= SOLAR_HEATER_RESIDENTIAL_MIN_AREA_M2
            and solar_unit < SOLAR_HEATER_RESIDENTIAL_PROBABILITY
        )
    elif archetype == ARCHETYPE_MIDRISE_CONDO:
        has_solar = solar_unit < SOLAR_HEATER_CONDO_PROBABILITY
    else:
        has_solar = False
    has_fence = (
        archetype == ARCHETYPE_RESIDENTIAL_HOUSE
        and _hash_unit(id_key, "perimeter-fence") < PERIMETER_FENCE_RESIDENTIAL_PROBABILITY
    )
    return {
        "hasRooftopWaterTank": bool(has_tank),
        "hasSolarHeater": bool(has_solar),
        "hasPerimeterFence": bool(has_fence),
    }


def choose_roof_style(
    archetype: str, feature: BuildingFeature, near_primary_road: bool
) -> str:
    if archetype == ARCHETYPE_RESIDENTIAL_HOUSE:
        if feature.explicit_roof_style in ("gabled", "hipped"):
            return str(feature.explicit_roof_style)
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
    fuel_geometries: list[Any] | None = None,
    court_geometries: list[Any] | None = None,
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
        roof_variant = choose_roof_variant(archetype, roof_style, feature, area)
        roof_condition = choose_roof_condition(archetype, feature)
        wall_tone = _wall_tone_name(feature)
        v2_flags = _v2_flags(archetype, roof_variant, area, feature)
        is_fuel_canopy = _tag_str(feature.tags, "amenity") == "fuel"
        if not is_fuel_canopy and fuel_geometries:
            is_fuel_canopy = any(
                geometry is not None and not geometry.is_empty and polygon.intersects(geometry)
                for geometry in fuel_geometries
            )
        is_covered_court = _tag_str(feature.tags, "leisure") == "pitch"
        if not is_covered_court and court_geometries:
            is_covered_court = any(
                geometry is not None and not geometry.is_empty and polygon.intersects(geometry)
                for geometry in court_geometries
            )
        if archetype == ARCHETYPE_MIDRISE_CONDO:
            wall_index = _hash_int(feature.source_id, "wall") % len(CONDO_WALL_PALETTE_RGB)
            wall_rgb = CONDO_WALL_PALETTE_RGB[wall_index]
        else:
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
            "roofVariant": roof_variant,
            "roofCondition": roof_condition,
            "wallTone": wall_tone,
            "hasRooftopWaterTank": v2_flags["hasRooftopWaterTank"],
            "hasSolarHeater": v2_flags["hasSolarHeater"],
            "hasPerimeterFence": v2_flags["hasPerimeterFence"],
            "isFuelCanopy": bool(is_fuel_canopy),
            "isCoveredCourt": bool(is_covered_court),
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
        status = f"{overture_status}+osm-overpass"
    else:
        merged = osm_buildings
        status = f"osm-overpass({overture_status})"
    counts = {
        "osmParsed": len(osm_buildings),
        "overtureParsed": len(overture_buildings),
        "merged": len(merged),
    }
    return merged, roads, status, counts
