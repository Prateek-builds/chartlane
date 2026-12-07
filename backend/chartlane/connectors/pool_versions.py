# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Version stamps used to invalidate connector pools across processes."""

import os
import threading
import time
from datetime import datetime
from typing import Dict, Optional, Tuple

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.server.db import Base


class DatasourceVersion(Base):
    """The current connection-pool generation of one data source key."""

    __tablename__ = "datasource_versions"

    key = sa.Column(sa.String(200), primary_key=True)
    version = sa.Column(
        sa.Integer(), nullable=False, default=1, server_default="1"
    )
    updated_at = sa.Column(
        sa.DateTime(), nullable=False, default=datetime.utcnow
    )


_CACHE: Dict[str, Tuple[int, float]] = {}
_CACHE_LOCK = threading.Lock()
_DEFAULT_TTL = 2.0


def _ttl_seconds(ttl: Optional[float]) -> float:
    if ttl is not None:
        try:
            return float(ttl)
        except (TypeError, ValueError):
            return _DEFAULT_TTL
    try:
        return float(os.environ.get("CHARTLANE_POOL_VERSION_TTL", "2.0"))
    except (TypeError, ValueError):
        return _DEFAULT_TTL


def _read_version(key: str) -> int:
    # Import the module at call time so embedded servers and tests can replace
    # the factory without leaving this module with a stale function reference.
    from chartlane.server import bootstrap

    with bootstrap.get_session_factory()() as db:
        row = (
            db.query(DatasourceVersion)
            .filter(DatasourceVersion.key == key)
            .first()
        )
        return int(row.version) if row is not None else 0


def bump(db: Session, key: str) -> int:
    """Insert or increment a key's version, flushing without committing."""
    cache_key = str(key)
    try:
        # SQLite development databases can import this model after create_all.
        # Alembic remains the normal production schema path.
        DatasourceVersion.__table__.create(db.get_bind(), checkfirst=True)
        row = (
            db.query(DatasourceVersion)
            .filter(DatasourceVersion.key == cache_key)
            .first()
        )
        if row is None:
            version = 1
            db.add(
                DatasourceVersion(
                    key=cache_key,
                    version=version,
                    updated_at=datetime.utcnow(),
                )
            )
        else:
            version = int(row.version or 0) + 1
            row.version = version
            row.updated_at = datetime.utcnow()
        db.flush()
        return version
    finally:
        with _CACHE_LOCK:
            _CACHE.pop(cache_key, None)


def current_version(key: str, ttl: Optional[float] = None) -> int:
    """Return a key's version, using a short-lived per-process cache.

    Database failures deliberately degrade to the last known value: checking a
    pool generation must never prevent an otherwise usable query from running.
    """
    cache_key = str(key)
    effective_ttl = _ttl_seconds(ttl)
    now = time.monotonic()

    with _CACHE_LOCK:
        cached = _CACHE.get(cache_key)
        if (
            cached is not None
            and effective_ttl > 0
            and now - cached[1] < effective_ttl
        ):
            return cached[0]

    try:
        version = _read_version(cache_key)
    except Exception:
        with _CACHE_LOCK:
            cached = _CACHE.get(cache_key)
        return cached[0] if cached is not None else 0

    with _CACHE_LOCK:
        _CACHE[cache_key] = (version, time.monotonic())
    return version


__all__ = ["DatasourceVersion", "bump", "current_version"]
