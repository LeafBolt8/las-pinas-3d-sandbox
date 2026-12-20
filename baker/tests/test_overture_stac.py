"""Red-before-green offline tests for direct Overture GeoParquet fetch via DuckDB."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from shapely import to_wkb
from shapely.geometry import MultiPolygon, Polygon

from baker import fetchers
from baker.buildings import (
    BuildingFeature,
    classify_archetype,
    choose_roof_style,
    estimate_height,
    fetch_overture_buildings,
    merge_overture_and_osm,
    parse_overture_rows,
    parse_overpass_buildings,
)
from baker.constants import (
    ARCHETYPE_MIDRISE_CONDO,
    ARCHETYPE_RESIDENTIAL_HOUSE,
    PILOT_ORIGIN_LAT,
    PILOT_ORIGIN_LON,
)
from baker.fetchers import (
    FetchError,
    HttpCachedFetcher,
    build_overture_parquet_urls,
    resolve_overture_release,
)
from baker.geo import Bounds, local_to_lat_lon

RELEASE = "2026-12-16.0"
PILOT_BOUNDS = Bounds(
    min_lat=14.42606,
    min_lon=121.00154,
    max_lat=14.43954,
    max_lon=121.01546,
)


def _ring_to_lonlat(ring: list[tuple[float, float]]) -> list[tuple[float, float]]:
    coords: list[tuple[float, float]] = []
    for x, z in ring:
        coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        coords.append((coord.lon, coord.lat))
    coords.append(coords[0])
    return coords


def _wkb_hex(geometry: Polygon | MultiPolygon) -> str:
    return to_wkb(geometry).hex()


def _l_shape_with_hole() -> Polygon:
    outer = [(0, 0), (30, 0), (30, 10), (10, 10), (10, 30), (0, 30)]
    hole = [(2, 2), (6, 2), (6, 6), (2, 6)]
    return Polygon(_ring_to_lonlat(outer), [_ring_to_lonlat(hole)])


def _multi_polygon() -> MultiPolygon:
    first = Polygon(_ring_to_lonlat([(100, 0), (120, 0), (120, 20), (100, 20)]))
    second = Polygon(_ring_to_lonlat([(130, 10), (150, 10), (150, 30), (130, 30)]))
    return MultiPolygon([first, second])


def test_resolve_release_and_build_official_s3_and_azure_urls() -> None:
    catalog = {
        "type": "Catalog",
        "latest": RELEASE,
        "links": [{"rel": "self", "href": "https://stac.overturemaps.org/catalog.json"}],
    }
    assert resolve_overture_release(catalog) == RELEASE

    s3_url, azure_url = build_overture_parquet_urls(RELEASE)
    assert s3_url == (
        "s3://overturemaps-us-west-2/release/2026-12-16.0/"
        "theme=buildings/type=building/*.parquet"
    )
    assert azure_url == (
        "https://overturemapswestus2.blob.core.windows.net/release/2026-12-16.0/"
        "theme=buildings/type=building/*.parquet"
    )

    child_catalog = {
        "type": "Catalog",
        "links": [
            {
                "rel": "child",
                "href": f"https://stac.overturemaps.org/{RELEASE}/catalog.json",
                "latest": True,
            }
        ],
    }
    assert resolve_overture_release(child_catalog) == RELEASE
    assert resolve_overture_release({"type": "Catalog", "links": []}) is None


def test_parse_overture_rows_keeps_concave_hole_multipolygon_and_attributes() -> None:
    l_shape = _l_shape_with_hole()
    multi = _multi_polygon()
    rows: list[dict[str, Any]] = [
        {
            "id": "overture-house-1",
            "height": 8.6,
            "num_floors": None,
            "roof_shape": "gabled",
            "subtype": "house",
            "class": "house",
            "wkb": _wkb_hex(l_shape),
        },
        {
            "id": "overture-condo-2",
            "height": None,
            "num_floors": 6,
            "roof_shape": "flat",
            "subtype": "apartments",
            "class": "apartments",
            "wkb": bytes(to_wkb(multi)),
        },
    ]

    features = parse_overture_rows(rows, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert len(features) == 3

    house_parts = [f for f in features if f.source_id.startswith("overture/overture-house-1")]
    assert len(house_parts) == 1
    house = house_parts[0]
    assert isinstance(house, BuildingFeature)
    assert house.source == "overture"
    assert isinstance(house.polygon, Polygon)
    assert len(house.polygon.interiors) == 1
    assert abs(house.polygon.area - 484.0) < 4.0
    assert len(house.polygon.exterior.coords) - 1 == 6
    assert house.polygon.area < 0.75 * 900.0
    assert house.explicit_height_m == pytest.approx(8.6, abs=1e-6)
    assert house.tags["roof:shape"] == "gabled"
    assert house.tags["overture:class"] == "house"
    assert house.tags["overture:subtype"] == "house"

    condo_parts = [f for f in features if f.source_id.startswith("overture/overture-condo-2")]
    assert len(condo_parts) == 2
    for part in condo_parts:
        assert part.explicit_levels == 6
        assert part.explicit_height_m == pytest.approx(6 * 3.1, abs=1e-6)
        assert part.tags["overture:class"] == "apartments"
        assert part.tags["roof:shape"] == "flat"
        archetype = classify_archetype(
            part.tags,
            part.polygon.area,
            False,
            part.explicit_height_m,
            part.explicit_levels,
        )
        assert archetype == ARCHETYPE_MIDRISE_CONDO
        assert estimate_height(archetype, part.polygon.area, part) == pytest.approx(
            part.explicit_height_m, abs=1e-6
        )

    house_archetype = classify_archetype(
        house.tags, house.polygon.area, False, house.explicit_height_m, house.explicit_levels
    )
    assert house_archetype == ARCHETYPE_RESIDENTIAL_HOUSE
    assert choose_roof_style(house_archetype, house, False) == "gabled"


def _lonlat_way(element_id: int, ring: list[tuple[float, float]], tags: dict[str, str]) -> dict:
    geometry = []
    for x, z in ring:
        coord = local_to_lat_lon(x, z, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
        geometry.append({"lat": coord.lat, "lon": coord.lon})
    return {"type": "way", "id": element_id, "tags": tags, "geometry": geometry}


def test_merge_preserves_osm_landmark_and_adds_concave_overture_subdivision_houses() -> None:
    mall = _lonlat_way(
        500, [(0, 0), (120, 0), (120, 80), (0, 80)], {"building": "mall"}
    )
    osm_features = parse_overpass_buildings(
        {"elements": [mall]}, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    assert len(osm_features) == 1
    assert osm_features[0].tags["building"] == "mall"

    overlapping = Polygon(_ring_to_lonlat([(2, 2), (122, 2), (122, 82), (2, 82)]))
    subdivision_outer = _ring_to_lonlat(
        [(x + 300, z + 300) for x, z in [(0, 0), (16, 0), (16, 8), (8, 8), (8, 16), (0, 16)]]
    )
    overture_rows = [
        {
            "id": "overture-mall-dup",
            "height": 14.0,
            "num_floors": None,
            "roof_shape": "flat",
            "subtype": "mall",
            "class": "commercial",
            "wkb": _wkb_hex(overlapping),
        },
        {
            "id": "overture-subdivision-house",
            "height": 5.4,
            "num_floors": None,
            "roof_shape": "hipped",
            "subtype": "house",
            "class": "house",
            "wkb": _wkb_hex(Polygon(subdivision_outer)),
        },
    ]
    overture_features = parse_overture_rows(overture_rows, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON)
    assert len(overture_features) == 2

    merged = merge_overture_and_osm(osm_features, overture_features, iou_threshold=0.25)
    assert len(merged) == 2
    osm_kept = [f for f in merged if f.source == "osm"]
    overture_kept = [f for f in merged if f.source == "overture"]
    assert len(osm_kept) == 1
    assert osm_kept[0].tags["building"] == "mall"
    assert len(overture_kept) == 1
    kept = overture_kept[0]
    assert kept.source_id.startswith("overture/overture-subdivision-house")
    assert kept.explicit_height_m == pytest.approx(5.4, abs=1e-6)
    assert abs(kept.polygon.area - 192.0) < 4.0
    assert kept.polygon.area < 0.8 * 16 * 16
    assert len(kept.polygon.exterior.coords) - 1 == 6
    archetype = classify_archetype(
        kept.tags, kept.polygon.area, False, kept.explicit_height_m, kept.explicit_levels
    )
    assert archetype == ARCHETYPE_RESIDENTIAL_HOUSE
    assert choose_roof_style(archetype, kept, False) == "hipped"
    assert estimate_height(archetype, kept.polygon.area, kept) == pytest.approx(5.4, abs=1e-6)


class _FakeResponse:
    def __init__(self, content: bytes) -> None:
        self.status_code = 200
        self.content = content


class _FakeSession:
    def __init__(self, catalog: dict[str, Any], counter: dict[str, int]) -> None:
        self.catalog = catalog
        self.counter = counter

    def get(self, url: str, headers: dict[str, str] | None = None, timeout: float | None = None):
        del url, headers, timeout
        self.counter["http"] += 1
        return _FakeResponse(json.dumps(self.catalog).encode("utf-8"))


def test_overture_disk_cache_hit_skips_remote_duckdb_on_second_call(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    catalog = {"type": "Catalog", "latest": RELEASE, "links": []}
    calls = {"http": 0, "duckdb": 0}
    cached_rows = [
        {
            "id": "overture-house-1",
            "height": 8.6,
            "num_floors": None,
            "roof_shape": "gabled",
            "subtype": "house",
            "class": "house",
            "wkb": _wkb_hex(_l_shape_with_hole()),
        }
    ]

    def fake_query(urls: tuple[str, str], bounds: Bounds) -> list[dict[str, Any]]:
        del bounds
        calls["duckdb"] += 1
        assert urls[0].startswith(
            "s3://overturemaps-us-west-2/release/2026-12-16.0/theme=buildings/type=building/"
        )
        return cached_rows

    monkeypatch.setattr(fetchers, "_run_overture_query", fake_query)

    first = HttpCachedFetcher(tmp_path, session=_FakeSession(catalog, calls))
    rows_first, release_first = first.fetch_overture_buildings(PILOT_BOUNDS)
    assert release_first == RELEASE
    assert rows_first == cached_rows
    assert calls["duckdb"] == 1

    second = HttpCachedFetcher(tmp_path, session=_FakeSession(catalog, calls))
    rows_second, release_second = second.fetch_overture_buildings(PILOT_BOUNDS)
    assert release_second == RELEASE
    assert rows_second == rows_first
    assert calls["duckdb"] == 1
    assert calls["http"] == 1
    cache_files = [
        p.name for p in tmp_path.iterdir() if p.name.startswith(f"overture_{RELEASE}_")
    ]
    assert len(cache_files) == 1


def test_fetch_overture_buildings_falls_back_cleanly_when_fetcher_fails() -> None:
    class _BrokenFetcher:
        def fetch_overture_buildings(self, bounds: Bounds) -> tuple[list[dict[str, Any]], str]:
            del bounds
            raise FetchError("simulated cloud outage")

    features, status = fetch_overture_buildings(
        _BrokenFetcher(), PILOT_BOUNDS, PILOT_ORIGIN_LAT, PILOT_ORIGIN_LON
    )
    assert features == []
    assert status.startswith("skipped:overture-")
