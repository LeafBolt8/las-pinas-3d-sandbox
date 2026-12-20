"""Excess-Green canopy detection, optional canopy raster hook and tree extraction."""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from typing import Any, Iterable

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import Point, Polygon
from shapely.prepared import prep

from .constants import (
    BROADLEAF_HEIGHT_FACTOR,
    BROADLEAF_HEIGHT_JITTER_METERS,
    BROADLEAF_HEIGHT_MAX_METERS,
    BROADLEAF_HEIGHT_MIN_METERS,
    BUILDING_EXCLUSION_BUFFER_METERS,
    CANOPY_BLOCK_FRACTION_MIN,
    CANOPY_BLOCK_PX,
    CANOPY_DOWNSAMPLE_TARGET_PX,
    CANOPY_LUMA_MAX,
    CANOPY_LUMA_MIN,
    CANOPY_RASTER_METERS_PER_LEVEL,
    CANOPY_RASTER_MIN_HEIGHT_METERS,
    CANOPY_RASTER_RADIUS_MAX_METERS,
    CANOPY_RASTER_RADIUS_MIN_METERS,
    COORDINATE_DECIMALS,
    EXG_MIN,
    GREEN_RATIO_MIN,
    MANGROVE_HEIGHT_BASE_METERS,
    MANGROVE_HEIGHT_JITTER_METERS,
    MANGROVE_RADIUS_SCALE,
    MANGROVE_WATER_DISTANCE_METERS,
    MAX_TREES_PER_CHUNK,
    OVERPASS_TIMEOUT_SECONDS,
    PALM_HASH_MODULUS,
    PALM_HEIGHT_BASE_METERS,
    PALM_HEIGHT_JITTER_METERS,
    PALM_RADIUS_MAX_METERS,
    PALM_RADIUS_MIN_METERS,
    PALM_RADIUS_SCALE,
    ROAD_EXCLUSION_BUFFER_METERS,
    SCHEMA_VERSION,
    TREE_RADIUS_AREA_FACTOR,
    TREE_RADIUS_MAX_METERS,
    TREE_RADIUS_MIN_METERS,
    WATER_EXCLUSION_BUFFER_METERS,
)
from .elevation import ElevationField
from .fetchers import DataFetcher, FetchError, fetch_overpass_json
from .geo import Bounds, ChunkCell


@dataclass
class CanopyBlob:
    x: float
    z: float
    area_m2: float
    height_meters: float | None = None


def _hash_unit(key: str, salt: str = "") -> float:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") / float(2**32)


