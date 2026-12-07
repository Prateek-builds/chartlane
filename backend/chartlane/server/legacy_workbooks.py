# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Database services for the editor's legacy name-based workbook routes.

The HTTP layer resolves the signed-in caller and, for existing workbooks, the
workbook row before calling these functions.  These services flush changes but
leave committing the transaction to the caller.
"""
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from . import access, content_manage, content_publish, content_read
from .content_common import KINDS
from .errors import BadInput
from .models import Project, Workbook, WorkbookRevision


def _sheet_count(content: Any) -> int:
    """Return the number of sheets in stored workbook content."""
    if not isinstance(content, dict):
        return 0
    sheets = content.get("sheets")
    if not sheets:
        return 0
    try:
        return len(sheets)
    except TypeError:
        return 0


def list_workbooks(db: Session, cur: Any) -> List[Dict[str, Any]]:
    """List readable workbooks in the legacy editor response format."""
    readable = access.readable_ids(db, cur.principal, "workbook")
    if not readable:
        return []

    workbooks = (
        db.query(Workbook)
        .filter(
            Workbook.site_id == cur.site.id,
            Workbook.id.in_(sorted(readable)),
        )
        .all()
    )
    if not workbooks:
        return []

    workbook_ids = [workbook.id for workbook in workbooks]
    revisions = (
        db.query(WorkbookRevision)
        .join(Workbook, WorkbookRevision.workbook_id == Workbook.id)
        .filter(
            WorkbookRevision.workbook_id.in_(workbook_ids),
            WorkbookRevision.number == Workbook.current_revision,
        )
        .all()
    )
    content_by_workbook = {
        revision.workbook_id: revision.content for revision in revisions
    }

    project_ids = {workbook.project_id for workbook in workbooks}
    projects = {
        project.id: project
        for project in db.query(Project)
        .filter(
            Project.site_id == cur.site.id,
            Project.id.in_(project_ids),
        )
        .all()
    }
    project_paths = {
        project_id: access.project_path(db, project)
        for project_id, project in projects.items()
    }

    result: List[Dict[str, Any]] = []
    for workbook in sorted(workbooks, key=lambda item: item.name):
        result.append(
            {
                "name": workbook.name,
                "updated": workbook.updated_at.isoformat(),
                "sheets": _sheet_count(
                    content_by_workbook.get(workbook.id)
                ),
                "id": workbook.id,
                "projectId": workbook.project_id,
                "projectPath": project_paths.get(workbook.project_id, ""),
            }
        )
    return result


def get_content(db: Session, cur: Any, workbook: Workbook) -> Dict[str, Any]:
    """Return the current revision of a workbook, requiring Read access."""
    return content_read.get_content(
        db,
        cur,
        KINDS["workbook"],
        workbook.id,
    )


def put_content(
    db: Session,
    cur: Any,
    name: str,
    content: Any,
    workbook: Optional[Workbook],
    project_id: Optional[int],
) -> Dict[str, Any]:
    """Save an existing workbook revision or publish a new workbook."""
    if workbook is not None:
        item = content_publish.save_content(
            db,
            cur,
            KINDS["workbook"],
            workbook.id,
            content,
        )
    else:
        if project_id is None:
            raise BadInput("projectId is required to save a new workbook")
        item, _created = content_publish.publish(
            db,
            cur,
            KINDS["workbook"],
            {
                "name": name,
                "projectId": project_id,
                "content": content,
            },
        )

    db.flush()
    return content_read.get_content(
        db,
        cur,
        KINDS["workbook"],
        item.id,
    )


def delete(db: Session, cur: Any, workbook: Workbook) -> None:
    """Delete a workbook and its dependent server-side rows."""
    content_manage.delete_item(
        db,
        cur,
        KINDS["workbook"],
        workbook.id,
    )
    db.flush()
