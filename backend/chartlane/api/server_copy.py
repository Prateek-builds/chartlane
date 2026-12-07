# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for saving copies of workbooks and data sources."""
from typing import Any, Dict

from fastapi import Body, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server.content_common import KINDS, detail
from chartlane.server.content_copy import copy_item


router = make_router()


@router.post("/workbooks/{item_id}/copy", status_code=201)
def copy_workbook(
    item_id: int,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    kind = KINDS["workbook"]
    item = copy_item(
        db,
        cur,
        kind,
        item_id,
        name=body.get("name"),
        project_id=body.get("projectId"),
    )
    return detail(db, cur, kind, item)


@router.post("/datasources/{item_id}/copy", status_code=201)
def copy_datasource(
    item_id: int,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    kind = KINDS["datasource"]
    item = copy_item(
        db,
        cur,
        kind,
        item_id,
        name=body.get("name"),
        project_id=body.get("projectId"),
    )
    return detail(db, cur, kind, item)
