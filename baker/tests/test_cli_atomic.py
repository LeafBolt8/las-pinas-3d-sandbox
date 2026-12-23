"""Offline tests for atomic writes, CLI exit codes and a full fixture bake."""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest
from PIL import Image

from baker import io_atomic
from baker.bake import main
from baker.constants import (
    ATOMIC_RENAME_MAX_RETRIES,
    EXIT_CLI_ERROR,
    EXIT_DATA_ERROR,
    EXIT_OK,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
)
from baker.elevation import encode_terrarium_png
from baker.geo import Bounds, compute_chunk_grid, local_to_lat_lon, local_to_chunk_cell
from baker.io_atomic import write_bytes_atomic, write_json_atomic
from baker.constants import DEFAULT_CHUNK_SIZE_METERS

import numpy as np


def test_atomic_write_leaves_zero_temp_files(tmp_path: Path) -> None:
    target = tmp_path / "nested" / "data.json"
    write_json_atomic(target, {"ok": True, "value": 1.5})
    assert json.loads(target.read_text(encoding="utf-8")) == {"ok": True, "value": 1.5}
    binary_target = tmp_path / "nested" / "blob.bin"
    write_bytes_atomic(binary_target, b"\x00\x01\x02")
    assert binary_target.read_bytes() == b"\x00\x01\x02"
    leftovers = [p.name for p in tmp_path.rglob("*") if ".tmp." in p.name]
    assert leftovers == []


def test_atomic_write_retries_and_cleans_up_on_rename_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    attempts = {"count": 0}

    def always_fail(source: object, destination: object) -> None:
        del source, destination
        attempts["count"] += 1
        raise PermissionError("simulated Windows lock")

    monkeypatch.setattr(io_atomic, "_replace_with_retry_impl", None, raising=False)
    monkeypatch.setattr(io_atomic.os, "replace", always_fail)
    monkeypatch.setattr(io_atomic.time, "sleep", lambda _seconds: None)
    target = tmp_path / "locked.json"
    with pytest.raises(PermissionError):
        write_json_atomic(target, {"x": 1})
    assert attempts["count"] == ATOMIC_RENAME_MAX_RETRIES
    assert not target.exists()
    leftovers = [p.name for p in tmp_path.iterdir() if ".tmp." in p.name]
    assert leftovers == []


def test_atomic_write_recovers_after_transient_rename_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_replace = io_atomic.os.replace
    calls = {"count": 0}

    def flaky_replace(source: object, destination: object) -> None:
        calls["count"] += 1
        if calls["count"] < 3:
            raise PermissionError("transient lock")
        real_replace(source, destination)

    monkeypatch.setattr(io_atomic.os, "replace", flaky_replace)
    monkeypatch.setattr(io_atomic.time, "sleep", lambda _seconds: None)
    target = tmp_path / "recovered.json"
    write_json_atomic(target, {"recovered": True})
    assert calls["count"] == 3
    assert json.loads(target.read_text(encoding="utf-8"))["recovered"] is True
    assert [p.name for p in tmp_path.iterdir() if ".tmp." in p.name] == []


def _cli_args(out_dir: Path, fixture: Path | None = None) -> list[str]:
    args = [
        "--region",
        "pilot",
        "--min-lat",
        "14.42606",
        "--min-lon",
        "121.00154",
        "--max-lat",
        "14.43954",
        "--max-lon",
        "121.01546",
        "--out",
        str(out_dir),
        "--offline-fixture",
        str(fixture) if fixture is not None else str(out_dir.parent / "missing-fixture"),
    ]
    return args


