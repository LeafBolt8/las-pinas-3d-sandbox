"""Injectable data fetchers: cached HTTP client and deterministic offline fixture reader."""

from __future__ import annotations

import hashlib
import json
import time
import urllib.parse
from pathlib import Path
from typing import Any, Protocol

import requests

from .constants import (
    HTTP_BACKOFF_SECONDS,
    HTTP_MAX_RETRIES,
    HTTP_TIMEOUT_SECONDS,
    HTTP_USER_AGENT,
    OVERPASS_ENDPOINTS,
    OVERPASS_ROADS_POIS_CACHE_PREFIX,
    OVERPASS_TIMEOUT_SECONDS,
    OVERTURE_AZURE_BUILDING_TEMPLATE,
    OVERTURE_BBOX_CACHE_DECIMALS,
    OVERTURE_S3_BUILDING_TEMPLATE,
    OVERTURE_S3_REGION,
    OVERTURE_STAC_CATALOG_URL,
)
from .io_atomic import write_bytes_atomic, write_json_atomic


class FetchError(RuntimeError):
    """Raised when remote or fixture data cannot be retrieved."""


class DataFetcher(Protocol):
    def fetch_bytes(self, url: str, *, cache_key: str | None = None) -> bytes: ...

    def fetch_text(self, url: str, *, cache_key: str | None = None) -> str: ...


def _cache_file(cache_dir: Path, key: str) -> Path:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    return cache_dir / f"{digest}.cache"

OVERTURE_SETUP_STATEMENTS = (
    "INSTALL httpfs",
    "LOAD httpfs",
    "INSTALL spatial",
    "LOAD spatial",
    f"SET s3_region='{OVERTURE_S3_REGION}'",
    "SET s3_access_key_id=''",
    "SET s3_secret_access_key=''",
)
OVERTURE_SELECT_COLUMNS = ("id", "height", "num_floors", "roof_shape", "subtype", "class")
OVERTURE_WKB_EXPRESSIONS = ("ST_AsWKB(geometry) AS wkb", "geometry AS wkb")


def resolve_overture_release(catalog_payload: dict[str, Any]) -> str | None:
    """Reads the latest release id from an Overture STAC root catalog."""
    latest = catalog_payload.get("latest")
    if isinstance(latest, str) and latest.strip():
        return latest.strip()
    links = catalog_payload.get("links")
    if not isinstance(links, list):
        return None
    for link in links:
        if not isinstance(link, dict):
            continue
        flagged = link.get("latest") is True or str(link.get("rel", "")).lower() == "latest"
        if not flagged:
            continue
        for key in ("release", "id", "title"):
            value = link.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip().split()[0].rstrip("/")
        href = link.get("href")
        if isinstance(href, str) and href.strip():
            parts = [part for part in href.strip().rstrip("/").split("/") if part]
            if len(parts) >= 2 and parts[-1] in {"catalog.json", "collection.json"}:
                return parts[-2]
            if parts:
                return parts[-1]
    return None


def build_overture_parquet_urls(release: str) -> tuple[str, str]:
    """Builds the anonymous S3 primary and Azure HTTPS fallback building parquet URLs."""
    return (
        OVERTURE_S3_BUILDING_TEMPLATE.format(release=release),
        OVERTURE_AZURE_BUILDING_TEMPLATE.format(release=release),
    )


