# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from .access_base import *  # noqa
from dataclasses import dataclass
from typing import Dict, FrozenSet, Iterable, List, Sequence, Set, Tuple

from sqlalchemy.orm import Session

from .access_base import ancestors, load_projects, load_rules, root_of
from .capabilities import PUBLISH_ROLES, can_lead
from .models import DataSource, Project, Workbook
from .permissions import Rule, effective_capabilities, resolve_rules


_RULE_SCOPES = (
    "project",
    "default_workbook",
    "default_datasource",
    "workbook",
    "datasource",
)
_CONTENT_TYPES = ("workbook", "datasource")
_RuleMap = Dict[Tuple[str, int], List[Rule]]


@dataclass(frozen=True)
class _ProjectState:
    """Cached permission root and leadership for one project."""

    root: Project
    locked: bool
    leader: bool


def _build_leader_cache(
    principal: Principal,
    projects: Dict[int, Project],
    rules: _RuleMap,
) -> Dict[int, _ProjectState]:
    """Compute permission roots and project leadership without further queries."""
    roots: Dict[int, Tuple[Project, bool]] = {
        project_id: root_of(projects, project_id)
        for project_id in projects
    }
    cache: Dict[int, _ProjectState] = {}
    leader_by_source: Dict[int, bool] = {}
    leadership_allowed = can_lead(principal.site_role)

    for project_id, project in projects.items():
        root, locked = roots[project_id]
        leader = False

        if leadership_allowed:
            chain = [project] + ancestors(projects, project_id)
            for candidate in chain:
                # A candidate's project rules come from its own permission root.
                source, _ = roots[candidate.id]
                source_id = source.id
                if source_id not in leader_by_source:
                    resolved = resolve_rules(
                        rules.get(("project", source_id), []),
                        principal.user_id,
                        principal.group_ids,
                    )
                    leader_by_source[source_id] = (
                        resolved.get("ProjectLeader") is True
                    )
                if leader_by_source[source_id]:
                    leader = True
                    break

        cache[project_id] = _ProjectState(
            root=root,
            locked=locked,
            leader=leader,
        )

    return cache


def _item_caps(
    principal: Principal,
    item_type: str,
    owner_id: int,
    project_id: int,
    projects: Dict[int, Project],
    rules: Sequence[Rule],
    leader_cache: Dict[int, _ProjectState],
) -> FrozenSet[str]:
    """Evaluate one item entirely in memory through the pure permission engine."""
    if project_id not in projects:
        return frozenset()

    state = leader_cache[project_id]
    is_owner = owner_id == principal.user_id

    # Project owners hold the project ceiling, including ProjectLeader. Content
    # ownership must not take this branch: in a locked project it still excludes
    # ChangePermissions unless the user is an actual leader or an admin.
    leader = state.leader or (item_type == "project" and is_owner)

    return effective_capabilities(
        item_type,
        site_role=principal.site_role,
        user_id=principal.user_id,
        group_ids=principal.group_ids,
        rules=rules,
        is_owner=is_owner,
        is_leader=leader,
        locked=state.locked,
    )


def _rules_for_item(
    item_type: str,
    item_id: int,
    state: _ProjectState,
    rules: _RuleMap,
) -> Sequence[Rule]:
    """Select the stored rules that apply to an item from the preloaded map."""
    if item_type == "project":
        key = ("project", state.root.id)
    elif state.locked:
        key = ("default_" + item_type, state.root.id)
    else:
        key = (item_type, item_id)
    return rules.get(key, [])


def is_leader(db: Session, principal: Principal, project: Project) -> bool:
    """Return whether the principal leads this project or any of its ancestors."""
    if project.site_id != principal.site_id:
        return False

    projects = load_projects(db, principal.site_id)
    if project.id not in projects:
        return False

    rules = load_rules(db, principal.site_id, ("project",))
    leader_cache = _build_leader_cache(principal, projects, rules)
    return leader_cache[project.id].leader