def test_invalid_cli_bounds_and_region_exit_2(tmp_path: Path) -> None:
    base = [
        "--region",
        "pilot",
        "--min-lat",
        "14.44",
        "--min-lon",
        "121.00",
        "--max-lat",
        "14.43",
        "--max-lon",
        "121.02",
        "--out",
        str(tmp_path / "out"),
    ]
    assert main(base) == EXIT_CLI_ERROR
    bad_region = list(base)
    bad_region[1] = "Pilot_Bad"
    bad_region[3] = "14.42"
    bad_region[7] = "14.44"
    assert main(bad_region) == EXIT_CLI_ERROR
    # Missing required argument is an argparse error -> exit 2.
    assert main(["--region", "pilot"]) == EXIT_CLI_ERROR


def test_missing_offline_fixture_exits_1(tmp_path: Path) -> None:
    code = main(_cli_args(tmp_path / "out"))
    assert code == EXIT_DATA_ERROR


def _write_fixture(fixture_dir: Path) -> None:
    fixture_dir.mkdir(parents=True, exist_ok=True)

    # Synthetic satellite tile: gray-green ground, concrete roofs, green canopy blobs.
    size = 512
    image = np.full((size, size, 3), (104, 112, 92), dtype=np.uint8)
    for col in range(0, size, 64):
        image[:, col : col + 6] = (120, 112, 104)  # road-like stripes
    for row in range(0, size, 64):
        image[row : row + 6, :] = (120, 112, 104)
    image[60:150, 60:150] = (188, 96, 72)  # terracotta roof

    def canopy_patch(row0: int, row1: int, col0: int, col1: int, seed: int) -> None:
        rr, cc = np.mgrid[row0:row1, col0:col1]
        rng = np.random.default_rng(seed)
        texture = (
            42.0 * np.sin(cc * 1.05)
            + 30.0 * np.cos(rr * 0.95)
            + 14.0 * np.sin((rr + cc) * 0.6)
            + rng.normal(0.0, 3.0, size=rr.shape)
        )
        red = np.clip(36.0 + 0.30 * texture, 12.0, 120.0)
        green = np.clip(72.0 + 0.72 * texture, 22.0, 160.0)
        blue = np.clip(30.0 + 0.25 * texture, 10.0, 90.0)
        image[row0:row1, col0:col1] = np.stack([red, green, blue], axis=-1).astype(np.uint8)

    canopy_patch(300, 420, 300, 420, 7)  # textured tropical tree canopy
    canopy_patch(340, 470, 40, 150, 8)  # textured tropical tree canopy
    Image.fromarray(image, mode="RGB").save(fixture_dir / "satellite.png", format="PNG")

    # Synthetic Terrarium tile with gentle relief.
    yy, xx = np.mgrid[0:256, 0:256]
    heights = 22.0 + (xx / 255.0) * 6.0 + (yy / 255.0) * 4.0
    (fixture_dir / "terrarium.png").write_bytes(encode_terrarium_png(heights))

    def way(element_id: int, points: list[tuple[float, float]], tags: dict[str, str]) -> dict:
        geometry = []
        for x, z in points:
            coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
            geometry.append({"lat": coord.lat, "lon": coord.lon})
        return {"type": "way", "id": element_id, "tags": tags, "geometry": geometry}

    elements = [
        way(1, [(-320, -320), (-300, -320), (-300, -300), (-320, -300)], {"building": "house"}),
        way(2, [(-200, -320), (-150, -320), (-150, -290), (-200, -290)], {"building": "retail"}),
        way(3, [(20, 20), (70, 20), (70, 35), (20, 35)], {"building": "retail"}),
        way(
            4,
            [(300, 300), (320, 300), (320, 330), (300, 330)],
            {"building": "apartments", "building:levels": "7"},
        ),
        way(5, [(-700, 0), (0, 0), (700, 0)], {"highway": "primary", "name": "Alabang-Zapote Road"}),
        way(6, [(-200, -450), (-50, -450), (-50, -400)], {"waterway": "stream", "name": "Talon Creek"}),
        way(
            7,
            [(420, -420), (470, -420), (470, -370), (420, -370), (420, -420)],
            {"natural": "water", "water": "pond"},
        ),
    ]
    (fixture_dir / "overpass.json").write_text(
        json.dumps({"version": 0.6, "elements": elements}), encoding="utf-8"
    )


