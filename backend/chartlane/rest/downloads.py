# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Content downloads and revision history for workbooks and data sources."""
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import content_read

from .common import (
    RestError,
    apply_query,
    error_body,
    paged,
    parse_paging,
    rest_current,
    site_guard,
)
from .errors import invalid_attribute, not_found, translate


router = APIRouter()


def _positive_int(value: str) -> Optional[int]:
    text = str(value).strip()
    if not text or any(char not in "0123456789" for char in text):
        return None
    number = int(text)
    return number if number >= 1 else None


def _path_id(value: str, kind: str) -> int:
    item_id = _positive_int(value)
    if item_id is None:
        raise not_found(kind, value)
    return item_id


def _query_revision(value: Optional[str]) -> Optional[int]:
    if value is None:
        return None
    number = _positive_int(value)
    if number is None:
        raise invalid_attribute("revision", "must be a positive integer")
    return number


def _revision_not_found(number: object) -> JSONResponse:
    detail = "Revision %s not found" % number
    # RestRoute rewrites raised generic 404 errors to the workbook or data
    # source named in the path. Return this envelope directly so a missing
    # revision retains the required generic code and revision-specific detail.
    return JSONResponse(
        status_code=404,
        content=error_body(404, "404000", "Not Found", detail),
    )


def _quoted_filename(filename: str) -> str:
    # Starlette encodes headers as latin-1. An ASCII fallback also prevents
    # non-ASCII names from making an otherwise successful download fail.
    cleaned = "".join(
        "_" if ord(char) < 32 or ord(char) == 127 else char
        for char in str(filename)
    )
    ascii_name = cleaned.encode("ascii", "replace").decode("ascii")
    return ascii_name.replace("\\", "\\\\").replace('"', '\\"')


def _file_response(filename: str, payload: bytes) -> Response:
    disposition = 'attachment; filename="%s"' % _quoted_filename(filename)
    return Response(
        content=payload,
        media_type="application/octet-stream",
        headers={"Content-Disposition": disposition},
    )


def _download(
    db: Session,
    cur: Current,
    kind: str,
    raw_item_id: str,
    revision: Optional[int],
    fmt: Optional[str] = None,
) -> Response:
    item_id = _path_id(raw_item_id, kind)
    try:
        with translate(kind):
            filename, payload = content_read.download(
                db,
                cur,
                kind,
                item_id,
                revision,
                fmt,
            )
    except RestError as exc:
        is_missing_revision = (
            revision is not None
            and exc.status == 404
            and exc.detail.strip().casefold() == "revision not found"
        )
        if is_missing_revision:
            return _revision_not_found(revision)
        raise
    return _file_response(filename, payload)


def _revision_body(row: Dict[str, Any]) -> Dict[str, Any]:
    published_at = row.get("createdAt")
    if hasattr(published_at, "isoformat"):
        published_at = published_at.isoformat()

    publisher_id = row.get("publisherId")
    size = row.get("size")
    return {
        "revisionNumber": str(row.get("number")),
        "current": bool(row.get("current")),
        "publishedAt": published_at,
        "publisher": {
            "id": "" if publisher_id is None else str(publisher_id),
            "name": row.get("publisherName") or "",
        },
        "sizeInBytes": str(0 if size is None else size),
        "comment": row.get("comment") or "",
    }


def _revisions(
    db: Session,
    cur: Current,
    kind: str,
    raw_item_id: str,
    page_size: Optional[str],
    page_number: Optional[str],
) -> Dict[str, Any]:
    site_item_id = _path_id(raw_item_id, kind)
    size, number = parse_paging(page_size, page_number)
    with translate(kind):
        rows = content_read.list_revisions(db, cur, kind, site_item_id)

    # list_revisions already supplies newest-first ordering; apply_query adds
    # the standard pagination semantics without introducing another sort.
    page_rows, total = apply_query(rows, [], [], size, number)
    serialized = [_revision_body(row) for row in page_rows]
    return paged(
        "revisions",
        "revision",
        serialized,
        total,
        size,
        number,
    )


@router.get("/sites/{site_id}/workbooks/{id}/content")
def download_workbook_content(
    site_id: str,
    id: str,
    revision: Optional[str] = Query(None),
    include_extract: Optional[str] = Query(None, alias="includeExtract"),
    format: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    _ = include_extract  # Accepted for compatibility; extracts are not stored.
    return _download(db, cur, "workbook", id, _query_revision(revision), format)


@router.get("/sites/{site_id}/datasources/{id}/content")
def download_datasource_content(
    site_id: str,
    id: str,
    revision: Optional[str] = Query(None),
    include_extract: Optional[str] = Query(None, alias="includeExtract"),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    _ = include_extract
    return _download(db, cur, "datasource", id, _query_revision(revision))


@router.get("/sites/{site_id}/workbooks/{id}/revisions")
def list_workbook_revisions(
    site_id: str,
    id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    return _revisions(db, cur, "workbook", id, page_size, page_number)


@router.get("/sites/{site_id}/datasources/{id}/revisions")
def list_datasource_revisions(
    site_id: str,
    id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    return _revisions(db, cur, "datasource", id, page_size, page_number)


@router.get("/sites/{site_id}/workbooks/{id}/revisions/{n}/content")
def download_workbook_revision_content(
    site_id: str,
    id: str,
    n: str,
    include_extract: Optional[str] = Query(None, alias="includeExtract"),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    _ = include_extract
    revision = _positive_int(n)
    if revision is None:
        return _revision_not_found(n)
    return _download(db, cur, "workbook", id, revision)


@router.get("/sites/{site_id}/datasources/{id}/revisions/{n}/content")
def download_datasource_revision_content(
    site_id: str,
    id: str,
    n: str,
    include_extract: Optional[str] = Query(None, alias="includeExtract"),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    _ = include_extract
    revision = _positive_int(n)
    if revision is None:
        return _revision_not_found(n)
    return _download(db, cur, "datasource", id, revision)
