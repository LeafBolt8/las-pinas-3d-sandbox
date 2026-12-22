"""OSM water polygon extraction, waterway buffering and per-chunk clipping."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Iterable

from shapely.geometry import GeometryCollection, LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.validation import make_valid

from .constants import (
    COORDINATE_DECIMALS,
    CREEK_CARVE_BANK_BLEND_METERS,
    CREEK_CARVE_DEPTH_METERS,
    MIN_WATER_POLYGON_AREA_M2,
    SCHEMA_VERSION,
    WATERWAY_BUFFER_WIDTHS,
    WATER_BANK_CLEARANCE_METERS,
    WATER_BANK_PROBE_MARGIN_METERS,
    WATER_CARVED_MIN_RELIEF_METERS,
    WATER_LEVEL_BELOW_BANK_METERS,
    WATER_SURFACE_ABOVE_BED_METERS,
    WATER_VISIBLE_CLEARANCE_METERS,
)
from .elevation import ElevationField
from .geo import ChunkCell, lat_lon_to_local


@dataclass
class WaterFeature:
    source_id: str
    kind: str
    geometry: Polygon | LineString
    linear: bool


def _tag_value(tags: dict[str, Any], key: str) -> str | None:
    value = tags.get(key)
    if value is None:
        return None
    if isinstance(value, bool):
        return "yes" if value else "no"
    return str(value).strip().lower() or None


def classify_water(tags: dict[str, Any], is_linear: bool) -> str:
    natural = _tag_value(tags, "natural")
    water = _tag_value(tags, "water")
    landuse = _tag_value(tags, "landuse")
    waterway = _tag_value(tags, "waterway")

    if is_linear:
        if waterway == "river":
            return "river"
        return "creek"
    if natural == "coastline" or natural == "bay" or natural == "strait":
        return "coastal"
    if water == "river" or waterway == "river":
        return "river"
    if landuse in {"reservoir", "basin"} or water in {"pond", "lake", "reservoir", "basin"}:
        return "pond"
    if natural == "water":
        return "pond"
    return "pond"


def _ring_from_local_coords(coords: Iterable[tuple[float, float]]) -> list[tuple[float, float]]:
    ring = list(coords)
    if len(ring) >= 2 and ring[0] == ring[-1]:
        ring = ring[:-1]
    return ring


def _polygon_from_rings(
    outer: list[tuple[float, float]], holes: list[list[tuple[float, float]]]
) -> list[Polygon]:
    if len(outer) < 3:
        return []
    try:
        polygon = Polygon(outer, holes)
        if not polygon.is_valid:
            polygon = make_valid(polygon)
    except Exception:  # noqa: BLE001 - malformed untrusted geometry
        return []
    if polygon.is_empty:
        return []
    parts: list[Polygon] = []
    if isinstance(polygon, Polygon):
        parts.append(polygon)
    elif isinstance(polygon, MultiPolygon):
        parts.extend(polygon.geoms)
    else:
        for geom in getattr(polygon, "geoms", []):
            if isinstance(geom, Polygon):
                parts.append(geom)
    return [part for part in parts if isinstance(part, Polygon) and not part.is_empty and part.area >= MIN_WATER_POLYGON_AREA_M2]


def parse_overpass_water(
    payload: dict[str, Any], origin_lat: float, origin_lon: float
) -> list[WaterFeature]:
    """Parses Overpass ways and multipolygon relations into local-meter water features."""
    features: list[WaterFeature] = []
    for element in payload.get("elements", []):
        if not isinstance(element, dict):
            continue
        element_type = element.get("type")
        element_id = element.get("id")
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        if element_id is None:
            continue
        source_id = f"{element_type}/{element_id}"

        if element_type == "way":
            geometry = element.get("geometry")
            if not isinstance(geometry, list) or len(geometry) < 2:
                continue
            local_coords = [
                (lat_lon_to_local(float(p["lat"]), float(p["lon"]), origin_lat, origin_lon))
                for p in geometry
                if isinstance(p, dict) and "lat" in p and "lon" in p
            ]
            coords = [(pt.x, pt.z) for pt in local_coords]
            waterway = _tag_value(tags, "waterway")
            is_waterway = waterway in WATERWAY_BUFFER_WIDTHS
            has_polygon_tag = any(
                key in tags for key in ("natural", "water", "landuse", "building")
            )
            if is_waterway and not (has_polygon_tag and len(coords) >= 4 and coords[0] == coords[-1]):
                if len(coords) < 2:
                    continue
                kind = classify_water(tags, is_linear=True)
                width = WATERWAY_BUFFER_WIDTHS.get(waterway or "stream", WATERWAY_BUFFER_WIDTHS["stream"])
                line = LineString(coords)
                buffered = line.buffer(width / 2.0, cap_style="round", join_style="round")
                if buffered.is_empty:
                    continue
                features.append(WaterFeature(source_id, kind, buffered, True))
                continue
            if len(coords) >= 4:
                parts = _polygon_from_rings(_ring_from_local_coords(coords), [])
                kind = classify_water(tags, is_linear=False)
                for index, part in enumerate(parts):
                    features.append(
                        WaterFeature(f"{source_id}#{index}", kind, part, False)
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
                geometry = member.get("geometry")
                if not isinstance(geometry, list) or len(geometry) < 3:
                    continue
                coords = [
                    (
                        pt.x,
                        pt.z,
                    )
                    for pt in (
                        lat_lon_to_local(float(p["lat"]), float(p["lon"]), origin_lat, origin_lon)
                        for p in geometry
                        if isinstance(p, dict) and "lat" in p and "lon" in p
                    )
                ]
                ring = _ring_from_local_coords(coords)
                if len(ring) < 3:
                    continue
                if member.get("role") == "inner":
                    inners.append(ring)
                else:
                    outers.append(ring)
            kind = classify_water(tags, is_linear=False)
            for index, outer in enumerate(outers):
                parts = _polygon_from_rings(outer, inners)
                for part_index, part in enumerate(parts):
                    features.append(
                        WaterFeature(f"{source_id}#{index}_{part_index}", kind, part, False)
                    )
    return features


def _round_ring(ring: Iterable[tuple[float, float]]) -> list[list[float]]:
    rounded: list[list[float]] = []
    for x, z in ring:
        rx = round(float(x), COORDINATE_DECIMALS)
        rz = round(float(z), COORDINATE_DECIMALS)
        rounded.append([0.0 if rx == 0.0 else rx, 0.0 if rz == 0.0 else rz])
    if len(rounded) >= 2 and rounded[0] == rounded[-1]:
        rounded = rounded[:-1]
    return rounded


def _sample_payload_height(
    payload: dict[str, object], cell: ChunkCell, x: float, z: float
) -> float:
    """Bilinear sample of a chunk elevation payload (heights are relative to base)."""
    grid = int(payload["gridSize"])
    heights = payload["heightsMeters"]
    assert isinstance(heights, list)
    span_x = max(cell.max_x - cell.min_x, 1e-6)
    span_z = max(cell.max_z - cell.min_z, 1e-6)
    u = min(max((x - cell.min_x) / span_x * (grid - 1), 0.0), float(grid - 1))
    v = min(max((z - cell.min_z) / span_z * (grid - 1), 0.0), float(grid - 1))
    c0 = min(int(math.floor(u)), grid - 2)
    r0 = min(int(math.floor(v)), grid - 2)
    du = u - c0
    dv = v - r0
    top = float(heights[r0 * grid + c0]) * (1.0 - du) + float(heights[r0 * grid + c0 + 1]) * du
    bottom = float(heights[(r0 + 1) * grid + c0]) * (1.0 - du) + float(
        heights[(r0 + 1) * grid + c0 + 1]
    ) * du
    return float(top * (1.0 - dv) + bottom * dv)


def _rendered_min_bed(
    geometry: Polygon,
    payload: dict[str, object],
    cell: ChunkCell,
) -> float:
    """Lowest rendered terrain-mesh height sampled inside a clipped water polygon."""
    samples = [
        _sample_payload_height(payload, cell, float(x), float(z))
        for x, z in geometry.exterior.coords
    ]
    point = geometry.representative_point()
    samples.append(_sample_payload_height(payload, cell, point.x, point.y))
    min_x, min_z, max_x, max_z = geometry.bounds
    for i in range(1, 8):
        for j in range(1, 8):
            gx = min_x + (max_x - min_x) * i / 8.0
            gz = min_z + (max_z - min_z) * j / 8.0
            if geometry.contains(Point(gx, gz)):
                samples.append(_sample_payload_height(payload, cell, gx, gz))
    return min(samples)


def _water_level(
    feature: WaterFeature,
    field: ElevationField,
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    water_union: Any = None,
    rendered_min_bed: float | None = None,
) -> float:
    geometry = feature.geometry
    samples: list[float] = []
    if isinstance(geometry, Polygon):
        x_coords, z_coords = geometry.exterior.xy
        samples.extend(
            field.sample_local(float(x), float(z), origin_lat, origin_lon) - base_elevation
            for x, z in zip(x_coords, z_coords)
        )
        point = geometry.representative_point()
        samples.append(field.sample_local(point.x, point.y, origin_lat, origin_lon) - base_elevation)
    else:
        x_coords, z_coords = geometry.xy
        samples.extend(
            field.sample_local(float(x), float(z), origin_lat, origin_lon) - base_elevation
            for x, z in zip(x_coords, z_coords)
        )
    if not samples:
        return round(-WATER_LEVEL_BELOW_BANK_METERS, COORDINATE_DECIMALS)
    bed_min = min(samples)
    ordered = sorted(samples)
    bed_median = ordered[len(ordered) // 2]

    # Probe the surrounding bank just beyond the carve blend apron; ignore probe
    # points that still fall inside a neighbouring carved channel segment.
    bank_samples: list[float] = []
    if isinstance(geometry, Polygon):
        probe = geometry.buffer(
            CREEK_CARVE_BANK_BLEND_METERS + WATER_BANK_PROBE_MARGIN_METERS
        )
        prepared_water = None
        if water_union is not None and not water_union.is_empty:
            prepared_water = prep(water_union)
        if not probe.is_empty:
            probe_parts = (
                [probe]
                if isinstance(probe, Polygon)
                else [geom for geom in getattr(probe, "geoms", []) if isinstance(geom, Polygon)]
            )
            for probe_polygon in probe_parts:
                ring_x, ring_z = probe_polygon.exterior.xy
                for x, z in zip(ring_x, ring_z):
                    probe_point = Point(x, z)
                    # Keep only true outer-bank probes: outside every water segment and
                    # beyond the carve feather apron so the bed never masquerades as bank.
                    if prepared_water is not None:
                        if prepared_water.covers(probe_point):
                            continue
                        if (
                            water_union.distance(probe_point)
                            < CREEK_CARVE_BANK_BLEND_METERS
                        ):
                            continue
                    bank_samples.append(
                        field.sample_local(float(x), float(z), origin_lat, origin_lon)
                        - base_elevation
                    )
    bank_pool = bank_samples
    if not bank_pool:
        # Dense water clusters can cover the entire outer probe; approximate the bank
        # from the carved bed plus the channel depth so the channel stays visible.
        bank_pool = [bed_median + CREEK_CARVE_DEPTH_METERS]
    bank_pool_sorted = sorted(bank_pool)
    bank_elevation = bank_pool_sorted[len(bank_pool_sorted) // 2]
    carved_relief = bank_elevation - bed_median
    if carved_relief > WATER_CARVED_MIN_RELIEF_METERS:
        candidate = bed_median + WATER_SURFACE_ABOVE_BED_METERS
        visible_bed_floor = bed_min
        if rendered_min_bed is not None:
            visible_bed_floor = max(visible_bed_floor, rendered_min_bed)
        lower = visible_bed_floor + WATER_VISIBLE_CLEARANCE_METERS
        upper = bank_elevation - WATER_BANK_CLEARANCE_METERS
        if upper >= lower:
            level = min(max(candidate, lower), upper)
        else:
            level = lower
        return round(level, COORDINATE_DECIMALS)

    bank_min = min(samples)
    return round(bank_min - WATER_LEVEL_BELOW_BANK_METERS, COORDINATE_DECIMALS)


def clip_water_to_chunks(
    features: list[WaterFeature],
    cells: list[ChunkCell],
    field: ElevationField,
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    terrain_payloads: dict[str, dict[str, object]] | None = None,
) -> dict[str, list[dict[str, object]]]:
    """Clips water features to each chunk and returns water.json polygon payloads."""
    result: dict[str, list[dict[str, object]]] = {cell.chunk_id: [] for cell in cells}
    usable_geometries = [
        feature.geometry
        for feature in features
        if feature.geometry is not None and not feature.geometry.is_empty
    ]
    water_union = unary_union(usable_geometries) if usable_geometries else None
    for cell in cells:
        cell_box = box(cell.min_x, cell.min_z, cell.max_x, cell.max_z)
        entries: list[tuple[str, str, Polygon, float]] = []
        for feature in features:
            if not feature.geometry.intersects(cell_box):
                continue
            clipped = feature.geometry.intersection(cell_box)
            if clipped.is_empty:
                continue
            parts: list[Polygon] = []
            if isinstance(clipped, Polygon):
                parts.append(clipped)
            elif isinstance(clipped, MultiPolygon):
                parts.extend(clipped.geoms)
            elif isinstance(clipped, GeometryCollection):
                parts.extend(g for g in clipped.geoms if isinstance(g, Polygon))
            merged = unary_union(parts) if len(parts) > 1 else (parts[0] if parts else None)
            if merged is None or merged.is_empty:
                continue
            merged_parts: list[Polygon] = []
            if isinstance(merged, Polygon):
                merged_parts.append(merged)
            elif isinstance(merged, MultiPolygon):
                merged_parts.extend(merged.geoms)
            for part in merged_parts:
                if part.is_empty or part.area < MIN_WATER_POLYGON_AREA_M2:
                    continue
                rendered_min: float | None = None
                if terrain_payloads is not None and cell.chunk_id in terrain_payloads:
                    rendered_min = _rendered_min_bed(
                        part, terrain_payloads[cell.chunk_id], cell
                    )
                level = _water_level(
                    WaterFeature(feature.source_id, feature.kind, part, feature.linear),
                    field,
                    base_elevation,
                    origin_lat,
                    origin_lon,
                    water_union=water_union,
                    rendered_min_bed=rendered_min,
                )
                entries.append((feature.source_id, feature.kind, part, level))
        entries.sort(key=lambda item: (item[0], item[1]))
        polygons: list[dict[str, object]] = []
        for index, (_source_id, kind, part, level) in enumerate(entries, start=1):
            rings = [_round_ring(part.exterior.coords)]
            for interior in part.interiors:
                rings.append(_round_ring(interior.coords))
            polygons.append(
                {
                    "id": f"w_{index:04d}",
                    "kind": kind,
                    "rings": rings,
                    "waterLevelMeters": level,
                }
            )
        result[cell.chunk_id] = polygons
    return result



def water_chunk_payload(chunk_id: str, polygons: list[dict[str, object]]) -> dict[str, object]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "chunkId": chunk_id,
        "polygons": polygons,
    }