def _hash_int(key: str, salt: str = "") -> int:
    digest = hashlib.sha256(f"{salt}:{key}".encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big")


def excess_green_mask(image_array: np.ndarray) -> np.ndarray:
    """Boolean mask of pixels whose Excess-Green index, green ratio and luma look like canopy."""
    rgb = image_array.astype(np.int32)
    red = rgb[..., 0]
    green = rgb[..., 1]
    blue = rgb[..., 2]
    exg = 2 * green - red - blue
    ratio = green.astype(np.float64) / (red + green + blue + 1).astype(np.float64)
    luma = 0.299 * red + 0.587 * green + 0.114 * blue
    return (
        (exg >= EXG_MIN)
        & (ratio >= GREEN_RATIO_MIN)
        & (luma >= CANOPY_LUMA_MIN)
        & (luma <= CANOPY_LUMA_MAX)
    )


def _rasterize_exclusions(
    polygons: Iterable[Any],
    cell: ChunkCell,
    chunk_size_meters: float,
    size_px: int,
    buffer_meters: float,
) -> np.ndarray:
    mask_image = Image.new("L", (size_px, size_px), 0)
    draw = ImageDraw.Draw(mask_image)
    scale = (size_px - 1) / chunk_size_meters
    for polygon in polygons:
        if polygon is None or polygon.is_empty:
            continue
        buffered = polygon.buffer(buffer_meters) if buffer_meters > 0 else polygon
        if buffered.is_empty:
            continue
        geoms = [buffered]
        if hasattr(buffered, "geoms"):
            geoms = list(buffered.geoms)
        for geom in geoms:
            geom_type = geom.geom_type
            if geom_type == "Polygon":
                _draw_polygon(draw, geom, cell, scale)
            elif geom_type == "LineString":
                coords = [
                    ((x - cell.min_x) * scale, (z - cell.min_z) * scale)
                    for x, z in geom.coords
                ]
                width_px = max(1, int(round(buffer_meters * 2.0 * scale)))
                if len(coords) >= 2:
                    draw.line(coords, fill=255, width=width_px)
            elif geom_type == "MultiLineString":
                for line in geom.geoms:
                    coords = [
                        ((x - cell.min_x) * scale, (z - cell.min_z) * scale)
                        for x, z in line.coords
                    ]
                    width_px = max(1, int(round(buffer_meters * 2.0 * scale)))
                    if len(coords) >= 2:
                        draw.line(coords, fill=255, width=width_px)
    return np.asarray(mask_image, dtype=np.uint8) > 0


def _draw_polygon(
    draw: ImageDraw.ImageDraw, polygon: Polygon, cell: ChunkCell, scale: float
) -> None:
    exterior = [
        ((x - cell.min_x) * scale, (z - cell.min_z) * scale)
        for x, z in polygon.exterior.coords
    ]
    if len(exterior) >= 3:
        draw.polygon(exterior, fill=255)
    for interior in polygon.interiors:
        hole = [
            ((x - cell.min_x) * scale, (z - cell.min_z) * scale)
            for x, z in interior.coords
        ]
        if len(hole) >= 3:
            draw.polygon(hole, fill=0)


def detect_canopy_blobs(
    green_mask: np.ndarray,
    chunk_size_meters: float,
    cell: ChunkCell,
    block_px: int = CANOPY_BLOCK_PX,
) -> list[CanopyBlob]:
    """Clusters green pixels into blocks, groups adjacent blocks and returns crown blobs."""
    height_px, width_px = green_mask.shape[:2]
    blocks_y = height_px // block_px
    blocks_x = width_px // block_px
    if blocks_y == 0 or blocks_x == 0:
        return []
    cropped = green_mask[: blocks_y * block_px, : blocks_x * block_px]
    blocks = cropped.reshape(blocks_y, block_px, blocks_x, block_px).mean(axis=(1, 3))
    active = blocks >= CANOPY_BLOCK_FRACTION_MIN
    block_meters = chunk_size_meters / blocks_x
    block_area = block_meters * block_meters

    visited = np.zeros_like(active, dtype=bool)
    blobs: list[CanopyBlob] = []
    for by in range(blocks_y):
        for bx in range(blocks_x):
            if not active[by, bx] or visited[by, bx]:
                continue
            stack = [(by, bx)]
            visited[by, bx] = True
            pixels: list[tuple[int, int]] = []
            while stack:
                cy, cx = stack.pop()
                pixels.append((cy, cx))
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < blocks_y and 0 <= nx < blocks_x:
                        if active[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            stack.append((ny, nx))
            count = len(pixels)
            pixel_offsets = float(block_px) / 2.0
            center_col_px = (
                sum(cx for _, cx in pixels) / count + 0.5
            ) * block_px + pixel_offsets - 0.5
            center_row_px = (
                sum(cy for cy, _ in pixels) / count + 0.5
            ) * block_px + pixel_offsets - 0.5
            x = cell.min_x + center_col_px / max(width_px - 1, 1) * chunk_size_meters
            z = cell.min_z + center_row_px / max(height_px - 1, 1) * chunk_size_meters
            blobs.append(
                CanopyBlob(
                    x=float(x),
                    z=float(z),
                    area_m2=count * block_area,
                )
            )
    return blobs


def detect_canopy_from_raster(
    canopy_meters: np.ndarray,
    cell: ChunkCell,
    chunk_size_meters: float,
) -> list[CanopyBlob]:
    """Meta/WRI canopy height raster hook: finds local maxima above the canopy threshold."""
    height_px, width_px = canopy_meters.shape[:2]
    if canopy_meters.size == 0:
        return []
    target = min(height_px, width_px, CANOPY_DOWNSAMPLE_TARGET_PX)
    factor = max(1, min(height_px, width_px) // target)
    trimmed = canopy_meters[
        : height_px // factor * factor, : width_px // factor * factor
    ]
    downsampled = trimmed.reshape(
        height_px // factor, factor, width_px // factor, factor
    ).max(axis=(1, 3))
    rows, cols = downsampled.shape
    blobs: list[CanopyBlob] = []
    for r in range(1, rows - 1):
        for c in range(1, cols - 1):
            value = float(downsampled[r, c])
            if value < CANOPY_RASTER_MIN_HEIGHT_METERS:
                continue
            neighborhood = downsampled[r - 1 : r + 2, c - 1 : c + 2]
            if value < float(neighborhood.max()):
                continue
            # Collapse flat plateaus: keep only the first cell of an equal-value plateau.
            plateau_winner = True
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    if dr == 0 and dc == 0:
                        continue
                    if float(downsampled[r + dr, c + dc]) == value and (
                        dr < 0 or (dr == 0 and dc < 0)
                    ):
                        plateau_winner = False
                        break
                if not plateau_winner:
                    break
            if not plateau_winner:
                continue
            x = cell.min_x + (c + 0.5) / cols * chunk_size_meters
            z = cell.min_z + (r + 0.5) / rows * chunk_size_meters
            radius = min(
                max(
                    CANOPY_RASTER_RADIUS_MIN_METERS,
                    value * CANOPY_RASTER_METERS_PER_LEVEL,
                ),
                CANOPY_RASTER_RADIUS_MAX_METERS,
            )
            blobs.append(
                CanopyBlob(
                    x=float(x),
                    z=float(z),
                    area_m2=math.pi * radius * radius,
                    height_meters=value,
                )
            )
    return blobs


def _sample_tree_rgb(
    image_array: np.ndarray,
    cell: ChunkCell,
    x: float,
    z: float,
    chunk_size_meters: float,
) -> tuple[int, int, int]:
    height_px, width_px = image_array.shape[:2]
    col = int((x - cell.min_x) / chunk_size_meters * (width_px - 1))
    row = int((z - cell.min_z) / chunk_size_meters * (height_px - 1))
    col = min(max(col, 0), width_px - 1)
    row = min(max(row, 0), height_px - 1)
    radius = 2
    patch = image_array[
        max(0, row - radius) : min(height_px, row + radius + 1),
        max(0, col - radius) : min(width_px, col + radius + 1),
    ].reshape(-1, 3)
    if patch.size == 0:
        return (64, 112, 56)
    median = np.median(patch.astype(np.float64), axis=0)
    return (
        min(max(int(round(float(median[0]))), 0), 255),
        min(max(int(round(float(median[1]))), 0), 255),
        min(max(int(round(float(median[2]))), 0), 255),
    )


def extract_trees_for_chunk(
    chunk_id: str,
    image_array: np.ndarray,
    cell: ChunkCell,
    chunk_size_meters: float,
    building_polygons: list[Any],
    water_polygons: list[Any],
    road_lines: list[Any],
    field: ElevationField,
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    canopy_raster: np.ndarray | None = None,
) -> list[dict[str, object]]:
    """Detects tree crowns, excludes roofs/water/roads and returns vegetation payload entries."""
    height_px, width_px = image_array.shape[:2]
    size_px = width_px
    green = excess_green_mask(image_array)

    building_mask = _rasterize_exclusions(
        building_polygons,
        cell,
        chunk_size_meters,
        size_px,
        BUILDING_EXCLUSION_BUFFER_METERS,
    )
    water_mask = _rasterize_exclusions(
        water_polygons,
        cell,
        chunk_size_meters,
        size_px,
        WATER_EXCLUSION_BUFFER_METERS,
    )
    road_mask = _rasterize_lines(
        road_lines,
        cell,
        chunk_size_meters,
        size_px,
        ROAD_EXCLUSION_BUFFER_METERS,
    )
    allowed = green & ~building_mask & ~water_mask & ~road_mask
    blobs = detect_canopy_blobs(allowed, chunk_size_meters, cell)
    if canopy_raster is not None:
        blobs.extend(detect_canopy_from_raster(canopy_raster, cell, chunk_size_meters))

    # Drop blobs whose center lands on an excluded surface.
    building_union = unary_union_safe(building_polygons)
    building_prepared = prep(building_union) if building_union is not None else None
    water_union = unary_union_safe(water_polygons)
    water_prepared = prep(water_union) if water_union is not None else None

    filtered: list[CanopyBlob] = []
    for blob in blobs:
        point = Point(blob.x, blob.z)
        if building_prepared is not None and building_prepared.contains(point):
            continue
        if water_prepared is not None and water_prepared.contains(point):
            continue
        filtered.append(blob)

    filtered.sort(key=lambda blob: (-blob.area_m2, blob.z, blob.x))
    filtered = filtered[:MAX_TREES_PER_CHUNK]

    trees: list[dict[str, object]] = []
    for blob in filtered:
        key = f"{chunk_id}:{round(blob.x, 2)}:{round(blob.z, 2)}"
        kind = "tropical_broadleaf"
        near_water = False
        if water_union is not None and not water_union.is_empty:
            near_water = float(water_union.distance(Point(blob.x, blob.z))) <= MANGROVE_WATER_DISTANCE_METERS
        if near_water:
            kind = "mangrove_cluster"
        elif _hash_int(key, "palm") % PALM_HASH_MODULUS == 0:
            kind = "palm"

        base_radius = math.sqrt(max(blob.area_m2, 1.0) / math.pi) * TREE_RADIUS_AREA_FACTOR
        base_radius = min(max(base_radius, TREE_RADIUS_MIN_METERS), TREE_RADIUS_MAX_METERS)
        jitter = _hash_unit(key, "size")

        if kind == "palm":
            radius = min(
                max(base_radius * PALM_RADIUS_SCALE, PALM_RADIUS_MIN_METERS),
                PALM_RADIUS_MAX_METERS,
            )
            height = PALM_HEIGHT_BASE_METERS + PALM_HEIGHT_JITTER_METERS * jitter
            if blob.height_meters is not None:
                height = max(blob.height_meters, PALM_HEIGHT_BASE_METERS)
        elif kind == "mangrove_cluster":
            radius = max(1.8, base_radius * MANGROVE_RADIUS_SCALE)
            height = MANGROVE_HEIGHT_BASE_METERS + MANGROVE_HEIGHT_JITTER_METERS * jitter
        else:
            radius = base_radius
            height = min(
                max(
                    radius * BROADLEAF_HEIGHT_FACTOR + BROADLEAF_HEIGHT_JITTER_METERS * jitter,
                    BROADLEAF_HEIGHT_MIN_METERS,
                ),
                BROADLEAF_HEIGHT_MAX_METERS,
            )
            if blob.height_meters is not None:
                height = min(
                    max(blob.height_meters, BROADLEAF_HEIGHT_MIN_METERS),
                    BROADLEAF_HEIGHT_MAX_METERS,
                )

        elevation = round(
            field.sample_local(blob.x, blob.z, origin_lat, origin_lon) - base_elevation,
            COORDINATE_DECIMALS,
        )
        rgb = _sample_tree_rgb(image_array, cell, blob.x, blob.z, chunk_size_meters)
        # Brighten very dark canopy pixels toward a tropical green.
        if sum(rgb) < 120:
            rgb = (min(255, rgb[0] + 24), min(255, rgb[1] + 36), min(255, rgb[2] + 18))
        trees.append(
            {
                "id": "",
                "kind": kind,
                "x": round(blob.x, COORDINATE_DECIMALS),
                "z": round(blob.z, COORDINATE_DECIMALS),
                "elevationMeters": 0.0 if elevation == 0.0 else elevation,
                "heightMeters": round(height, COORDINATE_DECIMALS),
                "canopyRadiusMeters": round(radius, COORDINATE_DECIMALS),
                "rotationDeg": float(_hash_int(key, "rotation") % 360),
                "rgb": [rgb[0], rgb[1], rgb[2]],
            }
        )
    trees.sort(key=lambda tree: (float(tree["z"]), float(tree["x"])))
    for index, tree in enumerate(trees, start=1):
        tree["id"] = f"t_{index:04d}"
    return trees


def _rasterize_lines(
    lines: Iterable[Any],
    cell: ChunkCell,
    chunk_size_meters: float,
    size_px: int,
    buffer_meters: float,
) -> np.ndarray:
    mask_image = Image.new("L", (size_px, size_px), 0)
    draw = ImageDraw.Draw(mask_image)
    scale = (size_px - 1) / chunk_size_meters
    width_px = max(1, int(round(buffer_meters * 2.0 * scale)))
    for line in lines:
        if line is None or line.is_empty:
            continue
        coords = [
            ((x - cell.min_x) * scale, (z - cell.min_z) * scale)
            for x, z in line.coords
        ]
        if len(coords) >= 2:
            draw.line(coords, fill=255, width=width_px)
    return np.asarray(mask_image, dtype=np.uint8) > 0


def unary_union_safe(polygons: list[Any]) -> Any:
    from shapely.ops import unary_union

    usable = [p for p in polygons if p is not None and not p.is_empty]
    if not usable:
        return None
    try:
        return unary_union(usable)
    except Exception:  # noqa: BLE001 - untrusted geometry
        return None


def overpass_water_query(bounds: Bounds) -> str:
    bbox = f"{bounds.min_lat},{bounds.min_lon},{bounds.max_lat},{bounds.max_lon}"
    return (
        f"[out:json][timeout:{OVERPASS_TIMEOUT_SECONDS}];"
        "("
        f'way["natural"="water"]({bbox});'
        f'relation["natural"="water"]({bbox});'
        f'way["water"]({bbox});'
        f'relation["water"]({bbox});'
        f'way["landuse"~"^(reservoir|basin)$"]({bbox});'
        f'relation["landuse"~"^(reservoir|basin)$"]({bbox});'
        f'way["waterway"~"^(river|stream|canal|drain)$"]({bbox});'
        ");"
        "out body geom;"
    )


def load_water_payload(
    fetcher: DataFetcher, bounds: Bounds
) -> dict[str, Any]:
    payload = fetch_overpass_json(fetcher, overpass_water_query(bounds))
    if not isinstance(payload.get("elements"), list):
        raise FetchError("Overpass water query returned no elements array")
    return payload


def vegetation_chunk_payload(
    chunk_id: str, trees: list[dict[str, object]]
) -> dict[str, object]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "chunkId": chunk_id,
        "trees": trees,
    }