def capabilities(
    db: Session,
    principal: Principal,
    item_type: str,
    item,
) -> FrozenSet[str]:
    """Return the principal's effective capabilities on a project or content item."""
    if item.site_id != principal.site_id:
        return frozenset()
    if item_type not in ("project", "workbook", "datasource"):
        raise ValueError("Unknown item type: %s" % item_type)

    projects = load_projects(db, principal.site_id)
    rules = load_rules(db, principal.site_id, _RULE_SCOPES)
    leader_cache = _build_leader_cache(principal, projects, rules)

    project_id = item.id if item_type == "project" else item.project_id
    if project_id not in projects:
        return frozenset()

    state = leader_cache[project_id]
    selected_rules = _rules_for_item(item_type, item.id, state, rules)
    return _item_caps(
        principal,
        item_type,
        item.owner_id,
        project_id,
        projects,
        selected_rules,
        leader_cache,
    )


def can(
    db: Session,
    principal: Principal,
    item_type: str,
    item,
    capability: str,
) -> bool:
    """Return whether the principal holds one capability on an item."""
    return capability in capabilities(db, principal, item_type, item)


def can_publish_into(
    db: Session,
    principal: Principal,
    project: Project,
) -> bool:
    """Return whether the principal may publish new content into a project."""
    if principal.site_role not in PUBLISH_ROLES:
        return False
    return "Write" in capabilities(db, principal, "project", project)


def _select_item_rows(
    db: Session,
    site_id: int,
    item_type: str,
) -> List[Tuple[int, int, int]]:
    """Select only the columns needed for in-memory capability evaluation."""
    model = Workbook if item_type == "workbook" else DataSource
    rows = (
        db.query(model.id, model.project_id, model.owner_id)
        .filter(model.site_id == site_id)
        .order_by(model.id)
        .all()
    )
    return [(row[0], row[1], row[2]) for row in rows]


def _readable_items(
    principal: Principal,
    item_type: str,
    rows: Iterable[Tuple[int, int, int]],
    projects: Dict[int, Project],
    rules: _RuleMap,
    leader_cache: Dict[int, _ProjectState],
) -> Set[Tuple[int, int]]:
    """Return readable (item id, direct project id) pairs."""
    readable: Set[Tuple[int, int]] = set()

    for item_id, project_id, owner_id in rows:
        state = leader_cache.get(project_id)
        if state is None:
            continue
        selected_rules = _rules_for_item(item_type, item_id, state, rules)
        caps = _item_caps(
            principal,
            item_type,
            owner_id,
            project_id,
            projects,
            selected_rules,
            leader_cache,
        )
        if "Read" in caps:
            readable.add((item_id, project_id))

    return readable


def visible_project_ids(db: Session, principal: Principal) -> Set[int]:
    """Return visible projects, including ancestors of visible projects."""
    projects = load_projects(db, principal.site_id)
    rules = load_rules(db, principal.site_id, _RULE_SCOPES)
    leader_cache = _build_leader_cache(principal, projects, rules)
    visible: Set[int] = set()

    for project_id, project in projects.items():
        state = leader_cache[project_id]
        selected_rules = _rules_for_item("project", project_id, state, rules)
        caps = _item_caps(
            principal,
            "project",
            project.owner_id,
            project_id,
            projects,
            selected_rules,
            leader_cache,
        )
        if "Read" in caps or state.leader:
            visible.add(project_id)

    # Only content directly inside a project contributes visibility. Ancestors
    # are added below, which also makes the containing branch navigable.
    for item_type in _CONTENT_TYPES:
        rows = _select_item_rows(db, principal.site_id, item_type)
        readable = _readable_items(
            principal,
            item_type,
            rows,
            projects,
            rules,
            leader_cache,
        )
        for _, project_id in readable:
            visible.add(project_id)

    for project_id in list(visible):
        for ancestor in ancestors(projects, project_id):
            visible.add(ancestor.id)

    return visible


def readable_ids(
    db: Session,
    principal: Principal,
    item_type: str,
) -> Set[int]:
    """Return ids of the site's workbooks or data sources readable by the principal."""
    if item_type not in _CONTENT_TYPES:
        raise ValueError("readable_ids supports workbooks and datasources only")

    projects = load_projects(db, principal.site_id)
    rules = load_rules(db, principal.site_id, _RULE_SCOPES)
    leader_cache = _build_leader_cache(principal, projects, rules)
    rows = _select_item_rows(db, principal.site_id, item_type)
    readable = _readable_items(
        principal,
        item_type,
        rows,
        projects,
        rules,
        leader_cache,
    )
    return {item_id for item_id, _ in readable}
