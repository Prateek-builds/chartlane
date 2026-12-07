# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""API routes for quick filters on published workbook views."""
from typing import Any, Dict, List

from fastapi import Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import view_filters

router = make_router()


@router.get("/workbooks/{workbook_id}/views/{view}/filters")
def get_workbook_view_filters(
    workbook_id: int,
    view: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
) -> List[Dict[str, str]]:
    """List the shown categorical quick filters for a sheet."""
    return view_filters.filter_fields(db, cur, workbook_id, view)


@router.get("/workbooks/{workbook_id}/views/{view}/filter-values")
def get_workbook_view_filter_values(
    workbook_id: int,
    view: str,
    field: str = Query(...),
    limit: int = Query(default=200, ge=1, le=1000),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
) -> Dict[str, Any]:
    """Enumerate distinct values available to a categorical quick filter."""
    return view_filters.filter_values(
        db,
        cur,
        workbook_id,
        view,
        field,
        limit,
    )
