# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Repository access and shared authentication for the metadata APIs."""

from typing import Optional, Any, Dict, List, Tuple

from fastapi import Depends, Request
from sqlalchemy import and_
from sqlalchemy.exc import OperationalError, TimeoutError as PoolTimeoutError
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db
from chartlane.metadata.extract import WorkbookMeta, analyze_workbook
from chartlane.server import access, models, security
from chartlane.server.config import get_settings
from chartlane.server.errors import ServiceUnavailable, Unauthorized


def _current_from_tableau_token(db: Session, token: str) -> Current:
    """Resolve an X-Tableau-Auth token using the normal server session rules."""
    try:
        token = token.strip()
        if not token:
            raise ValueError("missing token")

        verified = security.verify_token(db, token, get_settings())
        if verified is None:
            raise ValueError("invalid token")
        user, site_id, auth_session = verified

        site = db.get(models.Site, site_id)
        if site is None:
            raise ValueError("unknown site")
        principal = access.principal_for(db, user, site_id)
        if principal is None:
            raise ValueError("no principal")
    except ServiceUnavailable:
        raise
    except (OperationalError, PoolTimeoutError) as exc:
        raise ServiceUnavailable(security.DB_BUSY_MESSAGE) from exc
    except Exception:
        raise Unauthorized("Not signed in") from None

    return Current(
        user=user,
        site=site,
        principal=principal,
        session=auth_session,
    )


def any_current(
    request: Request,
    db: Session = Depends(get_db),
) -> Current:
    """Accept a web session, a Bearer token, or an X-Tableau-Auth token.

    An explicitly supplied X-Tableau-Auth header takes precedence over other
    credentials. Otherwise authentication is delegated to M7's dependency so
    cookie and Bearer handling remain identical to the server API.
    """
    tableau_token = request.headers.get("X-Tableau-Auth")
    if tableau_token is not None:
        return _current_from_tableau_token(db, tableau_token)
    return current(request, db)


def _content_dict(content: Any) -> Dict[str, Any]:
    return content if isinstance(content, dict) else {}


def load_estate(
    db: Session,
    cur: Current,
) -> Tuple[List[WorkbookMeta], List[Dict[str, Any]]]:
    """Load the metadata visible to the signed-in principal.

    Workbooks and published data sources are filtered through M7's permission
    service before their rows are read. Only each item's current revision is
    loaded, and no state is retained beyond the calling request.
    """
    site_id = cur.site.id

    # M7's access service uses the singular content-type names.
    workbook_ids = access.readable_ids(db, cur.principal, "workbook")
    workbook_rows = []
    if workbook_ids:
        workbook_rows = (
            db.query(models.Workbook, models.WorkbookRevision.content)
            .outerjoin(
                models.WorkbookRevision,
                and_(
                    models.WorkbookRevision.workbook_id == models.Workbook.id,
                    models.WorkbookRevision.number
                    == models.Workbook.current_revision,
                ),
            )
            .filter(
                models.Workbook.site_id == site_id,
                models.Workbook.id.in_(workbook_ids),
            )
            .order_by(models.Workbook.id)
            .all()
        )

    metas: List[WorkbookMeta] = []
    for workbook, content in workbook_rows:
        metas.append(
            analyze_workbook(
                _content_dict(content),
                workbook_id=workbook.id,
                name=workbook.name,
            )
        )

    datasource_ids = access.readable_ids(db, cur.principal, "datasource")
    datasource_rows = []
    if datasource_ids:
        datasource_rows = (
            db.query(models.DataSource, models.DataSourceRevision.content)
            .outerjoin(
                models.DataSourceRevision,
                and_(
                    models.DataSourceRevision.datasource_id
                    == models.DataSource.id,
                    models.DataSourceRevision.number
                    == models.DataSource.current_revision,
                ),
            )
            .filter(
                models.DataSource.site_id == site_id,
                models.DataSource.id.in_(datasource_ids),
            )
            .order_by(models.DataSource.id)
            .all()
        )

    datasources: List[Dict[str, Any]] = []
    for datasource, content in datasource_rows:
        datasources.append(
            {
                "id": datasource.id,
                "name": datasource.name,
                "content": _content_dict(content),
            }
        )

    return metas, datasources


