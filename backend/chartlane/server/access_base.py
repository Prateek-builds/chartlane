# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Principals, permission-rule storage, and project permission sources."""

from dataclasses import dataclass
from typing import Dict, FrozenSet, Iterable, List, Optional, Sequence, Tuple

from sqlalchemy.orm import Session

from .models import Group, GroupUser, PermissionRule, Project, SiteUser, User
from .permissions import Rule

__all__ = [
    "Principal",
    "ALL_USERS",
    "ensure_all_users_group",
    "principal_for",
    "get_rules",
    "set_rules",
    "permission_source",
    "project_rules",
    "item_rules",
    "copy_default_rules",
    "project_path",
    "descendants",
]


@dataclass(frozen=True)
class Principal:
    user_id: int
    site_id: int
    site_role: str
    group_ids: FrozenSet[int]
    server_admin: bool = False


ALL_USERS = "All Users"


def ensure_all_users_group(db: Session, site_id: int) -> Group:
    """Return the site's built-in group, creating it if necessary."""
    group = (
        db.query(Group)
        .filter(
            Group.site_id == site_id,
            Group.name == ALL_USERS,
            Group.domain == "local",
        )
        .one_or_none()
    )
    if group is not None:
        return group

    group = Group(
        site_id=site_id,
        name=ALL_USERS,
        domain="local",
        source="local",
    )
    db.add(group)
    db.flush()
    return group


def principal_for(db: Session, user: User, site_id: int) -> Optional[Principal]:
    """Build a user's principal for one site, or return None if unlicensed."""
    if user.server_admin:
        site_role = "ServerAdministrator"
    else:
        membership = (
            db.query(SiteUser)
            .filter(SiteUser.site_id == site_id, SiteUser.user_id == user.id)
            .one_or_none()
        )
        if membership is None or membership.site_role == "Unlicensed":
            return None
        site_role = membership.site_role

    rows = (
        db.query(GroupUser.group_id)
        .join(Group, Group.id == GroupUser.group_id)
        .filter(GroupUser.user_id == user.id, Group.site_id == site_id)
        .all()
    )
    group_ids = {row[0] for row in rows}
    group_ids.add(ensure_all_users_group(db, site_id).id)
    return Principal(
        user_id=user.id,
        site_id=site_id,
        site_role=site_role,
        group_ids=frozenset(group_ids),
        server_admin=bool(user.server_admin),
    )


def _to_rule(row: PermissionRule) -> Rule:
    return Rule(
        grantee_type=row.grantee_type,
        grantee_id=row.grantee_id,
        capability=row.capability,
        mode=row.mode,
    )


def get_rules(db: Session, scope: str, target_id: int) -> List[Rule]:
    """Return the stored rules for one permission target."""
    rows = (
        db.query(PermissionRule)
        .filter(
            PermissionRule.scope == scope,
            PermissionRule.target_id == target_id,
        )
        .order_by(PermissionRule.id)
        .all()
    )
    return [_to_rule(row) for row in rows]


def set_rules(
    db: Session,
    site_id: int,
    scope: str,
    target_id: int,
    rules: Sequence[Rule],
) -> None:
    """Replace one target's rules, collapsing duplicates with the last winning."""
    db.query(PermissionRule).filter(
        PermissionRule.scope == scope,
        PermissionRule.target_id == target_id,
    ).delete(synchronize_session=False)

    unique: Dict[Tuple[str, int, str], Rule] = {}
    for rule in rules:
        key = (rule.grantee_type, rule.grantee_id, rule.capability)
        unique[key] = rule

    db.add_all(
        [
            PermissionRule(
                site_id=site_id,
                scope=scope,
                target_id=target_id,
                grantee_type=rule.grantee_type,
                grantee_id=rule.grantee_id,
                capability=rule.capability,
                mode=rule.mode,
            )
            for rule in unique.values()
        ]
    )
    db.flush()


def load_projects(db: Session, site_id: int) -> Dict[int, Project]:
    """Load all projects of a site in one query."""
    rows = (
        db.query(Project)
        .filter(Project.site_id == site_id)
        .order_by(Project.id)
        .all()
    )
    return {project.id: project for project in rows}


def ancestors(
    projects: Dict[int, Project], project_id: int
) -> List[Project]:
    """Return ancestors from the nearest parent to the topmost ancestor."""
    result: List[Project] = []
    seen = {project_id}
    current = projects.get(project_id)
    while current is not None and current.parent_id is not None:
        parent_id = current.parent_id
        if parent_id in seen:
            break
        parent = projects.get(parent_id)
        if parent is None:
            break
        result.append(parent)
        seen.add(parent_id)
        current = parent
    return result


def root_of(
    projects: Dict[int, Project], project_id: int
) -> Tuple[Project, bool]:
    """Return the permission-root project and whether its permissions are locked."""
    project = projects[project_id]
    chain = [project] + ancestors(projects, project_id)
    locked_roots = [
        candidate
        for candidate in chain
        if candidate.content_permissions == "locked_to_project"
    ]
    if locked_roots:
        return locked_roots[-1], True
    return project, project.content_permissions == "locked_to_project_without_nested"


def permission_source(db: Session, project: Project) -> Tuple[Project, bool]:
    projects = load_projects(db, project.site_id)
    return root_of(projects, project.id)


def project_rules(db: Session, project: Project) -> List[Rule]:
    source, _ = permission_source(db, project)
    return get_rules(db, "project", source.id)


def item_rules(db: Session, item_type: str, item) -> List[Rule]:
    """Return an item's effective stored rules, honouring project locking."""
    projects = load_projects(db, item.site_id)
    source, locked = root_of(projects, item.project_id)
    if locked:
        return get_rules(db, "default_" + item_type, source.id)
    return get_rules(db, item_type, item.id)


def copy_default_rules(
    db: Session, project: Project, item_type: str, item
) -> None:
    """Copy a customisable project's default template onto an item."""
    source, locked = permission_source(db, project)
    if locked:
        return
    template = get_rules(db, "default_" + item_type, source.id)
    set_rules(db, item.site_id, item_type, item.id, template)


def project_path(db: Session, project: Project) -> str:
    projects = load_projects(db, project.site_id)
    chain = [projects[project.id]] + ancestors(projects, project.id)
    return " / ".join(part.name for part in reversed(chain))


def descendants(db: Session, project: Project) -> List[Project]:
    """Return all strict descendants in deterministic depth-first order."""
    projects = load_projects(db, project.site_id)
    children: Dict[Optional[int], List[Project]] = {}
    for candidate in projects.values():
        children.setdefault(candidate.parent_id, []).append(candidate)

    result: List[Project] = []
    seen = {project.id}
    stack = list(reversed(children.get(project.id, [])))
    while stack:
        child = stack.pop()
        if child.id in seen:
            continue
        seen.add(child.id)
        result.append(child)
        stack.extend(reversed(children.get(child.id, [])))
    return result


def load_rules(
    db: Session, site_id: int, scopes: Iterable[str]
) -> Dict[Tuple[str, int], List[Rule]]:
    """Load and group all rules for the given site and scopes in one query."""
    rows = (
        db.query(PermissionRule)
        .filter(
            PermissionRule.site_id == site_id,
            PermissionRule.scope.in_(tuple(scopes)),
        )
        .order_by(PermissionRule.id)
        .all()
    )
    grouped: Dict[Tuple[str, int], List[Rule]] = {}
    for row in rows:
        grouped.setdefault((row.scope, row.target_id), []).append(_to_rule(row))
    return grouped
