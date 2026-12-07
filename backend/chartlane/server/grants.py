# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Permission inspection and editing services for projects and content."""
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from sqlalchemy.orm import Session

from . import access, events, models
from .capabilities import CAPS_BY_TYPE
from .errors import BadInput, Conflict, Forbidden, NotFound
from .permissions import Rule


_ITEM_MODELS = {
    "project": models.Project,
    "workbook": models.Workbook,
    "datasource": models.DataSource,
}
_CONTENT_TYPES = ("workbook", "datasource")


def _not_found_detail(item_type: str) -> str:
    return {
        "project": "Project not found",
        "workbook": "Workbook not found",
        "datasource": "Data source not found",
    }[item_type]


def _required_capability(item_type: str) -> str:
    return "ProjectLeader" if item_type == "project" else "ChangePermissions"


def _default_scope(content_type: str) -> str:
    if content_type not in _CONTENT_TYPES:
        raise ValueError("Unknown default permission type: %s" % content_type)
    return "default_" + content_type


def _load_item(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
) -> Any:
    """Load an item in the current site and enforce its read visibility."""
    if item_type not in _ITEM_MODELS:
        raise ValueError("Unknown item type: %s" % item_type)

    model = _ITEM_MODELS[item_type]
    item = (
        db.query(model)
        .filter(model.id == item_id, model.site_id == cur.site.id)
        .one_or_none()
    )
    if item is None:
        raise NotFound(_not_found_detail(item_type))

    if item_type == "project":
        if item.id not in access.visible_project_ids(db, cur.principal):
            raise NotFound(_not_found_detail(item_type))
    elif "Read" not in access.capabilities(
        db, cur.principal, item_type, item
    ):
        raise NotFound(_not_found_detail(item_type))

    return item


