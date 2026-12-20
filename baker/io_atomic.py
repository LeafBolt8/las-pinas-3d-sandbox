"""Atomic file persistence with bounded Windows rename retries."""

from __future__ import annotations

import itertools
import json
import os
import threading
import time
from pathlib import Path
from typing import Any

from .constants import ATOMIC_RENAME_BACKOFF_SECONDS, ATOMIC_RENAME_MAX_RETRIES

_counter = itertools.count(1)
_counter_lock = threading.Lock()


def _next_counter() -> int:
    with _counter_lock:
        return next(_counter)


def _temp_path(final_path: Path) -> Path:
    return final_path.with_name(f".tmp.{os.getpid()}.{_next_counter()}")


def _replace_with_retry(source: Path, destination: Path) -> None:
    last_error: BaseException | None = None
    for attempt in range(ATOMIC_RENAME_MAX_RETRIES):
        try:
            os.replace(source, destination)
            return
        except (PermissionError, OSError) as error:
            last_error = error
            if attempt < ATOMIC_RENAME_MAX_RETRIES - 1:
                time.sleep(ATOMIC_RENAME_BACKOFF_SECONDS * (attempt + 1))
    assert last_error is not None
    raise last_error


def write_bytes_atomic(final_path: Path, data: bytes) -> None:
    """Writes bytes to a temp sibling, flushes it, then renames atomically."""
    final_path = Path(final_path)
    final_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = _temp_path(final_path)
    try:
        with open(tmp, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        _replace_with_retry(tmp, final_path)
    except BaseException:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise


def write_json_atomic(final_path: Path, payload: Any) -> None:
    """Serializes JSON deterministically and writes it atomically."""
    text = json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    write_bytes_atomic(final_path, text.encode("utf-8"))
