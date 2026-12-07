# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Projection of JSON-shaped REST responses using the ``fields`` parameter."""
from copy import deepcopy
from typing import Any, Dict, Optional, Sequence


_FULL_ITEM_FIELDS = frozenset(("_default_", "_all_"))
_SKIP = object()


def _add_path(selection: Dict[str, Any], parts: Sequence[str]) -> None:
    """Add one dotted path, with a whole-value selection taking precedence."""
    head = parts[0]
    if len(parts) == 1:
        selection[head] = None
        return

    if head not in selection:
        selection[head] = {}
    elif selection[head] is None:
        # The complete value was already requested, so a child path adds nothing.
        return

    _add_path(selection[head], parts[1:])


def _parse_selection(expressions: Sequence[str]) -> Dict[str, Any]:
    """Build a nested selection tree; ``None`` denotes a whole-value selection."""
    selection: Dict[str, Any] = {}
    for expression in expressions:
        parts = [part.strip() for part in expression.split(".")]
        if any(not part for part in parts):
            continue
        _add_path(selection, parts)
    return selection


def _project_nested(value: Any, selection: Dict[str, Any]) -> Any:
    """Project a value only while following an explicitly requested dotted path."""
    if isinstance(value, dict):
        return _project_item(value, selection)
    if isinstance(value, list):
        # Child paths can only match dictionary elements. Project each matching
        # element independently rather than recursively walking unrelated data.
        return [
            _project_item(element, selection)
            for element in value
            if isinstance(element, dict)
        ]
    return _SKIP


def _project_item(item: Dict[str, Any], selection: Dict[str, Any]) -> Dict[str, Any]:
    projected: Dict[str, Any] = {}
    for name, children in selection.items():
        if name not in item:
            continue

        value = item[name]
        if children is None:
            projected[name] = deepcopy(value)
            continue

        nested = _project_nested(value, children)
        if nested is not _SKIP:
            projected[name] = nested
    return projected


def project_fields(payload: dict, fields: Optional[str]) -> dict:
    """Return a new response dictionary projected according to ``fields``.

    Collection envelopes have their list items projected, while single-resource
    envelopes have their resource dictionary projected. Pagination and unrelated
    top-level values are retained unchanged. No part of the input is mutated.
    """
    if fields is None or not fields.strip():
        return deepcopy(payload)

    expressions = [
        expression.strip()
        for expression in fields.split(",")
        if expression.strip()
    ]
    if not expressions or any(
        expression in _FULL_ITEM_FIELDS for expression in expressions
    ):
        return deepcopy(payload)

    selection = _parse_selection(expressions)
    projected: Dict[str, Any] = {}

    for key, value in payload.items():
        if key == "pagination" or not isinstance(value, dict):
            projected[key] = deepcopy(value)
            continue

        # A list answer has one plural envelope whose sole child is the list of
        # singular resources. Other dictionary envelopes are single resources.
        if len(value) == 1:
            child_key, items = next(iter(value.items()))
            if isinstance(items, list):
                projected[key] = {
                    child_key: [
                        _project_item(item, selection)
                        if isinstance(item, dict)
                        else deepcopy(item)
                        for item in items
                    ]
                }
                continue

        projected[key] = _project_item(value, selection)

    return projected
