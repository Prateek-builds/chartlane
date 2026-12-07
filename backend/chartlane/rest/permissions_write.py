# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST endpoints that add and remove permissions on projects and content."""
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List, Tuple

from fastapi import APIRouter, Body, Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import grants
from chartlane.server.capabilities import CAPS_BY_TYPE

from .common import RestError, rest_current, site_guard
from .permissions import _permissions_payload, router as _read_router

try:
    from .common import as_list
except ImportError:
    # Older common.py revisions do not yet provide the shared normaliser.
    def as_list(value: Any) -> List[Any]:
        if value is None:
            return []
        if isinstance(value, list):
            return value
        if isinstance(value, tuple):
            return list(value)
        return [value]

try:
    from .errors import invalid_attribute, missing_attribute, translate
except ImportError:
    # Keep this module importable while the shared REST error helpers are
    # being introduced. The normal application path uses .errors above.
    from chartlane.server.errors import (
        BadInput,
        Conflict,
        Forbidden as ServerForbidden,
        NotFound as ServerNotFound,
    )

    def missing_attribute(attribute: str) -> RestError:
        return RestError(
            400,
            "400002",
            "Missing Attribute",
            "Missing required attribute: %s" % attribute,
        )

    def invalid_attribute(attribute: str, detail: str) -> RestError:
        return RestError(
            400,
            "400003",
            "Invalid Attribute",
            detail,
        )

    def _error_detail(exc: Exception) -> str:
        return str(getattr(exc, "detail", exc))

    @contextmanager
    def translate(resource: str) -> Iterator[None]:
        try:
            yield
        except ServerNotFound as exc:
            raise _not_found(resource) from exc
        except ServerForbidden as exc:
            raise RestError(
                403,
                "403002",
                "Forbidden",
                _error_detail(exc),
            ) from exc
        except Conflict as exc:
            raise RestError(
                409,
                "409000",
                "Conflict",
                _error_detail(exc),
            ) from exc
        except BadInput as exc:
            raise RestError(
                400,
                "400000",
                "Bad Request",
                _error_detail(exc),
            ) from exc


router = APIRouter()

_RESOURCE_NAMES = {
    "project": "Project",
    "workbook": "Workbook",
    "datasource": "Data source",
}
_GRANTEE_TYPES = {
    "users": "user",
    "groups": "group",
}
_MODES = {
    "Allow": "allow",
    "Deny": "deny",
}

# grantee type, grantee id, capability, internal mode
Update = Tuple[str, int, str, str]


def _not_found(resource: str) -> RestError:
    """Build a REST 404 without depending on a helper's calling convention."""
    return RestError(
        404,
        "404000",
        "Not Found",
        "%s not found" % resource,
    )


def _parse_grantee_id(value: Any, attribute: str) -> int:
    if value is None:
        raise missing_attribute(attribute)
    if isinstance(value, bool):
        raise invalid_attribute(
            attribute,
            "%s must be an integer id" % attribute,
        )

    if isinstance(value, int):
        parsed = value
    elif isinstance(value, str) and value.strip().isdigit():
        parsed = int(value.strip())
    else:
        raise invalid_attribute(
            attribute,
            "%s must be an integer id" % attribute,
        )

    if parsed < 1:
        raise invalid_attribute(
            attribute,
            "%s must be a positive integer id" % attribute,
        )
    return parsed


def _validate_capability(item_type: str, value: Any) -> str:
    if value is None:
        raise missing_attribute("capability.name")
    if not isinstance(value, str) or value not in CAPS_BY_TYPE[item_type]:
        raise invalid_attribute(
            "capability.name",
            "Invalid capability for %s: %s" % (item_type, value),
        )
    return value


