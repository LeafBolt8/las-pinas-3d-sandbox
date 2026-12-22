"""CLI entry point: python -m baker.bake ..."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Sequence

from .buildings import (
    build_chunk_buildings,
    buildings_chunk_payload,
    load_buildings,
    select_pad_polygons,
)
from .constants import (
    CHUNK_IMAGE_SIZE_PX,
    DEFAULT_CHUNK_SIZE_METERS,
    EXIT_CLI_ERROR,
    EXIT_DATA_ERROR,
    EXIT_OK,
    LANDMARK_PRESETS,
    MANIFEST_VERSION,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
    REGION_ID_PATTERN,
    SATELLITE_JPEG_QUALITY,
    SATELLITE_ZOOM,
    SCHEMA_VERSION,
    TERRARIUM_ZOOM,
)
from .elevation import (
    build_elevation_chunks,
    build_elevation_field,
    carve_water_channels,
    level_large_building_pads,
    smooth_urban_dem,
)
from .fetchers import (
    DataFetcher,
    FetchError,
    HttpCachedFetcher,
    OfflineFixtureFetcher,
)
from .geo import Bounds, ChunkCell, compute_chunk_grid
from .imagery import (
    build_imagery_mosaic,
    encode_jpeg,
    image_to_array,
    render_chunk_satellite,
)
from .io_atomic import write_bytes_atomic, write_json_atomic
from .vegetation import (
    extract_trees_for_chunk,
    load_water_payload,
    vegetation_chunk_payload,
)
from .water import clip_water_to_chunks, parse_overpass_water, water_chunk_payload

DEFAULT_OUT_ROOT = "public/world"
DEFAULT_CACHE_DIR = ".bake-cache"


class DataValidationError(RuntimeError):
    """Raised when CLI bounds or region ids are invalid."""


def _validate_args(args: argparse.Namespace) -> Bounds:
    if not re.fullmatch(REGION_ID_PATTERN, args.region):
        raise DataValidationError(
            f"Invalid region id '{args.region}': must match {REGION_ID_PATTERN}"
        )
    bounds = Bounds(
        min_lat=args.min_lat,
        min_lon=args.min_lon,
        max_lat=args.max_lat,
        max_lon=args.max_lon,
    )
    if not (-85.0 <= bounds.min_lat < bounds.max_lat <= 85.0):
        raise DataValidationError("Latitude bounds must satisfy -85 <= min_lat < max_lat <= 85")
    if not (-180.0 <= bounds.min_lon < bounds.max_lon <= 180.0):
        raise DataValidationError("Longitude bounds must satisfy -180 <= min_lon < max_lon <= 180")
    if args.zoom <= 0 or args.zoom > 22:
        raise DataValidationError("Zoom must be between 1 and 22")
    return bounds


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m baker.bake",
        description="Bake free open geospatial data into static Las Piñas 3D Sandbox chunk files.",
    )
    parser.add_argument("--region", required=True, help="Region id (lowercase letters, digits, dash)")
    parser.add_argument("--min-lat", required=True, type=float)
    parser.add_argument("--min-lon", required=True, type=float)
    parser.add_argument("--max-lat", required=True, type=float)
    parser.add_argument("--max-lon", required=True, type=float)
    parser.add_argument("--out", required=True, help="Output directory, e.g. public/world/pilot")
    parser.add_argument("--zoom", type=int, default=SATELLITE_ZOOM, help="Satellite XYZ zoom level")
    parser.add_argument("--cache-dir", default=DEFAULT_CACHE_DIR, help="Download cache directory")
    parser.add_argument(
        "--offline-fixture",
        default=None,
        help="Read satellite, Terrarium and Overpass data only from this fixture folder",
    )
    parser.add_argument("--force", action="store_true", help="Ignore the download cache and rebake")
    return parser


def _make_fetcher(args: argparse.Namespace) -> DataFetcher:
    if args.offline_fixture:
        return OfflineFixtureFetcher(Path(args.offline_fixture))
    return HttpCachedFetcher(Path(args.cache_dir), force=bool(args.force))


def _chunk_entry(
    cell: ChunkCell, origin_lat: float, origin_lon: float, chunk_size_meters: float
) -> dict[str, Any]:
    return {
        "id": cell.chunk_id,
        "gx": cell.gx,
        "gz": cell.gz,
        "minX": int(cell.min_x) if float(cell.min_x).is_integer() else cell.min_x,
        "maxX": int(cell.max_x) if float(cell.max_x).is_integer() else cell.max_x,
        "minZ": int(cell.min_z) if float(cell.min_z).is_integer() else cell.min_z,
        "maxZ": int(cell.max_z) if float(cell.max_z).is_integer() else cell.max_z,
        "files": {
            "satellite": f"chunks/{cell.chunk_id}/satellite.jpg",
            "elevation": f"chunks/{cell.chunk_id}/elevation.json",
            "buildings": f"chunks/{cell.chunk_id}/buildings.json",
            "vegetation": f"chunks/{cell.chunk_id}/vegetation.json",
            "water": f"chunks/{cell.chunk_id}/water.json",
        },
    }


def run_bake(args: argparse.Namespace) -> int:
    bounds = _validate_args(args)
    region_id: str = args.region
    out_root = Path(args.out)
    origin_lat = PILOT_ORIGIN_LAT
    origin_lon = PILOT_ORIGIN_LON
    chunk_size = DEFAULT_CHUNK_SIZE_METERS

    try:
        fetcher = _make_fetcher(args)
    except FetchError as error:
        print(f"bake error: {error}", file=sys.stderr)
        return EXIT_DATA_ERROR

    try:
        cols, rows, cells = compute_chunk_grid(bounds, origin_lat, origin_lon, chunk_size)

        # 1. Satellite imagery: one stitched Esri mosaic, exact crop per chunk.
        imagery_mosaic = build_imagery_mosaic(fetcher, bounds, args.zoom)
        chunk_images: dict[str, list[list[list[int]]]] = {}
        satellite_bytes: dict[str, bytes] = {}
        for cell in cells:
            image = render_chunk_satellite(
                imagery_mosaic,
                cell,
                origin_lat,
                origin_lon,
                CHUNK_IMAGE_SIZE_PX,
            )
            if image.size != (CHUNK_IMAGE_SIZE_PX, CHUNK_IMAGE_SIZE_PX):
                raise FetchError(f"Rendered satellite for {cell.chunk_id} has wrong size")
            satellite_bytes[cell.chunk_id] = encode_jpeg(image, SATELLITE_JPEG_QUALITY)
            chunk_images[cell.chunk_id] = image_to_array(image)

        # 2. Elevation: smooth urban bare-earth DEM, then level large building pads.
        elevation_field = smooth_urban_dem(
            build_elevation_field(fetcher, bounds, TERRARIUM_ZOOM), origin_lat
        )

        # 3. Buildings: OSM Overpass (+ optional Overture merge) with archetypes and roof RGB.
        building_features, roads, building_source_status, building_counts = load_buildings(
            fetcher, bounds, origin_lat, origin_lon
        )
        if not building_features:
            raise FetchError("No valid building footprints were parsed from the data source")
        pad_polygons = select_pad_polygons(building_features, roads)
        if pad_polygons:
            elevation_field = level_large_building_pads(
                elevation_field, pad_polygons, origin_lat, origin_lon
            )

        # 4. Water polygons: carved into the continuous DEM before chunk slicing so creek
        #    banks stay seam-identical and water surfaces sit visibly above the bed.
        water_overpass = load_water_payload(fetcher, bounds)
        water_features = parse_overpass_water(water_overpass, origin_lat, origin_lon)
        elevation_field = carve_water_channels(
            elevation_field,
            [feature.geometry for feature in water_features],
            origin_lat,
            origin_lon,
            pad_polygons=pad_polygons,
        )
        base_elevation, elevation_payloads = build_elevation_chunks(
            elevation_field, cells, origin_lat, origin_lon, chunk_size
        )
        building_lists = build_chunk_buildings(
            building_features,
            cells,
            chunk_images,
            elevation_field,
            roads,
            base_elevation,
            origin_lat,
            origin_lon,
            chunk_size,
        )
        water_lists = clip_water_to_chunks(
            water_features,
            cells,
            elevation_field,
            base_elevation,
            origin_lat,
            origin_lon,
            terrain_payloads=elevation_payloads,
        )

        # 5. Vegetation: textured canopy grove detector with building/water/road exclusions.
        trees_lists: dict[str, list[dict[str, object]]] = {}
        for cell in cells:
            from shapely.geometry import Polygon

            building_polygons = [
                Polygon(
                    [(float(x), float(z)) for x, z in building["footprint"]],
                    [[(float(x), float(z)) for x, z in hole] for hole in building["holes"]],
                )
                for building in building_lists[cell.chunk_id]
            ]
            water_polygons = [
                Polygon(
                    [(float(x), float(z)) for x, z in polygon["rings"][0]],
                    [[(float(x), float(z)) for x, z in ring] for ring in polygon["rings"][1:]],
                )
                for polygon in water_lists[cell.chunk_id]
            ]
            trees_lists[cell.chunk_id] = extract_trees_for_chunk(
                cell.chunk_id,
                chunk_images[cell.chunk_id],
                cell,
                chunk_size,
                building_polygons,
                water_polygons,
                roads,
                elevation_field,
                base_elevation,
                origin_lat,
                origin_lon,
            )

        # 6. Atomic writes: five files per chunk plus manifest.json.
        for cell in cells:
            chunk_dir = out_root / "chunks" / cell.chunk_id
            write_bytes_atomic(chunk_dir / "satellite.jpg", satellite_bytes[cell.chunk_id])
            write_json_atomic(chunk_dir / "elevation.json", elevation_payloads[cell.chunk_id])
            write_json_atomic(
                chunk_dir / "buildings.json",
                buildings_chunk_payload(cell.chunk_id, building_lists[cell.chunk_id]),
            )
            write_json_atomic(
                chunk_dir / "vegetation.json",
                vegetation_chunk_payload(cell.chunk_id, trees_lists[cell.chunk_id]),
            )
            write_json_atomic(
                chunk_dir / "water.json",
                water_chunk_payload(cell.chunk_id, water_lists[cell.chunk_id]),
            )

        name = (
            "Las Piñas Pilot Slice (3 × 3 Chunks)"
            if region_id == "pilot"
            else f"Las Piñas Region {region_id}"
        )
        manifest: dict[str, Any] = {
            "schemaVersion": SCHEMA_VERSION,
            "regionId": region_id,
            "name": name,
            "version": MANIFEST_VERSION,
            "origin": {
                "originLat": origin_lat,
                "originLon": origin_lon,
                "baseElevationMeters": base_elevation,
            },
            "bounds": {
                "minLat": bounds.min_lat,
                "maxLat": bounds.max_lat,
                "minLon": bounds.min_lon,
                "maxLon": bounds.max_lon,
            },
            "chunkSizeMeters": int(chunk_size),
            "gridCols": cols,
            "gridRows": rows,
            "chunks": [
                _chunk_entry(cell, origin_lat, origin_lon, chunk_size) for cell in cells
            ],
            "landmarks": [dict(landmark) for landmark in LANDMARK_PRESETS],
            "generatedFrom": [
                "esri-world-imagery",
                "aws-terrarium",
                "osm-overpass",
                f"buildings-source:{building_source_status}",
                "baker/bake.py",
            ],
            "metadata": {
                "buildingSource": building_source_status,
                "overtureStatus": building_source_status,
                "imagerySource": "esri-world-imagery",
                "elevationSource": "aws-terrarium",
                "vegetationSource": "satellite-canopy-texture",
                "waterSource": "osm-overpass",
                "offlineFixture": bool(args.offline_fixture),
                "satelliteZoom": int(args.zoom),
            },
        }
        write_json_atomic(out_root / "manifest.json", manifest)

        # Structured summary.
        archetype_counts: dict[str, int] = {}
        tree_kind_counts: dict[str, int] = {}
        water_count = 0
        for cell in cells:
            for building in building_lists[cell.chunk_id]:
                archetype = str(building["archetype"])
                archetype_counts[archetype] = archetype_counts.get(archetype, 0) + 1
            for tree in trees_lists[cell.chunk_id]:
                kind = str(tree["kind"])
                tree_kind_counts[kind] = tree_kind_counts.get(kind, 0) + 1
            water_count += len(water_lists[cell.chunk_id])
        total_bytes = sum(
            path.stat().st_size for path in out_root.rglob("*") if path.is_file()
        )
        summary = {
            "regionId": region_id,
            "out": str(out_root),
            "chunks": len(cells),
            "grid": f"{cols}x{rows}",
            "baseElevationMeters": base_elevation,
            "elevationRangeMeters": [
                min(float(p["minElevationMeters"]) for p in elevation_payloads.values()),
                max(float(p["maxElevationMeters"]) for p in elevation_payloads.values()),
            ],
            "buildingsTotal": sum(archetype_counts.values()),
            "buildingsByArchetype": archetype_counts,
            "treesTotal": sum(tree_kind_counts.values()),
            "treesByKind": tree_kind_counts,
            "waterPolygons": water_count,
            "buildingSource": building_source_status,
            "buildingCounts": building_counts,
            "totalMB": round(total_bytes / (1024 * 1024), 2),
        }
        print("BAKE_SUMMARY " + json.dumps(summary, ensure_ascii=False, sort_keys=True))
        return EXIT_OK
    except DataValidationError as error:
        print(f"bake error: {error}", file=sys.stderr)
        return EXIT_CLI_ERROR
    except FetchError as error:
        print(f"bake data error: {error}", file=sys.stderr)
        return EXIT_DATA_ERROR
    except OSError as error:
        print(f"bake runtime error: {error}", file=sys.stderr)
        return EXIT_CLI_ERROR
    except Exception as error:  # noqa: BLE001 - CLI boundary maps unknown errors to exit 2
        print(f"bake runtime error: {type(error).__name__}: {error}", file=sys.stderr)
        return EXIT_CLI_ERROR


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exit_error:
        code = exit_error.code if isinstance(exit_error.code, int) else EXIT_CLI_ERROR
        return code
    try:
        return run_bake(args)
    except DataValidationError as error:
        print(f"bake error: {error}", file=sys.stderr)
        return EXIT_CLI_ERROR


if __name__ == "__main__":
    sys.exit(main())