__all__ = ["any_current", "load_estate", "load_item_info"]


def _has_extract(content: Any) -> bool:
    """Return whether a datasource revision content describes an extract (flat, nested or imported form)."""
    from chartlane.metadata.published_content import has_extracts

    if has_extracts(content):
        return True
    data = _content_dict(content)
    if data.get("mode") == "extract":
        return True
    extract = data.get("extract")
    return isinstance(extract, dict) and extract.get("enabled") is True


def _last_refresh(datasource_id: int) -> Optional[str]:
    """Finish time of the newest successful extract run of a published data source, from the extract store."""
    try:
        from chartlane.jobs import stores

        store = stores.get_extract_store()
        runs = [r for r in store.runs(stores.extract_key(datasource_id)) if r.status == "success"]
    except Exception:
        return None
    if not runs:
        return None
    last = runs[-1].finished
    return last.isoformat() if hasattr(last, "isoformat") else (str(last) if last else None)


def _workbook_has_extracts(content: Any) -> bool:
    """Return whether any datasource embedded in a workbook uses an extract."""
    datasources = _content_dict(content).get("datasources")
    if not isinstance(datasources, list):
        return False
    return any(
        _has_extract(datasource)
        for datasource in datasources
        if isinstance(datasource, dict)
    )


def load_item_info(db, cur):
    """Load repository facts for each workbook and datasource readable by cur."""
    site_id = cur.site.id
    result = {"workbook": {}, "datasource": {}}

    workbook_ids = access.readable_ids(db, cur.principal, "workbook")
    workbook_rows = []
    if workbook_ids:
        workbook_rows = (
            db.query(
                models.Workbook,
                models.Project,
                models.User,
                models.WorkbookRevision.content,
            )
            .join(models.Project, models.Project.id == models.Workbook.project_id)
            .join(models.User, models.User.id == models.Workbook.owner_id)
            .outerjoin(
                models.WorkbookRevision,
                and_(
                    models.WorkbookRevision.workbook_id == models.Workbook.id,
                    models.WorkbookRevision.number
                    == models.Workbook.current_revision,
                ),
            )
            .filter(
                models.Workbook.site_id == site_id,
                models.Workbook.id.in_(workbook_ids),
            )
            .order_by(models.Workbook.id)
            .all()
        )

    for workbook, project, owner, content in workbook_rows:
        result["workbook"][workbook.id] = {
            "luid": str(workbook.id),
            "projectName": project.name,
            "projectLuid": str(project.id),
            "owner": {
                "luid": str(owner.id),
                "username": owner.username,
                "name": owner.display_name,
            },
            "createdAt": workbook.created_at.isoformat(),
            "updatedAt": workbook.updated_at.isoformat(),
            "tags": list(workbook.tags or []),
            "hasExtracts": _workbook_has_extracts(content),
        }

    datasource_ids = access.readable_ids(db, cur.principal, "datasource")
    datasource_rows = []
    if datasource_ids:
        datasource_rows = (
            db.query(
                models.DataSource,
                models.Project,
                models.User,
                models.DataSourceRevision.content,
            )
            .join(models.Project, models.Project.id == models.DataSource.project_id)
            .join(models.User, models.User.id == models.DataSource.owner_id)
            .outerjoin(
                models.DataSourceRevision,
                and_(
                    models.DataSourceRevision.datasource_id
                    == models.DataSource.id,
                    models.DataSourceRevision.number
                    == models.DataSource.current_revision,
                ),
            )
            .filter(
                models.DataSource.site_id == site_id,
                models.DataSource.id.in_(datasource_ids),
            )
            .order_by(models.DataSource.id)
            .all()
        )

    for datasource, project, owner, content in datasource_rows:
        result["datasource"][datasource.id] = {
            "luid": str(datasource.id),
            "projectName": project.name,
            "projectLuid": str(project.id),
            "owner": {
                "luid": str(owner.id),
                "username": owner.username,
                "name": owner.display_name,
            },
            "createdAt": datasource.created_at.isoformat(),
            "updatedAt": datasource.updated_at.isoformat(),
            "tags": list(datasource.tags or []),
            "isCertified": bool(datasource.certified),
            "hasExtracts": _has_extract(content),
            "extractLastRefreshTime": _last_refresh(datasource.id),
        }

    return result
