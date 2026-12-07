# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Site administration, including dependency-safe site deletion."""
import re
from typing import Any, Dict, List, Optional

from sqlalchemy import delete
from sqlalchemy.orm import Session

from . import access
from . import limits as site_limits
from .errors import BadInput, Conflict, NotFound
from .models import (
    AuthSession,
    Comment,
    CustomView,
    DataSource,
    DataSourceRevision,
    Favorite,
    Group,
    GroupUser,
    PermissionRule,
    Project,
    Site,
    SiteUser,
    UsageEvent,
    User,
    Workbook,
    WorkbookDataSource,
    WorkbookRevision,
    WorkbookView,
)


CONTENT_URL_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,49}$")
SITE_STATES = ("Active", "Suspended")
_UNSET = object()


def site_row(site: Site) -> Dict[str, Any]:
    """Return the API representation of a site."""
    return {
        "id": site.id,
        "name": site.name,
        "contentUrl": site.content_url,
        "state": site.state,
        "limits": site_limits.get_limits(site),
    }


def _clean_name(name: str) -> str:
    if not isinstance(name, str):
        raise BadInput("name must be a string")
    cleaned = name.strip()
    if not 1 <= len(cleaned) <= 255:
        raise BadInput("name must contain between 1 and 255 characters")
    return cleaned


def _clean_content_url(content_url: str) -> str:
    if not isinstance(content_url, str) or not CONTENT_URL_RE.fullmatch(
        content_url
    ):
        raise BadInput(
            "contentUrl must start with a lowercase letter or digit and "
            "contain only lowercase letters, digits, underscores, and hyphens"
        )
    return content_url


def get_site(db: Session, site_id: int) -> Site:
    """Load a site or raise the API's not-found error."""
    site = db.get(Site, site_id)
    if site is None:
        raise NotFound("Site not found")
    return site


def list_sites(db: Session) -> List[Dict[str, Any]]:
    """Return every site, sorted by name with ids breaking ties."""
    rows = db.query(Site).all()
    rows.sort(key=lambda site: (site.name, site.id))
    return [site_row(site) for site in rows]


def create_site(
    db: Session, name: str, content_url: str
) -> Dict[str, Any]:
    """Create a site and its built-in All Users group."""
    cleaned_name = _clean_name(name)
    cleaned_url = _clean_content_url(content_url)

    if (
        db.query(Site.id)
        .filter(Site.content_url == cleaned_url)
        .first()
        is not None
    ):
        raise Conflict("A site with that contentUrl already exists")
    if (
        db.query(Site.id)
        .filter(Site.name == cleaned_name)
        .first()
        is not None
    ):
        raise Conflict("A site with that name already exists")

    site = Site(
        name=cleaned_name,
        content_url=cleaned_url,
        state="Active",
        settings={},
    )
    db.add(site)
    db.flush()
    access.ensure_all_users_group(db, site.id)
    from chartlane.jobs.default_schedules import seed_default_schedules

    seed_default_schedules(db, site)
    for administrator in (
        db.query(User).filter(User.server_admin.is_(True)).all()
    ):
        db.add(
            SiteUser(
                site_id=site.id,
                user_id=administrator.id,
                site_role="ServerAdministrator",
            )
        )
    db.flush()
    return site_row(site)


def update_site(
    db: Session,
    site_id: int,
    name: Optional[str] = None,
    state: Optional[str] = None,
    limits: Any = _UNSET,
) -> Dict[str, Any]:
    """Update the mutable fields and limits of a site."""
    site = get_site(db, site_id)

    cleaned_name: Optional[str] = None
    if name is not None:
        cleaned_name = _clean_name(name)
    if state is not None and state not in SITE_STATES:
        raise BadInput("state must be 'Active' or 'Suspended'")

    normalized_limits: Optional[Dict[str, Optional[int]]] = None
    if limits is not _UNSET:
        normalized_limits = site_limits.normalize_limits(limits)

    if cleaned_name is not None and cleaned_name != site.name:
        if (
            db.query(Site.id)
            .filter(Site.name == cleaned_name, Site.id != site_id)
            .first()
            is not None
        ):
            raise Conflict("A site with that name already exists")

    if cleaned_name is not None:
        site.name = cleaned_name
    if state is not None:
        site.state = state
    if normalized_limits is not None:
        settings = dict(site.settings or {})
        settings["limits"] = normalized_limits
        site.settings = settings

    db.flush()
    return site_row(site)