def _content_project(
    db: Session,
    cur: Any,
    item_type: str,
    item: Any,
) -> models.Project:
    project = (
        db.query(models.Project)
        .filter(
            models.Project.id == item.project_id,
            models.Project.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if project is None:
        raise NotFound(_not_found_detail(item_type))
    return project


def _item_permission_state(
    db: Session,
    cur: Any,
    item_type: str,
    item: Any,
) -> Tuple[models.Project, bool, List[Rule]]:
    """Return the permission root, API locked flag, and displayed rules."""
    if item_type == "project":
        root, _ = access.permission_source(db, item)
        # A locked root remains editable at the root itself. A nested project
        # inheriting that root's rules is read-only.
        locked = root.id != item.id
        return root, locked, access.project_rules(db, item)

    project = _content_project(db, cur, item_type, item)
    root, locked = access.permission_source(db, project)
    return root, locked, access.item_rules(db, item_type, item)


def _serialize_rules(
    db: Session,
    site_id: int,
    rules: Sequence[Rule],
) -> List[Dict[str, Any]]:
    """Group rules by grantee and add API grantee names."""
    grouped: Dict[Tuple[str, int], Dict[str, str]] = {}
    for rule in rules:
        capabilities = grouped.setdefault(
            (rule.grantee_type, rule.grantee_id), {}
        )
        capabilities[rule.capability] = rule.mode

    user_ids = {
        grantee_id
        for grantee_type, grantee_id in grouped
        if grantee_type == "user"
    }
    group_ids = {
        grantee_id
        for grantee_type, grantee_id in grouped
        if grantee_type == "group"
    }

    users: Dict[int, models.User] = {}
    if user_ids:
        users = {
            user.id: user
            for user in db.query(models.User)
            .filter(models.User.id.in_(tuple(user_ids)))
            .all()
        }

    groups: Dict[int, models.Group] = {}
    if group_ids:
        groups = {
            group.id: group
            for group in db.query(models.Group)
            .filter(
                models.Group.site_id == site_id,
                models.Group.id.in_(tuple(group_ids)),
            )
            .all()
        }

    result: List[Dict[str, Any]] = []
    for (grantee_type, grantee_id), capabilities in grouped.items():
        if grantee_type == "user":
            user = users.get(grantee_id)
            grantee_name = user.username if user is not None else ""
        elif grantee_type == "group":
            group = groups.get(grantee_id)
            grantee_name = group.name if group is not None else ""
        else:
            grantee_name = ""

        result.append(
            {
                "granteeType": grantee_type,
                "granteeId": grantee_id,
                "granteeName": grantee_name,
                "capabilities": {
                    capability: capabilities[capability]
                    for capability in sorted(capabilities)
                },
            }
        )

    result.sort(
        key=lambda row: (
            row["granteeType"],
            row["granteeName"],
            row["granteeId"],
        )
    )
    return result


def _item_payload(
    db: Session,
    cur: Any,
    item_type: str,
    item: Any,
) -> Dict[str, Any]:
    root, locked, rules = _item_permission_state(db, cur, item_type, item)
    capabilities = access.capabilities(db, cur.principal, item_type, item)
    return {
        "locked": locked,
        "source": (
            {"type": "project", "id": root.id} if locked else None
        ),
        "editable": (
            not locked and _required_capability(item_type) in capabilities
        ),
        "rules": _serialize_rules(db, cur.site.id, rules),
    }


def _default_payload(
    db: Session,
    cur: Any,
    project: models.Project,
    content_type: str,
) -> Dict[str, Any]:
    scope = _default_scope(content_type)
    root, _ = access.permission_source(db, project)
    locked = root.id != project.id
    rules = access.get_rules(db, scope, root.id)
    capabilities = access.capabilities(db, cur.principal, "project", project)
    return {
        "locked": locked,
        "source": (
            {"type": "project", "id": root.id} if locked else None
        ),
        "editable": not locked and "ProjectLeader" in capabilities,
        "rules": _serialize_rules(db, cur.site.id, rules),
    }


def _require_editor(
    db: Session,
    cur: Any,
    item_type: str,
    item: Any,
) -> None:
    capabilities = access.capabilities(db, cur.principal, item_type, item)
    if _required_capability(item_type) in capabilities:
        return
    if item_type == "project":
        raise Forbidden("Project leader permission required")
    raise Forbidden("ChangePermissions permission required")


def _require_grantee(
    db: Session,
    site_id: int,
    grantee_type: str,
    grantee_id: int,
) -> None:
    if grantee_type == "user":
        user = db.get(models.User, grantee_id)
        membership = (
            db.query(models.SiteUser.id)
            .filter(
                models.SiteUser.site_id == site_id,
                models.SiteUser.user_id == grantee_id,
            )
            .first()
        )
        if user is None or membership is None:
            raise BadInput("User grantee does not exist in this site")
        return

    group = (
        db.query(models.Group.id)
        .filter(
            models.Group.id == grantee_id,
            models.Group.site_id == site_id,
        )
        .first()
    )
    if group is None:
        raise BadInput("Group grantee does not exist in this site")


def _parse_rules(
    db: Session,
    site_id: int,
    item_type: str,
    payload: Any,
) -> List[Rule]:
    """Validate an API rules body without changing stored rules."""
    if not isinstance(payload, dict):
        raise BadInput("Request body must be an object")

    rows = payload.get("rules")
    if not isinstance(rows, list):
        raise BadInput("rules must be a list")

    allowed_capabilities = CAPS_BY_TYPE[item_type]
    parsed: List[Rule] = []
    validated_grantees: Set[Tuple[str, int]] = set()

    for row in rows:
        if not isinstance(row, dict):
            raise BadInput("Each permission rule must be an object")

        grantee_type = row.get("granteeType")
        if grantee_type not in ("user", "group"):
            raise BadInput("granteeType must be 'user' or 'group'")

        grantee_id = row.get("granteeId")
        if isinstance(grantee_id, bool) or not isinstance(grantee_id, int):
            raise BadInput("granteeId must be an integer")

        grantee_key = (grantee_type, grantee_id)
        if grantee_key not in validated_grantees:
            _require_grantee(db, site_id, grantee_type, grantee_id)
            validated_grantees.add(grantee_key)

        raw_capabilities = row.get("capabilities", {})
        if raw_capabilities is None:
            raw_capabilities = {}
        if not isinstance(raw_capabilities, dict):
            raise BadInput("capabilities must be an object")

        # Empty grantee rows are intentionally ignored. Since set_rules is a
        # full replacement, an entirely empty body still clears all rules.
        if not raw_capabilities:
            continue

        for capability, mode in raw_capabilities.items():
            if capability not in allowed_capabilities:
                raise BadInput(
                    "Invalid capability for %s: %s"
                    % (item_type, capability)
                )
            if mode not in ("allow", "deny"):
                raise BadInput(
                    "Capability value must be 'allow' or 'deny'"
                )
            parsed.append(
                Rule(
                    grantee_type=grantee_type,
                    grantee_id=grantee_id,
                    capability=capability,
                    mode=mode,
                )
            )

    return parsed


def get_permissions(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
) -> Dict[str, Any]:
    """Return the editable permission view for a project or content item."""
    item = _load_item(db, cur, item_type, item_id)
    return _item_payload(db, cur, item_type, item)


def put_permissions(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
    payload: Any,
) -> Dict[str, Any]:
    """Replace an item's permission rules and log the permission change."""
    item = _load_item(db, cur, item_type, item_id)

    # Authorization deliberately precedes both locking and body validation.
    _require_editor(db, cur, item_type, item)
    _, locked, _ = _item_permission_state(db, cur, item_type, item)
    if locked:
        raise Conflict("permissions are locked by project")

    rules = _parse_rules(db, cur.site.id, item_type, payload)
    access.set_rules(
        db,
        cur.site.id,
        item_type,
        item.id,
        rules,
    )
    events.log_event(
        db,
        cur.site.id,
        cur.user.id,
        action="permissions",
        item_type=item_type,
        item_id=item.id,
        detail={"name": item.name},
    )

    # Do not reload through _load_item here: a leader is allowed to replace
    # rules in a way that removes their own access, and the PUT still succeeds.
    return _item_payload(db, cur, item_type, item)


def get_default_permissions(
    db: Session,
    cur: Any,
    project_id: int,
    content_type: str,
) -> Dict[str, Any]:
    """Return a project's workbook or data source default template."""
    project = _load_item(db, cur, "project", project_id)
    return _default_payload(db, cur, project, content_type)


def put_default_permissions(
    db: Session,
    cur: Any,
    project_id: int,
    content_type: str,
    payload: Any,
) -> Dict[str, Any]:
    """Replace a project's default template for newly created content."""
    project = _load_item(db, cur, "project", project_id)
    scope = _default_scope(content_type)

    _require_editor(db, cur, "project", project)
    root, _ = access.permission_source(db, project)
    if root.id != project.id:
        raise Conflict("permissions are locked by project")

    rules = _parse_rules(db, cur.site.id, content_type, payload)
    access.set_rules(
        db,
        cur.site.id,
        scope,
        project.id,
        rules,
    )
    events.log_event(
        db,
        cur.site.id,
        cur.user.id,
        action="permissions",
        item_type="project",
        item_id=project.id,
        detail={"name": project.name},
    )
    return _default_payload(db, cur, project, content_type)


def effective_permissions(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
    user_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Return effective capabilities for the acting user or another user."""
    item = _load_item(db, cur, item_type, item_id)
    target_user_id = cur.user.id if user_id is None else user_id

    if target_user_id == cur.user.id:
        capabilities = access.capabilities(
            db, cur.principal, item_type, item
        )
        return {
            "userId": target_user_id,
            "capabilities": sorted(capabilities),
        }

    _require_editor(db, cur, item_type, item)

    target_user = db.get(models.User, target_user_id)
    if target_user is None:
        raise NotFound("User not found")

    target_principal = access.principal_for(db, target_user, cur.site.id)
    if target_principal is None:
        capabilities = frozenset()
    else:
        capabilities = access.capabilities(
            db, target_principal, item_type, item
        )

    return {
        "userId": target_user_id,
        "capabilities": sorted(capabilities),
    }