def _assert_chunk_schema(root: Path, manifest: dict) -> None:
    assert manifest["schemaVersion"] == "1.0.0"
    assert manifest["regionId"] == "pilot"
    assert manifest["gridCols"] == 3 and manifest["gridRows"] == 3
    assert len(manifest["chunks"]) == 9
    assert {chunk["id"] for chunk in manifest["chunks"]} == {
        "c_0_0", "c_1_0", "c_2_0", "c_0_1", "c_1_1", "c_2_1", "c_0_2", "c_1_2", "c_2_2"
    }
    for chunk in manifest["chunks"]:
        chunk_dir = root / "chunks" / chunk["id"]
        for relative in chunk["files"].values():
            path = root / relative
            assert path.is_file(), f"missing {path}"
            assert relative == relative.lower(), f"uppercase path in manifest: {relative}"
            for part in path.relative_to(root).parts:
                assert part == part.lower(), f"uppercase file under public: {part}"
        satellite = Image.open(chunk_dir / "satellite.jpg")
        assert satellite.size == (1024, 1024)
        elevation = json.loads((chunk_dir / "elevation.json").read_text(encoding="utf-8"))
        assert elevation["schemaVersion"] == "1.0.0"
        assert elevation["chunkId"] == chunk["id"]
        assert elevation["gridSize"] == 33
        assert elevation["gridWidth"] == 33 and elevation["gridHeight"] == 33
        assert elevation["chunkSizeMeters"] == 500
        assert len(elevation["heightsMeters"]) == 33 * 33
        assert elevation["minElevationMeters"] == min(elevation["heightsMeters"])
        assert elevation["maxElevationMeters"] == max(elevation["heightsMeters"])
        buildings = json.loads((chunk_dir / "buildings.json").read_text(encoding="utf-8"))
        assert buildings["schemaVersion"] == "1.0.0"
        assert buildings["chunkId"] == chunk["id"]
        for building in buildings["buildings"]:
            assert set(building) == {
                "id",
                "archetype",
                "roofStyle",
                "footprint",
                "holes",
                "heightMeters",
                "baseElevationMeters",
                "roofRgb",
                "wallRgb",
                "wallRgbIndex",
                "roofPitchDeg",
                "source",
                "roofVariant",
                "roofCondition",
                "wallTone",
                "hasRooftopWaterTank",
                "hasSolarHeater",
                "hasPerimeterFence",
                "isFuelCanopy",
                "isCoveredCourt",
            }
            assert building["archetype"] in (
                "residential_house",
                "commercial_strip",
                "commercial_large",
                "midrise_condo",
            )
            assert building["roofStyle"] in ("gabled", "hipped", "flat_parapet", "flat_satellite")
            assert building["source"] in ("overture", "osm")
            assert len(building["roofRgb"]) == 3
            assert len(building["wallRgb"]) == 3
            assert len(building["footprint"]) >= 3
        vegetation = json.loads((chunk_dir / "vegetation.json").read_text(encoding="utf-8"))
        assert vegetation["schemaVersion"] == "1.0.0"
        assert vegetation["chunkId"] == chunk["id"]
        for tree in vegetation["trees"]:
            assert set(tree) == {
                "id",
                "kind",
                "species",
                "x",
                "z",
                "elevationMeters",
                "heightMeters",
                "canopyRadiusMeters",
                "rotationDeg",
                "rgb",
            }
            assert tree["kind"] in ("tropical_broadleaf", "palm", "mangrove_cluster")
        water = json.loads((chunk_dir / "water.json").read_text(encoding="utf-8"))
        assert water["schemaVersion"] == "1.0.0"
        assert water["chunkId"] == chunk["id"]
        for polygon in water["polygons"]:
            assert set(polygon) == {"id", "kind", "rings", "waterLevelMeters"}
            assert polygon["kind"] in ("river", "creek", "pond", "coastal")
            assert len(polygon["rings"]) >= 1
        roads = json.loads((chunk_dir / "roads.json").read_text(encoding="utf-8"))
        assert roads["schemaVersion"] == "1.0.0"
        assert roads["chunkId"] == chunk["id"]
        for key in ("roads", "trafficLanes", "intersections", "crosswalks", "parkingAreas"):
            assert isinstance(roads[key], list)
        props = json.loads((chunk_dir / "props.json").read_text(encoding="utf-8"))
        assert props["schemaVersion"] == "1.0.0"
        assert props["chunkId"] == chunk["id"]
        assert isinstance(props["props"], list)
        for prop in props["props"]:
            assert prop["id"] and prop["kind"]
            assert math.isfinite(float(prop["x"])) and math.isfinite(float(prop["z"]))
            assert math.isfinite(float(prop["groundElevation"]))

    # Shared elevation edges are identical across neighbouring chunks.
    grids = {}
    for chunk in manifest["chunks"]:
        chunk_dir = root / "chunks" / chunk["id"]
        elevation = json.loads((chunk_dir / "elevation.json").read_text(encoding="utf-8"))
        grids[(chunk["gx"], chunk["gz"])] = elevation["heightsMeters"]
    for (gx, gz), heights in grids.items():
        if (gx + 1, gz) in grids:
            east = grids[(gx + 1, gz)]
            for row in range(33):
                assert heights[row * 33 + 32] == east[row * 33]
        if (gx, gz + 1) in grids:
            south = grids[(gx, gz + 1)]
            for col in range(33):
                assert heights[32 * 33 + col] == south[col]


