# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST error constructors and translation of server-service failures."""
from contextlib import contextmanager
from typing import Iterator, Optional, Tuple

from chartlane.rest.common import RestError
from chartlane.server.errors import (
    BadInput,
    Conflict,
    Forbidden,
    NotFound,
    ServerError,
    ServiceUnavailable,
    TooLarge,
    Unauthorized,
)


_NOT_FOUND_CODES = {
    "site": "404001",
    "project": "404002",
    "user": "404003",
    "group": "404004",
    "workbook": "404006",
    "view": "404007",
    "datasource": "404008",
    "schedule": "404009",
    "task": "404010",
    "subscription": "404011",
}

_CONFLICT_CODES = {
    "user": "409001",
    "group": "409002",
    "project": "409005",
    "workbook": "409006",
    "datasource": "409007",
}

_RESOURCE_LABELS = {
    "site": "Site",
    "project": "Project",
    "user": "User",
    "group": "Group",
    "workbook": "Workbook",
    "view": "View",
    "datasource": "Data source",
    "schedule": "Schedule",
    "task": "Task",
    "subscription": "Subscription",
}

_PATH_RESOURCES = {
    "workbooks": "workbook",
    "views": "view",
    "datasources": "datasource",
    "projects": "project",
    "users": "user",
    "groups": "group",
    "schedules": "schedule",
    "subscriptions": "subscription",
    "tasks": "task",
}


def not_found(kind: str, ident: object) -> RestError:
    """Build a resource-specific 404 error."""
    label = _RESOURCE_LABELS.get(kind, "Resource")
    return RestError(
        404,
        _NOT_FOUND_CODES.get(kind, "404000"),
        "Not Found",
        "%s '%s' could not be found." % (label, ident),
    )


def conflict(kind: str, name: str) -> RestError:
    """Build a resource-specific conflict error."""
    label = _RESOURCE_LABELS.get(kind, "Resource")
    if kind == "user":
        detail = "User '%s' already exists on the site." % name
    else:
        detail = "%s '%s' already exists." % (label, name)
    return RestError(
        409,
        _CONFLICT_CODES.get(kind, "409000"),
        "Conflict",
        detail,
    )


def missing_attribute(name: str) -> RestError:
    """Report a required request attribute that was not supplied."""
    return RestError(
        400,
        "400002",
        "Missing attribute",
        "The required attribute '%s' is missing." % name,
    )


def invalid_attribute(name: str, why: str = "is not valid") -> RestError:
    """Report an invalid request attribute value and the reason."""
    return RestError(
        400,
        "400003",
        "Invalid attribute value",
        "Invalid value for attribute '%s': %s" % (name, why),
    )


def forbidden(detail: str) -> RestError:
    """Report insufficient permission on the requested content."""
    return RestError(403, "403004", "Forbidden", detail)


def map_server_error(exc: ServerError, hint: Optional[str] = None) -> RestError:
    """Convert a service exception to its REST status, code, and summary."""
    if isinstance(exc, NotFound):
        return RestError(
            404,
            _NOT_FOUND_CODES.get(hint or "", "404000"),
            "Not Found",
            exc.detail,
        )
    if isinstance(exc, Conflict):
        return RestError(
            409,
            _CONFLICT_CODES.get(hint or "", "409000"),
            "Conflict",
            exc.detail,
        )
    if isinstance(exc, BadInput):
        return RestError(400, "400000", "Bad Request", exc.detail)
    if isinstance(exc, Forbidden):
        return RestError(403, "403004", "Forbidden", exc.detail)
    if isinstance(exc, Unauthorized):
        return RestError(401, "401002", "Unauthorized Access", exc.detail)
    if isinstance(exc, ServiceUnavailable):
        return RestError(503, "503000", "Service unavailable", exc.detail)
    if isinstance(exc, TooLarge):
        return RestError(413, "413000", "Request too large", exc.detail)
    return RestError(500, "500000", "Internal error", exc.detail)


@contextmanager
def translate(hint: Optional[str]) -> Iterator[None]:
    """Translate service errors raised in a block using a resource hint."""
    try:
        yield
    except ServerError as exc:
        raise map_server_error(exc, hint) from exc


def hint_from_path(path: str) -> Optional[Tuple[str, str]]:
    """Find the resource kind and identifier represented by a request path."""
    path_only = path.split("?", 1)[0].split("#", 1)[0]
    segments = [segment for segment in path_only.split("/") if segment]

    for index, segment in enumerate(segments):
        kind = _PATH_RESOURCES.get(segment)
        if kind is None:
            continue

        ident_index = index + 1
        if ident_index >= len(segments):
            continue

        # Extract-refresh tasks include their collection between the resource
        # segment and the task identifier.
        if kind == "task" and segments[ident_index] == "extractRefreshes":
            ident_index += 1
            if ident_index >= len(segments):
                return None

        return kind, segments[ident_index]

    return None