def delete_site(db: Session, site_id: int) -> None:
    """Delete a non-default site and all of its site-scoped data.

    Users are deliberately retained. The explicit delete statements keep the
    operation portable and ensure that children are removed before their
    parents, including nested projects.
    """
    site = get_site(db, site_id)
    if site.content_url == "default":
        raise Conflict("The default site cannot be deleted")
    if db.query(Site.id).count() <= 1:
        raise Conflict("The last site cannot be deleted")

    workbook_ids = [
        row[0]
        for row in db.query(Workbook.id)
        .filter(Workbook.site_id == site_id)
        .all()
    ]
    datasource_ids = [
        row[0]
        for row in db.query(DataSource.id)
        .filter(DataSource.site_id == site_id)
        .all()
    ]
    group_ids = [
        row[0] for row in db.query(Group.id).filter(Group.site_id == site_id).all()
    ]

    project_parents: Dict[int, Optional[int]] = {}
    for project_id, parent_id in (
        db.query(Project.id, Project.parent_id)
        .filter(Project.site_id == site_id)
        .all()
    ):
        project_parents[project_id] = parent_id

    db.execute(delete(AuthSession).where(AuthSession.site_id == site_id))
    db.execute(delete(UsageEvent).where(UsageEvent.site_id == site_id))
    db.execute(delete(Favorite).where(Favorite.site_id == site_id))
    db.execute(
        delete(PermissionRule).where(PermissionRule.site_id == site_id)
    )

    if workbook_ids:
        db.execute(
            delete(Comment).where(Comment.workbook_id.in_(workbook_ids))
        )
        db.execute(
            delete(CustomView).where(
                CustomView.workbook_id.in_(workbook_ids)
            )
        )
        db.execute(
            delete(WorkbookDataSource).where(
                WorkbookDataSource.workbook_id.in_(workbook_ids)
            )
        )
        db.execute(
            delete(WorkbookView).where(
                WorkbookView.workbook_id.in_(workbook_ids)
            )
        )
        db.execute(
            delete(WorkbookRevision).where(
                WorkbookRevision.workbook_id.in_(workbook_ids)
            )
        )

    db.execute(delete(Workbook).where(Workbook.site_id == site_id))

    if datasource_ids:
        db.execute(
            delete(DataSourceRevision).where(
                DataSourceRevision.datasource_id.in_(datasource_ids)
            )
        )
    db.execute(delete(DataSource).where(DataSource.site_id == site_id))

    def project_depth(project_id: int) -> int:
        depth = 0
        seen = {project_id}
        parent_id = project_parents.get(project_id)
        while (
            parent_id is not None
            and parent_id in project_parents
            and parent_id not in seen
        ):
            seen.add(parent_id)
            depth += 1
            parent_id = project_parents[parent_id]
        return depth

    ordered_project_ids = sorted(
        project_parents,
        key=lambda project_id: (-project_depth(project_id), project_id),
    )
    for project_id in ordered_project_ids:
        db.execute(delete(Project).where(Project.id == project_id))

    if group_ids:
        db.execute(
            delete(GroupUser).where(GroupUser.group_id.in_(group_ids))
        )
    db.execute(delete(Group).where(Group.site_id == site_id))
    db.execute(delete(SiteUser).where(SiteUser.site_id == site_id))
    db.execute(delete(Site).where(Site.id == site_id))
    db.flush()
