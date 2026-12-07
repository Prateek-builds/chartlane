# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for workbook custom views and comments."""
from typing import Any, Dict, List, Optional

from fastapi import Body, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import collab


router = make_router()


@router.get("/workbooks/{workbook_id}/custom-views")
def list_workbook_custom_views(
    workbook_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    return collab.list_custom_views(db, cur, workbook_id)


@router.post("/workbooks/{workbook_id}/custom-views", status_code=201)
def create_workbook_custom_view(
    workbook_id: int,
    payload: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return collab.create_custom_view(db, cur, workbook_id, payload)


@router.patch("/custom-views/{view_id}")
def update_workbook_custom_view(
    view_id: int,
    payload: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return collab.update_custom_view(db, cur, view_id, payload)


@router.delete("/custom-views/{view_id}")
def delete_workbook_custom_view(
    view_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    collab.delete_custom_view(db, cur, view_id)
    return {"ok": True}


@router.get("/workbooks/{workbook_id}/comments")
def list_workbook_comments(
    workbook_id: int,
    view_name: Optional[str] = Query(None, alias="viewName"),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    return collab.list_comments(db, cur, workbook_id, view_name=view_name)


@router.post("/workbooks/{workbook_id}/comments", status_code=201)
def add_workbook_comment(
    workbook_id: int,
    payload: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return collab.add_comment(
        db,
        cur,
        workbook_id,
        payload.get("body"),
        view_name=payload.get("viewName"),
    )


@router.delete("/comments/{comment_id}")
def delete_workbook_comment(
    comment_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    collab.delete_comment(db, cur, comment_id)
    return {"ok": True}
