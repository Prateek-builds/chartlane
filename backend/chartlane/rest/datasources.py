# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST resources for published data sources and their connections."""
from typing import Any, Dict, List, Optional, Set

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import access, models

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


_FILTER_FIELDS: Dict[str, str] = {
    "name": "str",
    "tags": "list",
    "projectName": "str",
    "ownerName": "str",
    "createdAt": "date",
    "updatedAt": "date",
    "type": "str",
}

_SORT_FIELDS: Dict[str, str] = {
    "name": "str",
    "projectName": "str",
    "ownerName": "str",
    "createdAt": "date",
    "updatedAt": "date",
    "type": "str",
}


def _not_found() -> RestError:
    return RestError(404, "404000", "Not Found", "Datasource not found")


def _text(value: Any) -> str:
    """Return a safe scalar string without serializing nested connection data."""
    if value is None or isinstance(value, (dict, list, tuple, set)):
        return ""
    return str(value)


def _tags(item: models.DataSource) -> List[str]:
    raw_tags = item.tags
    if not isinstance(raw_tags, (list, tuple)):
        return []

    tags: List[str] = []
    for raw_tag in raw_tags:
        if isinstance(raw_tag, dict):
            label = raw_tag.get("label", raw_tag.get("name"))
        else:
            label = raw_tag
        if label is not None:
            tags.append(str(label))
    return tags


def _datasource_type(
    item: models.DataSource,
    content: Optional[Dict[str, Any]] = None,
) -> str:
    direct = _text(item.connection_type)
    if direct:
        return direct
    if not content:
        return ""

    candidates: List[Dict[str, Any]] = []
    raw_connection = content.get("connection")
    if isinstance(raw_connection, dict):
        candidates.append(raw_connection)
    elif isinstance(raw_connection, list):
        candidates.extend(
            connection
            for connection in raw_connection
            if isinstance(connection, dict)
        )
    candidates.append(content)

    for candidate in candidates:
        for key in ("type", "kind", "connectionType", "connection_type"):
            value = _text(candidate.get(key))
            if value:
                return value
    return ""


