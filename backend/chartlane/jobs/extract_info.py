# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Extract freshness information for published data sources."""
from datetime import datetime
from typing import Any, Optional

from sqlalchemy.orm import Session

from chartlane.server.models import DataSource, DataSourceRevision


_COMPLETED_STATUSES = {"success", "succeeded", "failed"}


def _iso_utc(value: Any) -> Optional[str]:
    """Serialize an extract timestamp, converting epoch seconds as UTC."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return datetime.utcfromtimestamp(value).isoformat() + "Z"
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if value is not None and not isinstance(value, str):
        return str(value)
    return value


def extract_info(db: Session, datasource: DataSource) -> Optional[dict]:
    """Return extract freshness for a data source, or None when unavailable."""
    try:
        revision = (
            db.query(DataSourceRevision)
            .filter(
                DataSourceRevision.datasource_id == datasource.id,
                DataSourceRevision.number == datasource.current_revision,
            )
            .one_or_none()
        )
        if revision is None or not isinstance(revision.content, dict):
            return None

        extract = revision.content.get("extract")
        if not isinstance(extract, dict) or extract.get("enabled") is not True:
            return None

        result = {
            "enabled": True,
            "lastRefreshed": None,
            "status": None,
            "rows": None,
            "mode": extract.get("mode", "full"),
        }

        from chartlane.jobs import stores

        runs = stores.get_extract_store().runs(
            stores.extract_key(datasource.id)
        )
        latest = None
        for run in reversed(runs):
            if getattr(run, "status", None) in _COMPLETED_STATUSES:
                latest = run
                break

        if latest is not None:
            finished = getattr(latest, "finished", None)
            result["lastRefreshed"] = _iso_utc(finished)
            result["status"] = getattr(latest, "status", None)
            result["rows"] = getattr(latest, "rows", None)

        return result
    except Exception:
        return None
