# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Query result caching with a local LRU/TTL layer and an optional Redis layer."""

import base64
import copy
import datetime as dt
import hashlib
import json
import os
import threading
import time
from collections import OrderedDict
from decimal import Decimal
from typing import Any, Optional

from chartlane.connectors.base import QueryResult


_REDIS_PREFIX = "chartlane:qc:"
_ANONYMOUS = "<anonymous>"


def _now() -> float:
    """Return the monotonic clock used for all local cache expiry decisions."""
    return time.monotonic()


def _encode_value(value: Any) -> Any:
    if value is None or isinstance(value, (str, bool, int, float)):
        return value
    if isinstance(value, dt.datetime):
        return {"__t": "datetime", "v": value.isoformat()}
    if isinstance(value, dt.date):
        return {"__t": "date", "v": value.isoformat()}
    if isinstance(value, Decimal):
        return {"__t": "decimal", "v": str(value)}
    if isinstance(value, bytes):
        return {
            "__t": "bytes",
            "v": base64.b64encode(value).decode("ascii"),
        }
    if isinstance(value, (list, tuple)):
        return [_encode_value(item) for item in value]
    if isinstance(value, dict):
        return {key: _encode_value(item) for key, item in value.items()}
    return value


def _decode_value(value: Any) -> Any:
    if isinstance(value, list):
        return [_decode_value(item) for item in value]
    if isinstance(value, dict):
        if set(value) == {"__t", "v"}:
            tag = value["__t"]
            raw = value["v"]
            if tag == "date":
                return dt.date.fromisoformat(raw)
            if tag == "datetime":
                return dt.datetime.fromisoformat(raw)
            if tag == "decimal":
                return Decimal(raw)
            if tag == "bytes":
                return base64.b64decode(raw, validate=True)
        return {key: _decode_value(item) for key, item in value.items()}
    return value


def _encode_result(result: QueryResult) -> bytes:
    payload = {
        "columns": list(result.columns),
        "types": list(result.types),
        "rows": [
            [_encode_value(value) for value in row]
            for row in result.rows
        ],
    }
    return json.dumps(
        payload, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")


def _decode_result(raw: Any) -> QueryResult:
    if isinstance(raw, (bytes, bytearray)):
        raw = bytes(raw).decode("utf-8")
    if not isinstance(raw, str):
        raise ValueError("cached query result is not UTF-8 JSON")

    payload = json.loads(raw)
    if not isinstance(payload, dict):
        raise ValueError("cached query result is not an object")

    columns = payload["columns"]
    types = payload["types"]
    rows = payload["rows"]
    if not isinstance(columns, list) or not isinstance(types, list):
        raise ValueError("cached query result has invalid columns or types")
    if not isinstance(rows, list) or any(
        not isinstance(row, list) for row in rows
    ):
        raise ValueError("cached query result has invalid rows")

    return QueryResult(
        columns=copy.deepcopy(columns),
        types=copy.deepcopy(types),
        rows=[
            [_decode_value(value) for value in row]
            for row in rows
        ],
    )


class QueryCache:
    """A bounded local result cache, optionally shared through Redis."""

    def __init__(
        self,
        ttl: float,
        max_entries: int,
        max_rows: int,
        redis_client: Any = None,
    ) -> None:
        self.ttl = float(ttl)
        self.max_entries = int(max_entries)
        self.max_rows = int(max_rows)
        self.redis_client = redis_client
        self._local = OrderedDict()
        self._lock = threading.RLock()

    @property
    def enabled(self) -> bool:
        return self.ttl > 0

    def _clear_local(self) -> None:
        with self._lock:
            self._local.clear()

    def _store_local(self, key: str, result: QueryResult) -> None:
        if self.max_entries <= 0:
            return
        stored = copy.deepcopy(result)
        with self._lock:
            self._local.pop(key, None)
            self._local[key] = (_now() + self.ttl, stored)
            while len(self._local) > self.max_entries:
                self._local.popitem(last=False)

    def _get_local(self, key: str) -> Optional[QueryResult]:
        with self._lock:
            entry = self._local.get(key)
            if entry is None:
                return None
            expires_at, result = entry
            if _now() >= expires_at:
                self._local.pop(key, None)
                return None
            self._local.move_to_end(key)
            return copy.deepcopy(result)

    def get(self, key: str) -> Optional[QueryResult]:
        """Return an independent copy of a cached result, or None on a miss."""
        if not self.enabled:
            return None

        local = self._get_local(key)
        if local is not None:
            return local

        client = self.redis_client
        if client is None:
            return None

        try:
            raw = client.get(_REDIS_PREFIX + key)
        except Exception:
            return None
        if raw is None:
            return None

        try:
            result = _decode_result(raw)
        except Exception:
            # Corrupt or incompatible Redis values are simply cache misses.
            return None

        self._store_local(key, result)
        return copy.deepcopy(result)

    def set(self, key: str, result: Any) -> None:
        """Cache a successful QueryResult without ever propagating Redis errors."""
        if not self.enabled or not isinstance(result, QueryResult):
            return
        if len(result.rows) > self.max_rows:
            return

        # Store locally first so a Redis outage cannot disable caching.
        self._store_local(key, result)

        client = self.redis_client
        if client is None:
            return
        try:
            payload = _encode_result(result)
            client.setex(_REDIS_PREFIX + key, int(self.ttl), payload)
        except Exception:
            pass


def cache_key(
    datasource_id: Any,
    version: Any,
    sql: str,
    viewer: Any,
    identity: Any,
    credentials: str = "",
) -> str:
    """Build a stable key, including the viewer only when results are viewer-bound."""
    viewer_part = ""
    if identity in ("initial_sql", "impersonate") or credentials == "prompt":
        viewer_name = getattr(viewer, "username", viewer)
        viewer_part = _ANONYMOUS if viewer_name is None else viewer_name

    canonical = json.dumps(
        [datasource_id, version, sql, viewer_part, identity],
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return default


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return default


def _redis_client_from_env() -> Any:
    url = os.environ.get("CHARTLANE_REDIS_URL")
    if not url:
        return None
    try:
        import redis

        return redis.Redis.from_url(
            url,
            socket_timeout=0.5,
            socket_connect_timeout=0.5,
        )
    except Exception:
        return None


def _cache_from_environment() -> QueryCache:
    return QueryCache(
        ttl=_env_float("CHARTLANE_QUERY_CACHE_TTL", 60.0),
        max_entries=_env_int("CHARTLANE_QUERY_CACHE_MAX_ENTRIES", 500),
        max_rows=_env_int("CHARTLANE_QUERY_CACHE_MAX_ROWS", 50000),
        redis_client=_redis_client_from_env(),
    )


_CACHE: Optional[QueryCache] = None
_CACHE_LOCK = threading.Lock()


def get_cache() -> QueryCache:
    """Return the process-wide cache, constructing it from the environment once."""
    global _CACHE
    with _CACHE_LOCK:
        if _CACHE is None:
            _CACHE = _cache_from_environment()
        return _CACHE


def reset() -> None:
    """Drop the process singleton and clear its local entries."""
    global _CACHE
    with _CACHE_LOCK:
        previous = _CACHE
        _CACHE = None
        if previous is not None:
            previous._clear_local()


__all__ = ["QueryCache", "cache_key", "get_cache", "reset"]
