# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Workbook and workbook-view resources for the versioned REST API."""
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import access
from chartlane.server.models import Project, User, Workbook, WorkbookView

from .common import (
    RestError,
    apply_query,
    iso,
    paged,
    parse_filter,
    parse_paging,
    parse_sort,
    rest_current,
    site_guard,
)


router = APIRouter()


_WORKBOOK_FIELDS = {
    "name": "str",
    "tags": "list",
    "projectName": "str",
    "ownerName": "str",
    "createdAt": "date",
    "updatedAt": "date",
}
_VIEW_FIELDS = {"name": "str"}


def _not_found(resource: str) -> RestError:
    return RestError(
        404,
        "404000",
        "Not Found",
        "%s not found" % resource,
    )


def _path_id(raw_value: str) -> Optional[int]:
    try:
        value = int(raw_value)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _readable_workbook_ids(db: Session, cur: Current) -> Set[int]:
    """Return workbook ids visible through M7's permission engine."""
    try:
        # This is the public spelling used by the REST contract.
        ids = access.readable_ids(db, cur.principal, "workbooks")
    except ValueError:
        # M7's current implementation uses singular content kinds internally.
        ids = access.readable_ids(db, cur.principal, "workbook")
    return {int(item_id) for item_id in ids}


def _readable_workbooks(db: Session, cur: Current) -> List[Workbook]:
    readable = _readable_workbook_ids(db, cur)
    if not readable:
        return []

    return (
        db.query(Workbook)
        .filter(
            Workbook.site_id == cur.site.id,
            Workbook.id.in_(sorted(readable)),
        )
        .order_by(Workbook.id)
        .all()
    )


