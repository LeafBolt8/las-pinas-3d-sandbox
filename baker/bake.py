"""CLI entry point: python -m baker.bake ..."""

from __future__ import annotations

import argparse
import json
import math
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
    MAX_TREES_PER_CHUNK,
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
    fetch_osm_roads_and_pois,
)
from .geo import Bounds, ChunkCell, compute_chunk_grid
from .imagery import (
    build_imagery_mosaic,
    encode_jpeg,
    image_to_array,
    render_chunk_satellite,
)
from .io_atomic import write_bytes_atomic, write_json_atomic
from .props import generate_chunk_props, props_chunk_payload
from .roads import (
    build_road_network,
    derive_parking_apron_polygons,
    parse_poi_features,
    parse_road_features,
    parse_traffic_signal_points,
    roads_chunk_payload,
)
from .vegetation import (
    extract_trees_for_chunk,
    generate_avenue_trees,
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
            "roads": f"chunks/{cell.chunk_id}/roads.json",
            "props": f"chunks/{cell.chunk_id}/props.json",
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
        # Pass 4.2: separate cached OSM roads + fuel/parking/pitch POI payload.
        roads_pois_payload = fetch_osm_roads_and_pois(fetcher, bounds)
        road_features = parse_road_features(roads_pois_payload, origin_lat, origin_lon)
        poi_features = parse_poi_features(roads_pois_payload, origin_lat, origin_lon)
        traffic_signal_points = parse_traffic_signal_points(
            roads_pois_payload, origin_lat, origin_lon
        )
        fuel_geometries = [item["geometry"] for item in poi_features["fuel"]]
        court_geometries = [item["geometry"] for item in poi_features["courts"]]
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
            fuel_geometries=fuel_geometries,
            court_geometries=court_geometries,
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

        # 5. Pass 4.2 road network: clipped roads, lanes, intersections and parking lots.
        parking_inputs = list(poi_features["parking"]) + derive_parking_apron_polygons(
            building_lists
        )
        road_network = build_road_network(
            road_features,
            cells,
            elevation_field,
            base_elevation,
            origin_lat,
            origin_lon,
            chunk_size,
            parking_polygons=parking_inputs,
            traffic_signal_points=traffic_signal_points,
        )

        # 6. Vegetation: textured canopy groves plus avenue rain trees and flame accents.
        trees_lists: dict[str, list[dict[str, object]]] = {}
        props_lists: dict[str, list[dict[str, object]]] = {}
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
            canopy_trees = extract_trees_for_chunk(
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
            avenue_trees = generate_avenue_trees(
                cell.chunk_id,
                cell,
                road_network[cell.chunk_id],
                building_polygons,
                water_polygons,
                elevation_field,
                base_elevation,
                origin_lat,
                origin_lon,
                image_array=chunk_images[cell.chunk_id],
            )
            remaining = max(0, MAX_TREES_PER_CHUNK - len(canopy_trees))
            merged_trees: list[dict[str, object]] = list(canopy_trees) + avenue_trees[:remaining]
            merged_trees.sort(key=lambda tree: (float(tree["z"]), float(tree["x"])))
            for index, tree in enumerate(merged_trees, start=1):
                tree["id"] = f"t_{index:04d}"
            trees_lists[cell.chunk_id] = merged_trees

            props_lists[cell.chunk_id] = generate_chunk_props(
                cell.chunk_id,
                cell,
                road_network[cell.chunk_id],
                building_lists[cell.chunk_id],
                water_polygons,
                elevation_field,
                base_elevation,
                origin_lat,
                origin_lon,
                fuel_features=poi_features["fuel"],
                court_features=poi_features["courts"],
            )

        # 7. Atomic writes: seven files per chunk plus manifest.json.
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
            write_json_atomic(
                chunk_dir / "roads.json",
                roads_chunk_payload(cell.chunk_id, road_network[cell.chunk_id]),
            )
            write_json_atomic(
                chunk_dir / "props.json",
                props_chunk_payload(cell.chunk_id, props_lists[cell.chunk_id]),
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
                "roadsSource": "osm-overpass",
                "propsSource": "deterministic-osm-roads-buildings",
                "offlineFixture": bool(args.offline_fixture),
                "satelliteZoom": int(args.zoom),
            },
        }

        # Structured summary and additive Baker Standard V2 manifest stats.
        archetype_counts: dict[str, int] = {}
        tree_kind_counts: dict[str, int] = {}
        tree_species_counts: dict[str, int] = {}
        roof_variant_counts: dict[str, int] = {}
        roof_condition_counts: dict[str, int] = {}
        props_by_kind: dict[str, int] = {}
        water_count = 0
        roads_total = 0
        intersections_total = 0
        traffic_signals_total = 0
        crosswalks_total = 0
        parking_areas_total = 0
        road_length_meters = 0.0
        for cell in cells:
            for building in building_lists[cell.chunk_id]:
                archetype = str(building["archetype"])
                archetype_counts[archetype] = archetype_counts.get(archetype, 0) + 1
                variant = str(building.get("roofVariant", ""))
                roof_variant_counts[variant] = roof_variant_counts.get(variant, 0) + 1
                condition = str(building.get("roofCondition", ""))
                roof_condition_counts[condition] = roof_condition_counts.get(condition, 0) + 1
            for tree in trees_lists[cell.chunk_id]:
                kind = str(tree["kind"])
                tree_kind_counts[kind] = tree_kind_counts.get(kind, 0) + 1
                species = str(tree.get("species", ""))
                tree_species_counts[species] = tree_species_counts.get(species, 0) + 1
            for prop in props_lists[cell.chunk_id]:
                prop_kind = str(prop["kind"])
                props_by_kind[prop_kind] = props_by_kind.get(prop_kind, 0) + 1
            water_count += len(water_lists[cell.chunk_id])
            network = road_network[cell.chunk_id]
            roads_total += len(network["roads"])
            intersections_total += len(network["intersections"])
            traffic_signals_total += sum(
                1 for item in network["intersections"] if bool(item["hasTrafficSignal"])
            )
            crosswalks_total += len(network["crosswalks"])
            parking_areas_total += len(network["parkingAreas"])
            for road in network["roads"]:
                points = road["points"]
                for start, end in zip(points, points[1:]):
                    road_length_meters += math.hypot(
                        float(end[0]) - float(start[0]), float(end[1]) - float(start[1])
                    )
        manifest["bakerV2"] = {
            "schemaVersion": "2.0.0",
            "roadsTotal": roads_total,
            "roadLengthKm": round(road_length_meters / 1000.0, 2),
            "intersectionsTotal": intersections_total,
            "trafficSignalsTotal": traffic_signals_total,
            "crosswalksTotal": crosswalks_total,
            "parkingAreasTotal": parking_areas_total,
            "propsByKind": props_by_kind,
            "totalMB": 0.0,
        }
        write_json_atomic(out_root / "manifest.json", manifest)
        total_bytes = sum(
            path.stat().st_size for path in out_root.rglob("*") if path.is_file()
        )
        manifest["bakerV2"]["totalMB"] = round(total_bytes / (1024 * 1024), 2)
        write_json_atomic(out_root / "manifest.json", manifest)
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
            "buildingsByRoofVariant": roof_variant_counts,
            "buildingsByRoofCondition": roof_condition_counts,
            "treesTotal": sum(tree_kind_counts.values()),
            "treesByKind": tree_kind_counts,
            "treesBySpecies": tree_species_counts,
            "waterPolygons": water_count,
            "roadsTotal": roads_total,
            "roadLengthKm": round(road_length_meters / 1000.0, 2),
            "intersectionsTotal": intersections_total,
            "trafficSignalsTotal": traffic_signals_total,
            "crosswalksTotal": crosswalks_total,
            "parkingAreasTotal": parking_areas_total,
            "propsByKind": props_by_kind,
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