def test_full_offline_fixture_bake_is_schema_valid_and_deterministic(tmp_path: Path) -> None:
    fixture = tmp_path / "fixture"
    _write_fixture(fixture)
    out_first = tmp_path / "out-first"
    out_second = tmp_path / "out-second"

    assert main(_cli_args(out_first, fixture)) == EXIT_OK
    assert main(_cli_args(out_second, fixture)) == EXIT_OK

    manifest = json.loads((out_first / "manifest.json").read_text(encoding="utf-8"))
    _assert_chunk_schema(out_first, manifest)

    # At least one building in every archetype, plus trees and water.
    archetypes: dict[str, int] = {}
    trees_by_kind: dict[str, int] = {}
    water_count = 0
    for chunk in manifest["chunks"]:
        chunk_dir = out_first / "chunks" / chunk["id"]
        for building in json.loads((chunk_dir / "buildings.json").read_text(encoding="utf-8"))["buildings"]:
            archetypes[building["archetype"]] = archetypes.get(building["archetype"], 0) + 1
        for tree in json.loads((chunk_dir / "vegetation.json").read_text(encoding="utf-8"))["trees"]:
            trees_by_kind[tree["kind"]] = trees_by_kind.get(tree["kind"], 0) + 1
        water_count += len(
            json.loads((chunk_dir / "water.json").read_text(encoding="utf-8"))["polygons"]
        )
    assert set(archetypes) == {
        "residential_house",
        "commercial_strip",
        "commercial_large",
        "midrise_condo",
    }
    assert sum(trees_by_kind.values()) > 0
    assert water_count >= 2  # creek clipped across chunks plus the pond

    # No temporary files survive the bake.
    leftovers = [p.name for p in out_first.rglob("*") if ".tmp." in p.name]
    assert leftovers == []

    # Byte-stable output for identical fixture input.
    first_files = sorted(
        p.relative_to(out_first).as_posix() for p in out_first.rglob("*") if p.is_file()
    )
    second_files = sorted(
        p.relative_to(out_second).as_posix() for p in out_second.rglob("*") if p.is_file()
    )
    assert first_files == second_files
    for relative in ("manifest.json", "chunks/c_0_0/elevation.json", "chunks/c_0_0/buildings.json"):
        assert (out_first / relative).read_bytes() == (out_second / relative).read_bytes(), relative