def _parse_put_body(item_type: str, body: Any) -> List[Update]:
    """Parse Tableau's add-permissions body into internal rule updates."""
    if body is None:
        raise missing_attribute("permissions")
    if not isinstance(body, dict):
        raise invalid_attribute("body", "Request body must be an object")

    permissions = body.get("permissions")
    if permissions is None:
        raise missing_attribute("permissions")
    if not isinstance(permissions, dict):
        raise invalid_attribute(
            "permissions",
            "permissions must be an object",
        )

    raw_grantees = permissions.get("granteeCapabilities")
    if raw_grantees is None:
        raise missing_attribute("permissions.granteeCapabilities")

    updates: List[Update] = []
    for raw_grantee in as_list(raw_grantees):
        if not isinstance(raw_grantee, dict):
            raise invalid_attribute(
                "permissions.granteeCapabilities",
                "Each granteeCapabilities entry must be an object",
            )

        grantee_keys = [
            key for key in ("user", "group") if key in raw_grantee
        ]
        if not grantee_keys:
            raise missing_attribute("user or group")
        if len(grantee_keys) != 1:
            raise invalid_attribute(
                "permissions.granteeCapabilities",
                "A granteeCapabilities entry must contain either user or group",
            )

        grantee_type = grantee_keys[0]
        grantee = raw_grantee[grantee_type]
        if not isinstance(grantee, dict):
            raise invalid_attribute(
                grantee_type,
                "%s must be an object" % grantee_type,
            )
        grantee_id = _parse_grantee_id(
            grantee.get("id"), "%s.id" % grantee_type
        )

        capabilities = raw_grantee.get("capabilities")
        if capabilities is None:
            raise missing_attribute("capabilities")
        if not isinstance(capabilities, dict):
            raise invalid_attribute(
                "capabilities",
                "capabilities must be an object",
            )
        if "capability" not in capabilities:
            raise missing_attribute("capabilities.capability")

        raw_capabilities = capabilities.get("capability")
        if raw_capabilities is None:
            raise missing_attribute("capabilities.capability")

        for raw_capability in as_list(raw_capabilities):
            if not isinstance(raw_capability, dict):
                raise invalid_attribute(
                    "capabilities.capability",
                    "Each capability must be an object",
                )

            name = _validate_capability(
                item_type, raw_capability.get("name")
            )
            raw_mode = raw_capability.get("mode")
            if raw_mode is None:
                raise missing_attribute("capability.mode")
            if not isinstance(raw_mode, str) or raw_mode not in _MODES:
                raise invalid_attribute(
                    "capability.mode",
                    "Capability mode must be 'Allow' or 'Deny'",
                )

            updates.append(
                (grantee_type, grantee_id, name, _MODES[raw_mode])
            )

    return updates


def _copy_rules(raw_rules: Any) -> List[Dict[str, Any]]:
    """Copy service rules, discarding display-only grantee names."""
    rules: List[Dict[str, Any]] = []
    for rule in raw_rules or []:
        rules.append(
            {
                "granteeType": rule["granteeType"],
                "granteeId": int(rule["granteeId"]),
                "capabilities": dict(rule.get("capabilities") or {}),
            }
        )
    return rules


def _rules_by_grantee(
    rules: List[Dict[str, Any]],
) -> Dict[Tuple[str, int], Dict[str, Any]]:
    return {
        (rule["granteeType"], rule["granteeId"]): rule
        for rule in rules
    }