def _serialize_datasource(
    item: models.DataSource,
    project: Optional[models.Project],
    content: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    name = item.name or ""
    project_id = project.id if project is not None else item.project_id
    project_name = project.name if project is not None else ""

    return {
        "id": str(item.id),
        "name": name,
        "description": item.description or "",
        "contentUrl": name.replace(" ", ""),
        "type": _datasource_type(item, content),
        "isCertified": bool(item.certified),
        "certificationNote": item.certification_note or "",
        "createdAt": iso(item.created_at),
        "updatedAt": iso(item.updated_at),
        "project": {
            "id": str(project_id),
            "name": project_name or "",
        },
        "owner": {"id": str(item.owner_id)},
        "tags": {
            "tag": [{"label": tag} for tag in _tags(item)],
        },
    }


def _current_content(
    db: Session,
    item: models.DataSource,
) -> Dict[str, Any]:
    revision = (
        db.query(models.DataSourceRevision)
        .filter(
            models.DataSourceRevision.datasource_id == item.id,
            models.DataSourceRevision.number == item.current_revision,
        )
        .first()
    )
    if revision is not None and isinstance(revision.content, dict):
        return revision.content
    return {}


def _contents_for_missing_types(
    db: Session,
    items: List[models.DataSource],
) -> Dict[int, Dict[str, Any]]:
    """Load current content in one query when the denormalized type is empty."""
    wanted = {
        item.id: item.current_revision
        for item in items
        if not _text(item.connection_type)
    }
    if not wanted:
        return {}

    revisions = (
        db.query(models.DataSourceRevision)
        .filter(models.DataSourceRevision.datasource_id.in_(sorted(wanted)))
        .all()
    )
    contents: Dict[int, Dict[str, Any]] = {}
    for revision in revisions:
        if (
            wanted.get(revision.datasource_id) == revision.number
            and isinstance(revision.content, dict)
        ):
            contents[revision.datasource_id] = revision.content
    return contents


def _explicit_read_denials(
    db: Session,
    cur: Current,
    item_ids: List[int],
) -> Set[int]:
    """Return item ids with a Read denial applying directly to this principal."""
    if not item_ids:
        return set()

    rules = (
        db.query(models.PermissionRule)
        .filter(
            models.PermissionRule.site_id == cur.site.id,
            models.PermissionRule.scope == "datasource",
            models.PermissionRule.target_id.in_(item_ids),
            models.PermissionRule.capability == "Read",
        )
        .all()
    )
    group_ids = set(getattr(cur.principal, "group_ids", ()))
    denied: Set[int] = set()

    for rule in rules:
        if str(rule.mode).lower() != "deny":
            continue
        applies_to_user = (
            rule.grantee_type == "user"
            and rule.grantee_id == cur.user.id
        )
        applies_to_group = (
            rule.grantee_type == "group"
            and rule.grantee_id in group_ids
        )
        if applies_to_user or applies_to_group:
            denied.add(rule.target_id)
    return denied


def _readable_datasource_ids(db: Session, cur: Current) -> Set[int]:
    """Resolve readable ids through M7, including legacy project inheritance."""
    readable = set(access.readable_ids(db, cur.principal, "datasource"))
    if readable:
        return readable

    # Older M7 permission configurations keep inherited datasource grants only
    # on an unlocked project. In that configuration readable_ids can be empty
    # even though the project itself grants Read. Recover that inherited view
    # without ever overriding an explicit datasource-level Read denial.
    items = (
        db.query(models.DataSource)
        .filter(models.DataSource.site_id == cur.site.id)
        .order_by(models.DataSource.id)
        .all()
    )
    if not items:
        return readable

    project_ids = sorted({item.project_id for item in items})
    projects = (
        db.query(models.Project)
        .filter(
            models.Project.site_id == cur.site.id,
            models.Project.id.in_(project_ids),
        )
        .all()
    )
    projects_by_id = {project.id: project for project in projects}
    denied = _explicit_read_denials(
        db,
        cur,
        [item.id for item in items],
    )

    project_read: Dict[int, bool] = {}
    inherited: Set[int] = set(readable)
    for item in items:
        if item.id in denied:
            continue
        project = projects_by_id.get(item.project_id)
        if project is None:
            continue
        if (project.content_permissions or "managed_by_owner") != "managed_by_owner":
            continue

        if project.id not in project_read:
            project_read[project.id] = access.can(
                db,
                cur.principal,
                "project",
                project,
                "Read",
            )
        if project_read[project.id]:
            inherited.add(item.id)

    return inherited


def _readable_datasource(
    db: Session,
    cur: Current,
    site_id: str,
    datasource_id: str,
) -> models.DataSource:
    site_guard(cur, site_id)

    try:
        item_id = int(datasource_id)
    except (TypeError, ValueError):
        raise _not_found() from None
    if item_id < 1:
        raise _not_found()

    if item_id not in _readable_datasource_ids(db, cur):
        raise _not_found()

    item = (
        db.query(models.DataSource)
        .filter(
            models.DataSource.id == item_id,
            models.DataSource.site_id == cur.site.id,
        )
        .first()
    )
    if item is None:
        raise _not_found()
    return item


def _raw_connections(content: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = content.get("connection")
    if raw is None:
        raw = content.get("connections")

    # Also accept an already wrapped {"connection": [...]} value.
    if isinstance(raw, dict) and "connection" in raw:
        nested = raw.get("connection")
        if isinstance(nested, (dict, list)):
            raw = nested

    if isinstance(raw, dict):
        return [raw]
    if isinstance(raw, list):
        return [connection for connection in raw if isinstance(connection, dict)]
    return []


def _first_value(raw: Dict[str, Any], keys: List[str]) -> str:
    for key in keys:
        value = _text(raw.get(key))
        if value:
            return value
    return ""


def _serialize_connection(
    raw: Dict[str, Any],
    index: int,
    item: models.DataSource,
    content: Dict[str, Any],
) -> Dict[str, str]:
    # Only public connection attributes are copied. Passwords, tokens, file
    # paths, and arbitrary driver properties never leave the server.
    return {
        "id": _first_value(raw, ["id", "connectionId", "connection_id"])
        or str(index),
        "type": _first_value(
            raw, ["type", "kind", "connectionType", "connection_type"]
        )
        or _datasource_type(item, content),
        "serverAddress": _first_value(
            raw,
            [
                "serverAddress",
                "server_address",
                "host",
                "hostname",
                "server",
                "address",
            ],
        ),
        "serverPort": _first_value(
            raw, ["serverPort", "server_port", "port"]
        ),
        "userName": _first_value(
            raw, ["userName", "username", "user_name", "user"]
        ),
    }


@router.get("/sites/{site_id}/datasources")
def datasources(
    site_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter_text: Optional[str] = Query(None, alias="filter"),
    sort_text: Optional[str] = Query(None, alias="sort"),
    fields: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    """List readable data sources, with REST filtering, sorting, and paging."""
    site_guard(cur, site_id)
    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter_text, _FILTER_FIELDS)
    sorts = parse_sort(sort_text, _SORT_FIELDS)
    # The fields parameter is accepted for REST compatibility and ignored.

    readable = _readable_datasource_ids(db, cur)
    items: List[models.DataSource] = []
    if readable:
        items = (
            db.query(models.DataSource)
            .filter(
                models.DataSource.site_id == cur.site.id,
                models.DataSource.id.in_(sorted(readable)),
            )
            .order_by(models.DataSource.id)
            .all()
        )

    project_ids = sorted({item.project_id for item in items})
    owner_ids = sorted({item.owner_id for item in items})

    projects = []
    if project_ids:
        projects = (
            db.query(models.Project)
            .filter(
                models.Project.site_id == cur.site.id,
                models.Project.id.in_(project_ids),
            )
            .all()
        )
    users = []
    if owner_ids:
        users = (
            db.query(models.User)
            .filter(models.User.id.in_(owner_ids))
            .all()
        )

    projects_by_id = {project.id: project for project in projects}
    users_by_id = {user.id: user for user in users}
    contents = _contents_for_missing_types(db, items)

    rows: List[Dict[str, Any]] = []
    for item in items:
        project = projects_by_id.get(item.project_id)
        owner = users_by_id.get(item.owner_id)
        content = contents.get(item.id)
        rows.append(
            {
                "name": item.name or "",
                "tags": _tags(item),
                "projectName": project.name if project is not None else "",
                "ownerName": owner.username if owner is not None else "",
                "createdAt": item.created_at,
                "updatedAt": item.updated_at,
                "type": _datasource_type(item, content),
                "_resource": _serialize_datasource(item, project, content),
            }
        )

    page_rows, total = apply_query(rows, filters, sorts, size, number)
    resources = [row["_resource"] for row in page_rows]
    return paged(
        "datasources",
        "datasource",
        resources,
        total,
        size,
        number,
    )


@router.get("/sites/{site_id}/datasources/{datasource_id}")
def single(
    site_id: str,
    datasource_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    """Return one readable data source."""
    item = _readable_datasource(db, cur, site_id, datasource_id)
    project = (
        db.query(models.Project)
        .filter(
            models.Project.id == item.project_id,
            models.Project.site_id == cur.site.id,
        )
        .first()
    )
    content = _current_content(db, item)
    return {"datasource": _serialize_datasource(item, project, content)}


@router.get("/sites/{site_id}/datasources/{datasource_id}/connections")
def connections(
    site_id: str,
    datasource_id: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
) -> Dict[str, Any]:
    """Return public connection attributes from the current revision."""
    item = _readable_datasource(db, cur, site_id, datasource_id)
    content = _current_content(db, item)
    raw_connections = _raw_connections(content)
    serialized = [
        _serialize_connection(raw, index, item, content)
        for index, raw in enumerate(raw_connections, start=1)
    ]
    return {"connections": {"connection": serialized}}