class HttpCachedFetcher:
    """Polite HTTP client with on-disk cache, timeouts and bounded retries."""

    def __init__(
        self,
        cache_dir: Path,
        *,
        force: bool = False,
        session: requests.Session | None = None,
        timeout: float = HTTP_TIMEOUT_SECONDS,
        max_retries: int = HTTP_MAX_RETRIES,
        backoff_seconds: float = HTTP_BACKOFF_SECONDS,
    ) -> None:
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.force = force
        self.timeout = timeout
        self.max_retries = max(1, max_retries)
        self.backoff_seconds = backoff_seconds
        self.session = session if session is not None else requests.Session()

    def fetch_bytes(self, url: str, *, cache_key: str | None = None) -> bytes:
        key = cache_key or url
        path = _cache_file(self.cache_dir, key)
        if not self.force and path.exists() and path.stat().st_size > 0:
            return path.read_bytes()

        last_error: FetchError | None = None
        for attempt in range(self.max_retries):
            try:
                response = self.session.get(
                    url,
                    headers={"User-Agent": HTTP_USER_AGENT},
                    timeout=self.timeout,
                )
                if response.status_code == 200 and response.content:
                    data = response.content
                    write_bytes_atomic(path, data)
                    return data
                last_error = FetchError(
                    f"HTTP {response.status_code} for {url}"
                )
            except requests.RequestException as error:
                last_error = FetchError(f"Network error for {url}: {error}")
            if attempt < self.max_retries - 1:
                time.sleep(self.backoff_seconds * (attempt + 1))
        raise last_error if last_error is not None else FetchError(f"Failed to fetch {url}")

    def fetch_text(self, url: str, *, cache_key: str | None = None) -> str:
        return self.fetch_bytes(url, cache_key=cache_key).decode("utf-8")

    def overture_cache_path(self, release: str, bounds: Any) -> Path:
        """Returns the local cache path for an Overture release and bounding box."""
        bbox_key = (
            f"{bounds.min_lat:.{OVERTURE_BBOX_CACHE_DECIMALS}f},"
            f"{bounds.min_lon:.{OVERTURE_BBOX_CACHE_DECIMALS}f},"
            f"{bounds.max_lat:.{OVERTURE_BBOX_CACHE_DECIMALS}f},"
            f"{bounds.max_lon:.{OVERTURE_BBOX_CACHE_DECIMALS}f}"
        )
        digest = hashlib.sha256(bbox_key.encode("utf-8")).hexdigest()[:16]
        return self.cache_dir / f"overture_{release}_{digest}.json"

    def fetch_overture_buildings(self, bounds: Any) -> tuple[list[dict[str, Any]], str]:
        """Fetches Overture building rows with a local cache keyed by release and bbox."""
        catalog_text = self.fetch_text(OVERTURE_STAC_CATALOG_URL)
        try:
            catalog = json.loads(catalog_text)
        except json.JSONDecodeError as error:
            raise FetchError(f"Invalid Overture STAC catalog JSON: {error}") from error
        if not isinstance(catalog, dict):
            raise FetchError("overture-parquet-not-found: catalog is not an object")
        release = resolve_overture_release(catalog)
        if release is None:
            raise FetchError("overture-parquet-not-found: release missing from catalog")
        cache_path = self.overture_cache_path(release, bounds)
        if not self.force and cache_path.exists() and cache_path.stat().st_size > 0:
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(cached, list):
                return cached, release
        records = _run_overture_query(build_overture_parquet_urls(release), bounds)
        write_json_atomic(cache_path, records)
        return records, release


class OfflineFixtureFetcher:
    """Reads tiles and Overpass payloads from a local fixture folder. Never touches the network."""

    def __init__(self, fixture_dir: Path) -> None:
        self.fixture_dir = Path(fixture_dir)
        if not self.fixture_dir.is_dir():
            raise FetchError(f"Offline fixture directory does not exist: {self.fixture_dir}")

    def _resolve(self, url: str) -> Path:
        lowered = url.lower()
        if "world_imagery" in lowered or "arcgisonline" in lowered:
            candidates = ("satellite.png", "satellite.jpg", "satellite.jpeg")
        elif "terrarium" in lowered:
            candidates = ("terrarium.png",)
        elif "overpass" in lowered:
            candidates = ("overpass.json",)
        else:
            raise FetchError(f"Unsupported offline fixture URL: {url}")
        for name in candidates:
            path = self.fixture_dir / name
            if path.is_file():
                return path
        raise FetchError(
            f"Offline fixture {self.fixture_dir} is missing one of {candidates} for {url}"
        )

    def fetch_bytes(self, url: str, *, cache_key: str | None = None) -> bytes:
        del cache_key
        path = self._resolve(url)
        data = path.read_bytes()
        if not data:
            raise FetchError(f"Offline fixture file is empty: {path}")
        return data

    def fetch_text(self, url: str, *, cache_key: str | None = None) -> str:
        del cache_key
        return self._resolve(url).read_bytes().decode("utf-8")


def overpass_roads_pois_query(bounds: Any) -> str:
    """Overpass query for every OSM highway class plus fuel, parking and pitch POIs."""
    bbox = f"{bounds.min_lat},{bounds.min_lon},{bounds.max_lat},{bounds.max_lon}"
    return (
        f"[out:json][timeout:{OVERPASS_TIMEOUT_SECONDS}];"
        "("
        f'way["highway"]({bbox});'
        f'relation["highway"]({bbox});'
        f'node["highway"="traffic_signals"]({bbox});'
        f'way["amenity"="fuel"]({bbox});'
        f'node["amenity"="fuel"]({bbox});'
        f'relation["amenity"="fuel"]({bbox});'
        f'way["amenity"="parking"]({bbox});'
        f'relation["amenity"="parking"]({bbox});'
        f'way["leisure"="pitch"]({bbox});'
        f'relation["leisure"="pitch"]({bbox});'
        f'node["leisure"="pitch"]({bbox});'
        ");"
        "out body geom;"
    )