def _readable_workbook(
    db: Session,
    cur: Current,
    raw_workbook_id: str,
) -> Workbook:
    workbook_id = _path_id(raw_workbook_id)
    if workbook_id is None:
        raise _not_found("Workbook")

    # Check visibility before loading the item so unreadable and nonexistent
    # workbooks have exactly the same response.
    if workbook_id not in _readable_workbook_ids(db, cur):
        raise _not_found("Workbook")

    workbook = (
        db.query(Workbook)
        .filter(
            Workbook.id == workbook_id,
            Workbook.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if workbook is None:
        raise _not_found("Workbook")
    return workbook


def _related_records(
    db: Session,
    workbooks: List[Workbook],
) -> Tuple[Dict[int, Project], Dict[int, User]]:
    project_ids = {workbook.project_id for workbook in workbooks}
    owner_ids = {workbook.owner_id for workbook in workbooks}

    if project_ids:
        project_rows = (
            db.query(Project)
            .filter(Project.id.in_(sorted(project_ids)))
            .all()
        )
    else:
        project_rows = []

    if owner_ids:
        owner_rows = (
            db.query(User)
            .filter(User.id.in_(sorted(owner_ids)))
            .all()
        )
    else:
        owner_rows = []

    return (
        {project.id: project for project in project_rows},
        {owner.id: owner for owner in owner_rows},
    )


def _ordered_views(db: Session, workbook_id: int) -> List[WorkbookView]:
    return (
        db.query(WorkbookView)
        .filter(WorkbookView.workbook_id == workbook_id)
        .order_by(WorkbookView.position, WorkbookView.id)
        .all()
    )


def _view_body(view: WorkbookView, workbook: Workbook) -> Dict[str, Any]:
    workbook_url = workbook.name.replace(" ", "")
    view_url = view.name.replace(" ", "")
    return {
        "id": str(view.id),
        "name": view.name,
        "contentUrl": "%s/sheets/%s" % (workbook_url, view_url),
        "workbook": {"id": str(workbook.id)},
        "owner": {"id": str(workbook.owner_id)},
    }


def _workbook_body(
    workbook: Workbook,
    project: Optional[Project],
    views: Optional[List[WorkbookView]] = None,
) -> Dict[str, Any]:
    result: Dict[str, Any] = {
        "id": str(workbook.id),
        "name": workbook.name,
        "description": workbook.description or "",
        "contentUrl": workbook.name.replace(" ", ""),
        "webpageUrl": "/server/workbooks/%s" % workbook.id,
        "showTabs": bool(workbook.show_tabs),
        "size": int(workbook.size or 0),
        "createdAt": iso(workbook.created_at),
        "updatedAt": iso(workbook.updated_at),
        "project": {
            "id": str(workbook.project_id),
            "name": project.name if project is not None else "",
        },
        "owner": {"id": str(workbook.owner_id)},
        "tags": {
            "tag": [
                {"label": tag}
                for tag in list(workbook.tags or [])
            ]
        },
    }

    if views is not None:
        result["views"] = {
            "view": [_view_body(view, workbook) for view in views]
        }
    return result


def _workbook_row(
    workbook: Workbook,
    project: Optional[Project],
    owner: Optional[User],
) -> Dict[str, Any]:
    return {
        "name": workbook.name,
        "tags": list(workbook.tags or []),
        "projectName": project.name if project is not None else "",
        "ownerName": owner.username if owner is not None else "",
        "createdAt": workbook.created_at,
        "updatedAt": workbook.updated_at,
        "_workbook": workbook,
        "_project": project,
    }


def _view_page(
    views: List[WorkbookView],
    workbooks: Dict[int, Workbook],
    filter_text: Optional[str],
    sort_text: Optional[str],
    size: int,
    number: int,
    default_name_sort: bool,
) -> Dict[str, Any]:
    rows = [
        {
            "name": view.name,
            "_view": view,
            "_workbook": workbooks[view.workbook_id],
        }
        for view in views
        if view.workbook_id in workbooks
    ]

    filters = parse_filter(filter_text, _VIEW_FIELDS)
    if sort_text is None and not default_name_sort:
        # A workbook's own views retain their sheet/dashboard order. Callers
        # can still request an explicit name sort.
        sorts: List[Tuple[str, bool]] = []
    else:
        sorts = parse_sort(sort_text, _VIEW_FIELDS)

    page_rows, total = apply_query(rows, filters, sorts, size, number)
    serialized = [
        _view_body(row["_view"], row["_workbook"])
        for row in page_rows
    ]
    return paged("views", "view", serialized, total, size, number)


@router.get("/sites/{site_id}/workbooks")
def list_workbooks(
    site_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter_text: Optional[str] = Query(None, alias="filter"),
    sort_text: Optional[str] = Query(None, alias="sort"),
    fields: Optional[str] = Query(None),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter_text, _WORKBOOK_FIELDS)
    sorts = parse_sort(sort_text, _WORKBOOK_FIELDS)
    _ = fields  # Accepted for REST compatibility; field selection is ignored.

    workbooks = _readable_workbooks(db, cur)
    projects, owners = _related_records(db, workbooks)
    rows = [
        _workbook_row(
            workbook,
            projects.get(workbook.project_id),
            owners.get(workbook.owner_id),
        )
        for workbook in workbooks
    ]

    page_rows, total = apply_query(rows, filters, sorts, size, number)
    serialized = [
        _workbook_body(row["_workbook"], row["_project"])
        for row in page_rows
    ]
    return paged(
        "workbooks",
        "workbook",
        serialized,
        total,
        size,
        number,
    )


@router.get("/sites/{site_id}/workbooks/{workbook_id}")
def get_workbook(
    site_id: str,
    workbook_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    workbook = _readable_workbook(db, cur, workbook_id)
    project = db.get(Project, workbook.project_id)
    views = _ordered_views(db, workbook.id)
    return {"workbook": _workbook_body(workbook, project, views)}


@router.get("/sites/{site_id}/workbooks/{workbook_id}/views")
def list_workbook_views(
    site_id: str,
    workbook_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter_text: Optional[str] = Query(None, alias="filter"),
    sort_text: Optional[str] = Query(None, alias="sort"),
    fields: Optional[str] = Query(None),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    workbook = _readable_workbook(db, cur, workbook_id)
    size, number = parse_paging(page_size, page_number)
    _ = fields

    views = _ordered_views(db, workbook.id)
    return _view_page(
        views,
        {workbook.id: workbook},
        filter_text,
        sort_text,
        size,
        number,
        default_name_sort=False,
    )


@router.get("/sites/{site_id}/views")
def list_site_views(
    site_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter_text: Optional[str] = Query(None, alias="filter"),
    sort_text: Optional[str] = Query(None, alias="sort"),
    fields: Optional[str] = Query(None),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    size, number = parse_paging(page_size, page_number)
    _ = fields

    workbooks = _readable_workbooks(db, cur)
    workbook_by_id = {workbook.id: workbook for workbook in workbooks}
    if workbook_by_id:
        views = (
            db.query(WorkbookView)
            .filter(WorkbookView.workbook_id.in_(sorted(workbook_by_id)))
            .order_by(
                WorkbookView.workbook_id,
                WorkbookView.position,
                WorkbookView.id,
            )
            .all()
        )
    else:
        views = []

    return _view_page(
        views,
        workbook_by_id,
        filter_text,
        sort_text,
        size,
        number,
        default_name_sort=True,
    )


@router.get("/sites/{site_id}/views/{view_id}")
def get_view(
    site_id: str,
    view_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    parsed_view_id = _path_id(view_id)
    if parsed_view_id is None:
        raise _not_found("View")

    readable_workbook_ids = _readable_workbook_ids(db, cur)
    if not readable_workbook_ids:
        raise _not_found("View")

    # Restrict the view query itself to readable workbooks, so an unreadable
    # view is indistinguishable from one that does not exist.
    view = (
        db.query(WorkbookView)
        .filter(
            WorkbookView.id == parsed_view_id,
            WorkbookView.workbook_id.in_(sorted(readable_workbook_ids)),
        )
        .one_or_none()
    )
    if view is None:
        raise _not_found("View")

    workbook = (
        db.query(Workbook)
        .filter(
            Workbook.id == view.workbook_id,
            Workbook.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if workbook is None:
        raise _not_found("View")

    return {"view": _view_body(view, workbook)}
