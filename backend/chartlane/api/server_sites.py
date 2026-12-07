# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Site-administration and usage-log endpoints."""
from datetime import datetime, timezone
from typing import Any, Collection, Dict, List, Optional

from fastapi import Depends, Query, Response
from pydantic import BaseModel, StrictStr
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import events, sites
from chartlane.server.capabilities import is_admin
from chartlane.server.errors import BadInput, Forbidden


router = make_router()


class SiteCreateBody(BaseModel):
    name: StrictStr
    contentUrl: StrictStr


class SiteUpdateBody(BaseModel):
    name: Optional[StrictStr] = None
    state: Optional[StrictStr] = None
    limits: Optional[Dict[str, Any]] = None


def _require_server_admin(cur: Current) -> None:
    if not cur.principal.server_admin:
        raise Forbidden("Server administrator access required")


def _parse_iso_date(
    value: Optional[str], parameter: str
) -> Optional[datetime]:
    """Parse an ISO date/datetime and normalize aware values to naive UTC."""
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except (TypeError, ValueError):
        raise BadInput(
            "%s must be an ISO date or datetime" % parameter
        ) from None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed


def _validated_choice(
    value: Optional[str], allowed: Collection[str], parameter: str
) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned not in allowed:
        raise BadInput(
            "%s must be one of: %s"
            % (parameter, ", ".join(sorted(allowed)))
        )
    return cleaned


@router.get("/sites")
def read_sites(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    _require_server_admin(cur)
    return sites.list_sites(db)


@router.post("/sites", status_code=201)
def create_site(
    body: SiteCreateBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_server_admin(cur)
    return sites.create_site(db, body.name, body.contentUrl)


@router.patch("/sites/{site_id}")
def patch_site(
    site_id: int,
    body: SiteUpdateBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _require_server_admin(cur)
    return sites.update_site(
        db,
        site_id,
        **body.dict(exclude_unset=True),
    )


@router.delete("/sites/{site_id}", status_code=204)
def remove_site(
    site_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Response:
    _require_server_admin(cur)
    sites.delete_site(db, site_id)
    return Response(status_code=204)


@router.get("/usage-log")
def usage_log(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
    from_: Optional[str] = Query(None, alias="from"),
    to_: Optional[str] = Query(None, alias="to"),
    user_id: Optional[int] = Query(None, alias="userId"),
    action: Optional[str] = Query(None),
    item_type: Optional[str] = Query(None, alias="itemType"),
    limit: int = Query(100, ge=1),
    offset: int = Query(0, ge=0),
) -> List[Dict[str, Any]]:
    if not is_admin(cur.principal.site_role):
        raise Forbidden("Site administrator access required")

    return events.list_events(
        db,
        cur.principal.site_id,
        user_id=user_id,
        action=_validated_choice(action, events.ACTIONS, "action"),
        item_type=_validated_choice(
            item_type, events.ITEM_TYPES, "itemType"
        ),
        since=_parse_iso_date(from_, "from"),
        until=_parse_iso_date(to_, "to"),
        limit=limit,
        offset=offset,
    )