def _put_permissions(
    db: Session,
    cur: Current,
    site_id: str,
    item_type: str,
    item_id: int,
    body: Any,
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    updates = _parse_put_body(item_type, body)
    resource = _RESOURCE_NAMES[item_type]

    with translate(resource):
        current = grants.get_permissions(db, cur, item_type, item_id)

    rules = _copy_rules(current.get("rules"))
    by_grantee = _rules_by_grantee(rules)

    # Adding permissions is a merge, not the full replacement performed by
    # the service. Only capabilities explicitly named in the request change.
    for grantee_type, grantee_id, capability, mode in updates:
        key = (grantee_type, grantee_id)
        rule = by_grantee.get(key)
        if rule is None:
            rule = {
                "granteeType": grantee_type,
                "granteeId": grantee_id,
                "capabilities": {},
            }
            rules.append(rule)
            by_grantee[key] = rule
        rule["capabilities"][capability] = mode

    with translate(resource):
        payload = grants.put_permissions(
            db,
            cur,
            item_type,
            item_id,
            {"rules": rules},
        )

    # Use the PUT result rather than reloading through GET: an editor is
    # allowed to save rules that remove their own subsequent access.
    return _permissions_payload(item_type, item_id, payload)


def _delete_grantee_id(value: str) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        raise _not_found("Permission") from None
    if parsed < 1:
        raise _not_found("Permission")
    return parsed


def _delete_permission(
    db: Session,
    cur: Current,
    site_id: str,
    item_type: str,
    item_id: int,
    grantee_kind: str,
    grantee_id: str,
    capability: str,
    mode: str,
) -> Response:
    site_guard(cur, site_id)

    grantee_type = _GRANTEE_TYPES.get(grantee_kind)
    if grantee_type is None:
        raise _not_found("Permission")
    parsed_grantee_id = _delete_grantee_id(grantee_id)
    capability = _validate_capability(item_type, capability)

    requested_mode = _MODES.get(mode)
    if requested_mode is None:
        raise _not_found("Permission")

    resource = _RESOURCE_NAMES[item_type]
    with translate(resource):
        current = grants.get_permissions(db, cur, item_type, item_id)

    rules = _copy_rules(current.get("rules"))
    rule = _rules_by_grantee(rules).get(
        (grantee_type, parsed_grantee_id)
    )

    # The mode is part of the addressed permission. A capability present in
    # the other mode, or no matching capability at all, is a 404 and changes
    # nothing.
    if (
        rule is None
        or rule["capabilities"].get(capability) != requested_mode
    ):
        raise _not_found("Permission")

    del rule["capabilities"][capability]
    if not rule["capabilities"]:
        rules = [candidate for candidate in rules if candidate is not rule]

    with translate(resource):
        grants.put_permissions(
            db,
            cur,
            item_type,
            item_id,
            {"rules": rules},
        )

    return Response(status_code=204)


@router.put("/sites/{site_id}/projects/{project_id}/permissions")
def put_project_permissions(
    site_id: str,
    project_id: int,
    body: Any = Body(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _put_permissions(
        db, cur, site_id, "project", project_id, body
    )


@router.put("/sites/{site_id}/workbooks/{workbook_id}/permissions")
def put_workbook_permissions(
    site_id: str,
    workbook_id: int,
    body: Any = Body(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _put_permissions(
        db, cur, site_id, "workbook", workbook_id, body
    )


@router.put("/sites/{site_id}/datasources/{datasource_id}/permissions")
def put_datasource_permissions(
    site_id: str,
    datasource_id: int,
    body: Any = Body(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _put_permissions(
        db, cur, site_id, "datasource", datasource_id, body
    )


@router.delete(
    "/sites/{site_id}/projects/{project_id}/permissions/"
    "{grantee_kind}/{grantee_id}/{capability}/{mode}",
    status_code=204,
)
def delete_project_permission(
    site_id: str,
    project_id: int,
    grantee_kind: str,
    grantee_id: str,
    capability: str,
    mode: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    return _delete_permission(
        db,
        cur,
        site_id,
        "project",
        project_id,
        grantee_kind,
        grantee_id,
        capability,
        mode,
    )


@router.delete(
    "/sites/{site_id}/workbooks/{workbook_id}/permissions/"
    "{grantee_kind}/{grantee_id}/{capability}/{mode}",
    status_code=204,
)
def delete_workbook_permission(
    site_id: str,
    workbook_id: int,
    grantee_kind: str,
    grantee_id: str,
    capability: str,
    mode: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    return _delete_permission(
        db,
        cur,
        site_id,
        "workbook",
        workbook_id,
        grantee_kind,
        grantee_id,
        capability,
        mode,
    )


@router.delete(
    "/sites/{site_id}/datasources/{datasource_id}/permissions/"
    "{grantee_kind}/{grantee_id}/{capability}/{mode}",
    status_code=204,
)
def delete_datasource_permission(
    site_id: str,
    datasource_id: int,
    grantee_kind: str,
    grantee_id: str,
    capability: str,
    mode: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    return _delete_permission(
        db,
        cur,
        site_id,
        "datasource",
        datasource_id,
        grantee_kind,
        grantee_id,
        capability,
        mode,
    )


# Expose the write routes through the read permissions router as well. This
# keeps the complete permissions API available when an application includes
# either router during REST route registration.
_read_router.include_router(router)