def fetch_osm_roads_and_pois(fetcher: DataFetcher, bounds: Any) -> dict[str, Any]:
    """Fetches and caches the separate roads/POIs Overpass payload without touching tile caches."""
    query = overpass_roads_pois_query(bounds)
    digest = hashlib.sha256(query.encode("utf-8")).hexdigest()[:16]
    cache_name = f"{OVERPASS_ROADS_POIS_CACHE_PREFIX}{digest}.json"
    cache_dir = getattr(fetcher, "cache_dir", None)
    force = bool(getattr(fetcher, "force", False))
    cache_path = Path(cache_dir) / cache_name if cache_dir is not None else None
    if cache_path is not None and not force and cache_path.exists() and cache_path.stat().st_size > 0:
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
        if isinstance(cached, dict) and isinstance(cached.get("elements"), list):
            return cached
    payload = fetch_overpass_json(fetcher, query)
    if cache_path is not None:
        write_json_atomic(cache_path, payload)
    return payload


def fetch_overpass_json(
    fetcher: DataFetcher,
    query: str,
    endpoints: tuple[str, ...] = OVERPASS_ENDPOINTS,
) -> dict[str, Any]:
    """Runs an Overpass query with mirror failover and a mirror-independent cache key."""
    cache_key = "overpass:" + hashlib.sha256(query.encode("utf-8")).hexdigest()
    errors: list[str] = []
    for endpoint in endpoints:
        url = endpoint + "?data=" + urllib.parse.quote(query)
        try:
            text = fetcher.fetch_text(url, cache_key=cache_key)
            payload = json.loads(text)
            if isinstance(payload, dict) and isinstance(payload.get("elements"), list):
                return payload
            errors.append(f"{endpoint}: response has no elements array")
        except FetchError as error:
            errors.append(f"{endpoint}: {error}")
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            errors.append(f"{endpoint}: invalid JSON ({error})")
    raise FetchError("Overpass failed on all mirrors: " + " | ".join(errors))
def _wkb_to_hex(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    text = str(value).strip()
    return text or None


def _rows_to_records(rows: list[Any]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) != 7:
            continue
        identifier, height, num_floors, roof_shape, subtype, building_class, wkb = row
        wkb_hex = _wkb_to_hex(wkb)
        if wkb_hex is None:
            continue
        records.append(
            {
                "id": str(identifier) if identifier is not None else "",
                "height": float(height) if isinstance(height, (int, float)) else None,
                "num_floors": int(num_floors) if isinstance(num_floors, (int, float)) else None,
                "roof_shape": str(roof_shape) if roof_shape is not None else None,
                "subtype": str(subtype) if subtype is not None else None,
                "class": str(building_class) if building_class is not None else None,
                "wkb": wkb_hex,
            }
        )
    records.sort(key=lambda record: (record["id"], record["wkb"]))
    return records


def _run_overture_query(parquet_urls: tuple[str, str], bounds: Any) -> list[dict[str, Any]]:
    """Runs a DuckDB bbox-pushdown query against S3, then Azure, with anonymous access."""
    try:
        import duckdb  # type: ignore[import-not-found]
    except Exception as error:  # noqa: BLE001 - optional dependency
        raise FetchError(f"duckdb-unavailable:{type(error).__name__}") from error
    last_error: Exception | None = None
    for url in parquet_urls:
        connection = None
        try:
            connection = duckdb.connect()
            for statement in OVERTURE_SETUP_STATEMENTS:
                connection.execute(statement)
            rows: list[Any] | None = None
            for wkb_expression in OVERTURE_WKB_EXPRESSIONS:
                sql = (
                    f"SELECT {', '.join(OVERTURE_SELECT_COLUMNS)}, {wkb_expression} "
                    "FROM read_parquet(?, filename=false, hive_partitioning=1) "
                    "WHERE bbox.xmin <= ? AND bbox.xmax >= ? "
                    "AND bbox.ymin <= ? AND bbox.ymax >= ?"
                )
                try:
                    rows = connection.execute(
                        sql,
                        [url, bounds.max_lon, bounds.min_lon, bounds.max_lat, bounds.min_lat],
                    ).fetchall()
                    break
                except Exception as error:  # noqa: BLE001 - try next WKB projection
                    last_error = error
                    rows = None
            if rows is None:
                raise FetchError(f"overture-query-failed:{type(last_error).__name__}")
            return _rows_to_records(rows)
        except FetchError:
            raise
        except Exception as error:  # noqa: BLE001 - try next endpoint
            last_error = error
        finally:
            if connection is not None:
                connection.close()
    raise FetchError(
        f"overture-query-failed:{type(last_error).__name__}: {last_error}"
    )
