"""Textured canopy detection, natural grove sampling and per-chunk tree extraction."""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from typing import Any, Iterable

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import Polygon

from .constants import (
    AVENUE_TREE_HEIGHT_MIN_METERS,
    AVENUE_TREE_HEIGHT_SPAN_METERS,
    AVENUE_TREE_MAX_PER_CHUNK,
    AVENUE_TREE_RADIUS_MIN_METERS,
    AVENUE_TREE_RADIUS_SPAN_METERS,
    AVENUE_TREE_RGB_BASE,
    AVENUE_TREE_RGB_VARIATION,
    AVENUE_TREE_ROAD_CLASSES,
    AVENUE_TREE_SETBACK_MAX_METERS,
    AVENUE_TREE_SETBACK_MIN_METERS,
    AVENUE_TREE_SPACING_METERS,
    BUILDING_EXCLUSION_BUFFER_METERS,
    CANOPY_BLOCK_FRACTION_MIN,
    CANOPY_BLOCK_PX,
    CANOPY_CANDIDATE_STRIDE_METERS,
    CANOPY_DARK_DENSE_MAX_LUMINANCE,
    CANOPY_DARK_EXG_MIN,
    CANOPY_DARK_GREEN_RATIO_MIN,
    CANOPY_DENSITY_BLUR_METERS,
    CANOPY_DOWNSAMPLE_TARGET_PX,
    CANOPY_EDGE_DENSITY_MIN,
    CANOPY_EDGE_MAX_SPACING_METERS,
    CANOPY_EDGE_MIN_SPACING_METERS,
    CANOPY_FLAT_GRASS_MAX_STD,
    CANOPY_FLAT_GRASS_MIN_LUMINANCE,
    CANOPY_GROVE_DENSITY_MIN,
    CANOPY_GROVE_MAX_SPACING_METERS,
    CANOPY_GROVE_MIN_SPACING_METERS,
    CANOPY_LUMA_MAX,
    CANOPY_LUMA_MIN,
    CANOPY_MAX_LUMINANCE,
    CANOPY_MIN_DENSITY,
    CANOPY_MIN_LUMINANCE,
    CANOPY_RASTER_METERS_PER_LEVEL,
    CANOPY_RASTER_MIN_HEIGHT_METERS,
    CANOPY_RASTER_RADIUS_MAX_METERS,
    CANOPY_RASTER_RADIUS_MIN_METERS,
    CANOPY_SOLO_MIN_SPACING_METERS,
    CANOPY_TEXTURE_MIN_STD,
    CANOPY_TEXTURE_RADIUS_PX,
    COORDINATE_DECIMALS,
    EDGE_HEIGHT_MIN,
    EDGE_HEIGHT_SPAN,
    EDGE_RADIUS_MIN,
    EDGE_RADIUS_SPAN,
    EXG_MIN,
    FLAME_TREE_GROVE_PROBABILITY,
    FLAME_TREE_HEIGHT_MULTIPLIER,
    FLAME_TREE_RADIUS_MULTIPLIER,
    GREEN_RATIO_MIN,
    GROVE_MATURE_HEIGHT_MIN,
    GROVE_MATURE_HEIGHT_SPAN,
    GROVE_MATURE_RADIUS_MIN,
    GROVE_MATURE_RADIUS_SPAN,
    GROVE_MATURE_TIER_MAX,
    GROVE_MID_HEIGHT_MIN,
    GROVE_MID_HEIGHT_SPAN,
    GROVE_MID_RADIUS_MIN,
    GROVE_MID_RADIUS_SPAN,
    GROVE_MID_TIER_MAX,
    GROVE_UNDERSTORY_HEIGHT_MIN,
    GROVE_UNDERSTORY_HEIGHT_SPAN,
    GROVE_UNDERSTORY_RADIUS_MIN,
    GROVE_UNDERSTORY_RADIUS_SPAN,
    MANGROVE_HEIGHT_BASE_METERS,
    MANGROVE_HEIGHT_JITTER_METERS,
    MANGROVE_RADIUS_MAX_METERS,
    MANGROVE_RADIUS_MIN_METERS,
    MAX_TREES_PER_CHUNK,
    OVERPASS_TIMEOUT_SECONDS,
    PALM_EDGE_PROBABILITY,
    PALM_GROVE_PROBABILITY,
    PALM_HEIGHT_BASE_METERS,
    PALM_HEIGHT_JITTER_METERS,
    PALM_RADIUS_MAX_METERS,
    PALM_RADIUS_MIN_METERS,
    PALM_ROAD_BUFFER_METERS,
    PALM_ROAD_EDGE_PROBABILITY,
    PALM_SOLO_PROBABILITY,
    RAIN_TREE_RADIUS_MULTIPLIER,
    RIPARIAN_MIN_SPACING_METERS,
    RIPARIAN_WATER_DISTANCE_METERS,
    ROAD_EXCLUSION_BUFFER_METERS,
    SCHEMA_VERSION,
    SOLO_HEIGHT_MIN,
    SOLO_HEIGHT_SPAN,
    SOLO_RADIUS_MIN,
    SOLO_RADIUS_SPAN,
    TREE_SPECIES_RAIN_BOULEVARD_PROBABILITY,
    TREE_SPECIES_RAIN_GROVE_PROBABILITY,
    TREE_SPECIES_ROYAL_PALM_PROBABILITY,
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


def _box_mean(values: np.ndarray, radius: int) -> np.ndarray:
    """Fast edge-padded box filter using an integral image."""
    if radius <= 0:
        return values.astype(np.float64, copy=True)
    padded = np.pad(values.astype(np.float64), ((radius, radius), (radius, radius)), mode="edge")
    integral = np.zeros((padded.shape[0] + 1, padded.shape[1] + 1), dtype=np.float64)
    integral[1:, 1:] = np.cumsum(np.cumsum(padded, axis=0), axis=1)
    window = 2 * radius + 1
    span = 2 * radius + 1
    total = (
        integral[span:, span:]
        - integral[:-span, span:]
        - integral[span:, :-span]
        + integral[:-span, :-span]
    )
    return total / float(window * window)


def _box_std(values: np.ndarray, radius: int) -> np.ndarray:
    mean = _box_mean(values, radius)
    mean_square = _box_mean(values * values, radius)
    return np.sqrt(np.maximum(mean_square - mean * mean, 0.0))


def compute_canopy_mask(image_array: np.ndarray) -> np.ndarray:
    """Detects textured tropical tree canopy while rejecting smooth bright flat grass."""
    rgb = image_array.astype(np.float32)
    red = rgb[..., 0]
    green = rgb[..., 1]
    blue = rgb[..., 2]
    total = red + green + blue + 1.0
    green_ratio = green / total
    exg = 2.0 * green - red - blue
    luminance = 0.299 * red + 0.587 * green + 0.114 * blue
    green_chroma = (green > red) & (green >= blue - 4.0)
    local_std = _box_std(luminance.astype(np.float64), CANOPY_TEXTURE_RADIUS_PX)
    textured = (
        (local_std >= CANOPY_TEXTURE_MIN_STD)
        & (luminance >= CANOPY_MIN_LUMINANCE)
        & (luminance <= CANOPY_MAX_LUMINANCE)
    )
    dark_dense = (
        (luminance <= CANOPY_DARK_DENSE_MAX_LUMINANCE)
        & (luminance >= CANOPY_MIN_LUMINANCE)
        & (green_ratio >= CANOPY_DARK_GREEN_RATIO_MIN)
        & (exg >= CANOPY_DARK_EXG_MIN)
    )
    flat_grass = (luminance > CANOPY_FLAT_GRASS_MIN_LUMINANCE) & (
        local_std < CANOPY_FLAT_GRASS_MAX_STD
    )
    return green_chroma & (textured | dark_dense) & ~flat_grass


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


def _tree_size(
    kind: str,
    density: float,
    near_road: bool,
    key: str,
) -> tuple[float, float]:
    """Returns (height_meters, canopy_radius_meters) for a placed tree."""
    h_height = _hash_unit(key, "height")
    h_radius = _hash_unit(key, "radius")
    tier = _hash_unit(key, "tier")
    if kind == "palm":
        height = PALM_HEIGHT_BASE_METERS + PALM_HEIGHT_JITTER_METERS * h_height
        radius = PALM_RADIUS_MIN_METERS + (
            PALM_RADIUS_MAX_METERS - PALM_RADIUS_MIN_METERS
        ) * h_radius
        return height, radius
    if kind == "mangrove_cluster":
        height = MANGROVE_HEIGHT_BASE_METERS + MANGROVE_HEIGHT_JITTER_METERS * h_height
        radius = MANGROVE_RADIUS_MIN_METERS + (
            MANGROVE_RADIUS_MAX_METERS - MANGROVE_RADIUS_MIN_METERS
        ) * h_radius
        return height, radius
    if density >= CANOPY_GROVE_DENSITY_MIN and not near_road:
        if tier < GROVE_MATURE_TIER_MAX:
            return (
                GROVE_MATURE_HEIGHT_MIN + GROVE_MATURE_HEIGHT_SPAN * h_height,
                GROVE_MATURE_RADIUS_MIN + GROVE_MATURE_RADIUS_SPAN * h_radius,
            )
        if tier < GROVE_MID_TIER_MAX:
            return (
                GROVE_MID_HEIGHT_MIN + GROVE_MID_HEIGHT_SPAN * h_height,
                GROVE_MID_RADIUS_MIN + GROVE_MID_RADIUS_SPAN * h_radius,
            )
        return (
            GROVE_UNDERSTORY_HEIGHT_MIN + GROVE_UNDERSTORY_HEIGHT_SPAN * h_height,
            GROVE_UNDERSTORY_RADIUS_MIN + GROVE_UNDERSTORY_RADIUS_SPAN * h_radius,
        )
    if density >= CANOPY_EDGE_DENSITY_MIN:
        return (
            EDGE_HEIGHT_MIN + EDGE_HEIGHT_SPAN * h_height,
            EDGE_RADIUS_MIN + EDGE_RADIUS_SPAN * h_radius,
        )
    return (
        SOLO_HEIGHT_MIN + SOLO_HEIGHT_SPAN * h_height,
        SOLO_RADIUS_MIN + SOLO_RADIUS_SPAN * h_radius,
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
    """Detects textured canopy, samples natural groves with Poisson spacing and returns trees."""
    height_px, width_px = image_array.shape[:2]
    size_px = width_px
    mpp = chunk_size_meters / max(width_px - 1, 1)
    canopy = compute_canopy_mask(image_array)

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
    riparian_mask = _rasterize_exclusions(
        water_polygons,
        cell,
        chunk_size_meters,
        size_px,
        RIPARIAN_WATER_DISTANCE_METERS,
    )
    road_band_mask = _rasterize_lines(
        road_lines,
        cell,
        chunk_size_meters,
        size_px,
        PALM_ROAD_BUFFER_METERS,
    )
    allowed = canopy & ~building_mask & ~water_mask & ~road_mask
    if canopy_raster is not None:
        raster_blobs = detect_canopy_from_raster(canopy_raster, cell, chunk_size_meters)
        for blob in raster_blobs:
            col = int(round((blob.x - cell.min_x) / chunk_size_meters * (size_px - 1)))
            row = int(round((blob.z - cell.min_z) / chunk_size_meters * (size_px - 1)))
            if 0 <= row < height_px and 0 <= col < width_px:
                if not building_mask[row, col] and not water_mask[row, col] and not road_mask[row, col]:
                    allowed[row, col] = True

    density_radius_px = max(1, int(round(CANOPY_DENSITY_BLUR_METERS / mpp)))
    density = _box_mean(allowed.astype(np.float64), density_radius_px)
    luminance = (
        0.299 * image_array[..., 0].astype(np.float64)
        + 0.587 * image_array[..., 1].astype(np.float64)
        + 0.114 * image_array[..., 2].astype(np.float64)
    )

    stride_px = max(1, int(round(CANOPY_CANDIDATE_STRIDE_METERS / mpp)))
    row_indices = np.arange(stride_px // 2, height_px, stride_px)
    col_indices = np.arange(stride_px // 2, width_px, stride_px)
    sub_allowed = allowed[np.ix_(row_indices, col_indices)]
    sub_density = density[np.ix_(row_indices, col_indices)]
    valid = sub_allowed & (sub_density >= CANOPY_MIN_DENSITY)
    candidate_rows, candidate_cols = np.nonzero(valid)

    candidates: list[tuple[float, float, float, int, int, float]] = []
    for r_index, c_index in zip(candidate_rows.tolist(), candidate_cols.tolist()):
        row0 = int(row_indices[r_index])
        col0 = int(col_indices[c_index])
        key = f"{chunk_id}:{row0}:{col0}"
        jitter_col = (_hash_unit(key, "jx") - 0.5) * stride_px * 0.95
        jitter_row = (_hash_unit(key, "jz") - 0.5) * stride_px * 0.95
        col_px = min(max(col0 + jitter_col, 0.0), float(width_px - 1))
        row_px = min(max(row0 + jitter_row, 0.0), float(height_px - 1))
        nearest_col = int(round(col_px))
        nearest_row = int(round(row_px))
        if (
            building_mask[nearest_row, nearest_col]
            or water_mask[nearest_row, nearest_col]
            or road_mask[nearest_row, nearest_col]
        ):
            continue
        density_value = float(sub_density[r_index, c_index])
        score = (
            density_value * 2.4
            + (float(luminance[row0, col0]) / 255.0) * 0.25
            + _hash_unit(key, "score") * 0.35
        )
        x = cell.min_x + col_px / max(width_px - 1, 1) * chunk_size_meters
        z = cell.min_z + row_px / max(height_px - 1, 1) * chunk_size_meters
        candidates.append((score, x, z, nearest_row, nearest_col, density_value))
    candidates.sort(key=lambda candidate: -candidate[0])

    cell_size = CANOPY_GROVE_MIN_SPACING_METERS
    spatial_grid: dict[tuple[int, int], list[tuple[float, float]]] = {}
    placed: list[tuple[float, float, int, int, float]] = []
    for _score, x, z, nearest_row, nearest_col, density_value in candidates:
        key = f"{chunk_id}:{round(x, 2)}:{round(z, 2)}"
        near_water = bool(riparian_mask[nearest_row, nearest_col])
        near_road = bool(road_band_mask[nearest_row, nearest_col])
        spacing_unit = _hash_unit(key, "spacing")
        spacing_bias = spacing_unit * spacing_unit
        if density_value >= CANOPY_GROVE_DENSITY_MIN:
            spacing = CANOPY_GROVE_MAX_SPACING_METERS - (
                CANOPY_GROVE_MAX_SPACING_METERS - CANOPY_GROVE_MIN_SPACING_METERS
            ) * spacing_bias
        elif density_value >= CANOPY_EDGE_DENSITY_MIN:
            spacing = CANOPY_EDGE_MAX_SPACING_METERS - (
                CANOPY_EDGE_MAX_SPACING_METERS - CANOPY_EDGE_MIN_SPACING_METERS
            ) * spacing_bias
        else:
            spacing = CANOPY_SOLO_MIN_SPACING_METERS
        if near_water:
            spacing = min(spacing, RIPARIAN_MIN_SPACING_METERS)

        grid_x = int((x - cell.min_x) // cell_size)
        grid_z = int((z - cell.min_z) // cell_size)
        too_close = False
        for dx in (-2, -1, 0, 1, 2):
            for dz in (-2, -1, 0, 1, 2):
                for other_x, other_z in spatial_grid.get((grid_x + dx, grid_z + dz), ()):
                    if (other_x - x) ** 2 + (other_z - z) ** 2 < spacing * spacing:
                        too_close = True
                        break
                if too_close:
                    break
            if too_close:
                break
        if too_close:
            continue
        placed.append((x, z, nearest_row, nearest_col, density_value))
        spatial_grid.setdefault((grid_x, grid_z), []).append((x, z))
        if len(placed) >= MAX_TREES_PER_CHUNK:
            break

    trees: list[dict[str, object]] = []
    for x, z, row_px, col_px, density_value in placed:
        key = f"{chunk_id}:{round(x, 2)}:{round(z, 2)}"
        near_water = bool(riparian_mask[row_px, col_px])
        near_road = bool(road_band_mask[row_px, col_px])
        if near_water:
            kind = "mangrove_cluster"
        else:
            if near_road:
                palm_probability = PALM_ROAD_EDGE_PROBABILITY
            elif density_value >= CANOPY_GROVE_DENSITY_MIN:
                palm_probability = PALM_GROVE_PROBABILITY
            elif density_value >= CANOPY_EDGE_DENSITY_MIN:
                palm_probability = PALM_EDGE_PROBABILITY
            else:
                palm_probability = PALM_SOLO_PROBABILITY
            kind = "palm" if _hash_unit(key, "palm") < palm_probability else "tropical_broadleaf"
        height, radius = _tree_size(kind, density_value, near_road, key)
        mature_grove = (
            density_value >= CANOPY_GROVE_DENSITY_MIN and not near_road and not near_water
        )
        if kind == "mangrove_cluster":
            species = "mangrove"
        elif kind == "palm":
            species = (
                "royal_palm"
                if _hash_unit(key, "royal-palm") < TREE_SPECIES_ROYAL_PALM_PROBABILITY
                else "coconut_palm"
            )
        elif mature_grove and _hash_unit(key, "flame") < FLAME_TREE_GROVE_PROBABILITY:
            species = "flame_tree"
            height *= FLAME_TREE_HEIGHT_MULTIPLIER
            radius *= FLAME_TREE_RADIUS_MULTIPLIER
        elif near_road or mature_grove:
            rain_probability = (
                TREE_SPECIES_RAIN_BOULEVARD_PROBABILITY
                if near_road
                else TREE_SPECIES_RAIN_GROVE_PROBABILITY
            )
            if _hash_unit(key, "rain-tree") < rain_probability:
                species = "rain_tree"
                radius *= RAIN_TREE_RADIUS_MULTIPLIER
            else:
                species = "mango_narra"
        else:
            species = "mango_narra"
        elevation = round(
            field.sample_local(x, z, origin_lat, origin_lon) - base_elevation,
            COORDINATE_DECIMALS,
        )
        rgb = _sample_tree_rgb(image_array, cell, x, z, chunk_size_meters)
        if sum(rgb) < 120:
            rgb = (min(255, rgb[0] + 24), min(255, rgb[1] + 36), min(255, rgb[2] + 18))
        trees.append(
            {
                "id": "",
                "kind": kind,
                "species": species,
                "x": round(x, COORDINATE_DECIMALS),
                "z": round(z, COORDINATE_DECIMALS),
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


def _avenue_samples(road: dict[str, object], spacing: float, phase: float) -> list[tuple[float, float, float, float]]:
    from shapely.geometry import LineString

    points = [(float(p[0]), float(p[1])) for p in road.get("points", []) if isinstance(p, (list, tuple))]
    if len(points) < 2 or spacing <= 0.0:
        return []
    line = LineString(points)
    total = float(line.length)
    if total < spacing * 0.5:
        return []
    samples: list[tuple[float, float, float, float]] = []
    distance = phase % spacing
    while distance <= total and len(samples) < AVENUE_TREE_MAX_PER_CHUNK * 2:
        p0 = line.interpolate(max(distance - 0.5, 0.0))
        p1 = line.interpolate(min(distance + 0.5, total))
        tx = float(p1.x - p0.x)
        tz = float(p1.y - p0.y)
        length = math.hypot(tx, tz)
        if length > 1e-9:
            tx /= length
            tz /= length
        centre = line.interpolate(distance)
        samples.append((float(centre.x), float(centre.y), tx, tz))
        distance += spacing
    return samples


def generate_avenue_trees(
    chunk_id: str,
    cell: ChunkCell,
    roads_payload: dict[str, Any],
    building_polygons: list[Any],
    water_polygons: list[Any],
    field: ElevationField,
    base_elevation: float,
    origin_lat: float,
    origin_lon: float,
    image_array: np.ndarray | None = None,
) -> list[dict[str, object]]:
    """Plants spaced rain trees along primary/secondary/tertiary road shoulders."""
    from shapely.geometry import Point
    from shapely.ops import unary_union
    from shapely.prepared import prep

    usable_buildings = [p for p in building_polygons if p is not None and not p.is_empty]
    building_union = unary_union(usable_buildings) if usable_buildings else None
    building_mask = (
        building_union.buffer(BUILDING_EXCLUSION_BUFFER_METERS)
        if building_union is not None and not building_union.is_empty
        else None
    )
    building_prepared = prep(building_mask) if building_mask is not None else None
    usable_water = [p for p in water_polygons if p is not None and not p.is_empty]
    water_union = unary_union(usable_water) if usable_water else None
    water_mask = (
        water_union.buffer(WATER_EXCLUSION_BUFFER_METERS)
        if water_union is not None and not water_union.is_empty
        else None
    )
    water_prepared = prep(water_mask) if water_mask is not None else None

    trees: list[dict[str, object]] = []
    seen: set[tuple[int, int]] = set()
    for road in roads_payload.get("roads", []):
        if str(road.get("class", "")) not in AVENUE_TREE_ROAD_CLASSES:
            continue
        road_id = str(road.get("id", "road"))
        width = float(road.get("widthMeters", 9.0))
        spacing = AVENUE_TREE_SPACING_METERS
        phase = _hash_unit(road_id, "avenue-phase") * spacing
        for index, (x, z, tx, tz) in enumerate(_avenue_samples(road, spacing, phase)):
            if len(trees) >= AVENUE_TREE_MAX_PER_CHUNK:
                break
            side = 1.0 if index % 2 == 0 else -1.0
            nx, nz = -tz * side, tx * side
            setback_unit = _hash_unit(f"{road_id}:{index}", "avenue-setback")
            setback = AVENUE_TREE_SETBACK_MIN_METERS + (
                AVENUE_TREE_SETBACK_MAX_METERS - AVENUE_TREE_SETBACK_MIN_METERS
            ) * setback_unit
            px = x + nx * (width * 0.5 + setback)
            pz = z + nz * (width * 0.5 + setback)
            if not (cell.min_x <= px <= cell.max_x and cell.min_z <= pz <= cell.max_z):
                continue
            key = f"{chunk_id}:{round(px * 2.0)}:{round(pz * 2.0)}"
            grid_key = (round(px * 2.0), round(pz * 2.0))
            if grid_key in seen:
                continue
            point = Point(px, pz)
            if building_prepared is not None and building_prepared.covers(point):
                continue
            if water_prepared is not None and water_prepared.covers(point):
                continue
            seen.add(grid_key)
            height = AVENUE_TREE_HEIGHT_MIN_METERS + AVENUE_TREE_HEIGHT_SPAN_METERS * _hash_unit(
                key, "avenue-height"
            )
            radius = AVENUE_TREE_RADIUS_MIN_METERS + AVENUE_TREE_RADIUS_SPAN_METERS * _hash_unit(
                key, "avenue-radius"
            )
            elevation = round(
                field.sample_local(px, pz, origin_lat, origin_lon) - base_elevation,
                COORDINATE_DECIMALS,
            )
            if image_array is not None:
                rgb = _sample_tree_rgb(image_array, cell, px, pz, 500.0)
            else:
                jitter = int(round((_hash_unit(key, "avenue-rgb") - 0.5) * 2.0 * AVENUE_TREE_RGB_VARIATION))
                rgb = (
                    min(max(AVENUE_TREE_RGB_BASE[0] + jitter, 0), 255),
                    min(max(AVENUE_TREE_RGB_BASE[1] + jitter, 0), 255),
                    min(max(AVENUE_TREE_RGB_BASE[2] + jitter, 0), 255),
                )
            trees.append(
                {
                    "id": "",
                    "kind": "tropical_broadleaf",
                    "species": "rain_tree",
                    "x": round(px, COORDINATE_DECIMALS),
                    "z": round(pz, COORDINATE_DECIMALS),
                    "elevationMeters": 0.0 if elevation == 0.0 else elevation,
                    "heightMeters": round(height, COORDINATE_DECIMALS),
                    "canopyRadiusMeters": round(radius, COORDINATE_DECIMALS),
                    "rotationDeg": float(_hash_int(key, "rotation") % 360),
                    "rgb": [rgb[0], rgb[1], rgb[2]],
                }
            )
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
