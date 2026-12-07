# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Ranked, permission-aware search across projects and published content."""
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from sqlalchemy.orm import Session

from . import access
from .errors import BadInput
from .models import DataSource, Project, User, Workbook, WorkbookView


DEFAULT_TYPES = ("workbook", "datasource", "project")
_THUMBNAIL_PATHS = {
    "workbook": "workbooks",
    "datasource": "datasources",
}


@dataclass
class _Match:
    rank: int
    certified: Optional[bool]
    item_type: str
    item: Any


def _normalize_types(types: Any) -> Tuple[str, ...]:
    """Validate and deduplicate requested item types, preserving their order."""
    if types is None:
        return DEFAULT_TYPES

    values = types.split(",") if isinstance(types, str) else types
    selected: List[str] = []
    for raw in values:
        if not isinstance(raw, str):
            raise BadInput("unknown search type")
        item_type = raw.strip()
        if not item_type:
            continue
        if item_type not in DEFAULT_TYPES:
            raise BadInput("unknown search type: %s" % item_type)
        if item_type not in selected:
            selected.append(item_type)
    return tuple(selected)


def _lower_text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).lower()


def _rank(
    needle: str,
    name: Any,
    description: Any,
    extra_values: Iterable[Any],
) -> Optional[int]:
    """Return the search rank, or None when none of the searchable text matches."""
    lowered_name = _lower_text(name)
    if lowered_name.startswith(needle):
        return 0
    if needle in lowered_name:
        return 1

    if needle in _lower_text(description):
        return 2
    for value in extra_values:
        if needle in _lower_text(value):
            return 2
    return None


def _views_by_workbook(
    db: Session,
    workbooks: Sequence[Workbook],
) -> Dict[int, List[str]]:
    """Load every view of all candidate workbooks with a single query."""
    if not workbooks:
        return {}

    workbook_ids = sorted(workbook.id for workbook in workbooks)
    rows = (
        db.query(WorkbookView.workbook_id, WorkbookView.name)
        .filter(WorkbookView.workbook_id.in_(workbook_ids))
        .all()
    )
    result: Dict[int, List[str]] = {}
    for workbook_id, name in rows:
        result.setdefault(workbook_id, []).append(name)
    return result


def _owner_names(db: Session, matches: Sequence[_Match]) -> Dict[int, str]:
    owner_ids = sorted({match.item.owner_id for match in matches})
    if not owner_ids:
        return {}

    rows = (
        db.query(User.id, User.display_name)
        .filter(User.id.in_(owner_ids))
        .all()
    )
    return {row[0]: row[1] or "" for row in rows}


def _project_paths(
    db: Session,
    site_id: int,
    matches: Sequence[_Match],
    visible_projects: Sequence[Project],
) -> Dict[int, str]:
    project_ids = {
        match.item.id
        if match.item_type == "project"
        else match.item.project_id
        for match in matches
    }
    projects_by_id = {project.id: project for project in visible_projects}

    missing_ids = sorted(
        project_id for project_id in project_ids if project_id not in projects_by_id
    )
    if missing_ids:
        rows = (
            db.query(Project)
            .filter(
                Project.site_id == site_id,
                Project.id.in_(missing_ids),
            )
            .all()
        )
        projects_by_id.update({project.id: project for project in rows})

    paths: Dict[int, str] = {}
    for project_id in sorted(project_ids):
        project = projects_by_id.get(project_id)
        paths[project_id] = (
            access.project_path(db, project) if project is not None else ""
        )
    return paths


def search(
    db: Session,
    cur: Any,
    q: str,
    types: Sequence[str] = DEFAULT_TYPES,
    limit: int = 100,
) -> List[Dict[str, Any]]:
    """Search readable content and visible projects using literal Python matching."""
    requested_types = _normalize_types(types)
    needle = (q or "").strip().lower()
    if not needle or not requested_types:
        return []

    site_id = cur.site.id
    workbooks: List[Workbook] = []
    datasources: List[DataSource] = []
    projects: List[Project] = []

    if "workbook" in requested_types:
        workbook_ids = access.readable_ids(db, cur.principal, "workbook")
        if workbook_ids:
            workbooks = (
                db.query(Workbook)
                .filter(
                    Workbook.site_id == site_id,
                    Workbook.id.in_(sorted(workbook_ids)),
                )
                .all()
            )

    if "datasource" in requested_types:
        datasource_ids = access.readable_ids(db, cur.principal, "datasource")
        if datasource_ids:
            datasources = (
                db.query(DataSource)
                .filter(
                    DataSource.site_id == site_id,
                    DataSource.id.in_(sorted(datasource_ids)),
                )
                .all()
            )

    if "project" in requested_types:
        project_ids = access.visible_project_ids(db, cur.principal)
        if project_ids:
            projects = (
                db.query(Project)
                .filter(
                    Project.site_id == site_id,
                    Project.id.in_(sorted(project_ids)),
                )
                .all()
            )

    views_by_workbook = _views_by_workbook(db, workbooks)
    matches: List[_Match] = []

    for workbook in workbooks:
        extra_values = list(workbook.tags or [])
        extra_values.extend(views_by_workbook.get(workbook.id, []))
        rank = _rank(
            needle,
            workbook.name,
            workbook.description,
            extra_values,
        )
        if rank is not None:
            matches.append(
                _Match(
                    rank=rank,
                    certified=None,
                    item_type="workbook",
                    item=workbook,
                )
            )

    for datasource in datasources:
        rank = _rank(
            needle,
            datasource.name,
            datasource.description,
            datasource.tags or [],
        )
        if rank is not None:
            matches.append(
                _Match(
                    rank=rank,
                    certified=bool(datasource.certified),
                    item_type="datasource",
                    item=datasource,
                )
            )

    for project in projects:
        rank = _rank(needle, project.name, project.description, ())
        if rank is not None:
            matches.append(
                _Match(
                    rank=rank,
                    certified=None,
                    item_type="project",
                    item=project,
                )
            )

    matches.sort(
        key=lambda match: (
            match.rank,
            not match.certified,
            _lower_text(match.item.name),
            match.item.id,
        )
    )
    if limit is not None:
        matches = matches[: max(0, int(limit))]
    if not matches:
        return []

    owner_names = _owner_names(db, matches)
    project_paths = _project_paths(db, site_id, matches, projects)

    results: List[Dict[str, Any]] = []
    for match in matches:
        item = match.item
        project_id = (
            item.id if match.item_type == "project" else item.project_id
        )
        thumbnail_path = _THUMBNAIL_PATHS.get(match.item_type)
        thumbnail_url = (
            "/api/server/%s/%d/thumbnail" % (thumbnail_path, item.id)
            if thumbnail_path is not None
            else None
        )
        results.append(
            {
                "type": match.item_type,
                "id": item.id,
                "name": item.name,
                "projectPath": project_paths.get(project_id, ""),
                "description": item.description or "",
                "certified": match.certified,
                "thumbnailUrl": thumbnail_url,
                "ownerName": owner_names.get(item.owner_id, ""),
            }
        )
    return results
