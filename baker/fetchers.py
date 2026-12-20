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
)
from .io_atomic import write_bytes_atomic


class FetchError(RuntimeError):
    """Raised when remote or fixture data cannot be retrieved."""


class DataFetcher(Protocol):
    def fetch_bytes(self, url: str, *, cache_key: str | None = None) -> bytes: ...

    def fetch_text(self, url: str, *, cache_key: str | None = None) -> str: ...


def _cache_file(cache_dir: Path, key: str) -> Path:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    return cache_dir / f"{digest}.cache"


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
