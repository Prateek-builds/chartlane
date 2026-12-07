# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Per-site limits for content, users, and published content size."""
from typing import Any, Dict, Optional, Union

from sqlalchemy.orm import Session

from .errors import BadInput, Conflict, TooLarge
from .models import DataSource, Site, SiteUser, Workbook

LIMIT_KEYS = (
    "maxWorkbooks",
    "maxDatasources",
    "maxUsers",
    "maxContentMb",
)

_ITEM_KINDS = {
    "workbook": (Workbook, "maxWorkbooks", "workbooks"),
    "datasource": (DataSource, "maxDatasources", "datasources"),
}


def normalize_limits(raw: Any) -> Dict[str, Optional[int]]:
    """Validate a limits object and fill in every unspecified limit."""
    if not isinstance(raw, dict):
        raise BadInput("invalid limits")

    for key in raw:
        if key not in LIMIT_KEYS:
            raise BadInput("invalid limits")

    for key in LIMIT_KEYS:
        value = raw.get(key)
        if value is None:
            continue
        if (
            isinstance(value, bool)
            or not isinstance(value, int)
            or value < 1
        ):
            raise BadInput("invalid limits")

    return {key: raw.get(key) for key in LIMIT_KEYS}


def get_limits(site: Site) -> Dict[str, Optional[int]]:
    """Return the site's limits, defaulting every missing limit to unlimited."""
    settings = site.settings or {}
    raw = settings.get("limits", {})
    if raw is None:
        raw = {}
    return normalize_limits(raw)


def check_new_item(db: Session, site_id: int, kind_name: str) -> None:
    """Reject a new workbook or data source when its site quota is reached."""
    try:
        model, limit_key, plural_name = _ITEM_KINDS[kind_name]
    except KeyError:
        raise ValueError("unknown item kind: %s" % kind_name) from None

    site = db.get(Site, site_id)
    limit = get_limits(site)[limit_key]
    if limit is None:
        return

    count = db.query(model).filter(model.site_id == site_id).count()
    if count >= limit:
        raise Conflict(
            "site limit reached: at most %d %s" % (limit, plural_name)
        )


def check_content_size(
    site_id_or_site: Union[int, Site], db: Session, size_bytes: int
) -> None:
    """Reject content larger than the site's per-item size allowance."""
    if isinstance(site_id_or_site, Site):
        site = site_id_or_site
    else:
        site = db.get(Site, site_id_or_site)

    limit_mb = get_limits(site)["maxContentMb"]
    if limit_mb is not None and size_bytes > limit_mb * 1024 * 1024:
        raise TooLarge("content exceeds the site limit of %d MB" % limit_mb)


def check_new_user(db: Session, site_id: int) -> None:
    """Reject a new site membership when the site's user quota is reached."""
    site = db.get(Site, site_id)
    limit = get_limits(site)["maxUsers"]
    if limit is None:
        return

    count = db.query(SiteUser).filter(SiteUser.site_id == site_id).count()
    if count >= limit:
        raise Conflict("site limit reached: at most %d users" % limit)
