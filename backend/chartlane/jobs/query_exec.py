# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Execute workbook queries with the identity of a specific ChartLane user."""
from types import SimpleNamespace
from typing import Any, Dict

from sqlalchemy.orm import Session

from chartlane.api import query_runner
from chartlane.server import access
from chartlane.server.models import User
from chartlane.server.provisioning import build_viewer_context


QueryResult = Dict[str, Any]


def _find_sheet(content: Dict[str, Any], sheet_name: str) -> Dict[str, Any]:
    """Return a sheet from workbook content, rejecting unknown sheet names."""
    if not isinstance(content, dict):
        raise ValueError("The workbook has no valid content")

    sheets = content.get("sheets")
    sheet = None
    if isinstance(sheets, dict):
        sheet = sheets.get(sheet_name)
    elif isinstance(sheets, list):
        sheet = next(
            (
                candidate
                for candidate in sheets
                if isinstance(candidate, dict)
                and candidate.get("name") == sheet_name
            ),
            None,
        )

    if not isinstance(sheet, dict):
        raise ValueError("Unknown sheet: %s" % sheet_name)
    return sheet


def run_sheet_as(
    db: Session,
    user: User,
    site_id: int,
    content: Dict[str, Any],
    sheet_name: str,
) -> QueryResult:
    """Run one workbook sheet using the user's permissions and viewer identity."""
    sheet = _find_sheet(content, sheet_name)
    viewer = build_viewer_context(db, user, site_id)
    principal = access.principal_for(db, user, site_id)
    caller = SimpleNamespace(
        principal=principal,
        db=db,
        anonymous=False,
        viewer=viewer,
        cur=None,
    )

    datasource = query_runner.resolve_datasource(caller, content, sheet)
    return query_runner.run_query(
        caller,
        content,
        sheet,
        None,
        None,
        datasource,
    )


__all__ = ["QueryResult", "run_sheet_as"]
