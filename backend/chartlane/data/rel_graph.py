# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Relationship graph traversal and worksheet pill classification."""

from collections import deque
from typing import Any, Deque, Dict, List, Mapping, Optional, Tuple

import chartlane.data.model_engine as model_engine
import chartlane.data.model_sql as model_sql


Pill = Dict[str, Any]
Relationship = Dict[str, Any]
Edge = Tuple[Relationship, bool]

__all__ = [
    "relationships",
    "shortest_path",
    "field_sources",
    "sheet_pills",
    "tables_used",
    "uses_relationships",
]


def relationships(model: Mapping[str, Any]) -> List[Relationship]:
    """Return the model's relationships in their declared order."""
    return model.get("relationships") or []


def shortest_path(model: Mapping[str, Any], start: str, goal: str) -> List[Edge]:
    """Find the shortest undirected relationship path between two logical tables."""
    if start == goal:
        return []

    adjacency: Dict[str, List[Tuple[str, Relationship, bool]]] = {}
    for relationship in relationships(model):
        source = relationship["from"]
        target = relationship["to"]
        adjacency.setdefault(source, []).append((target, relationship, True))
        adjacency.setdefault(target, []).append((source, relationship, False))

    queue: Deque[Tuple[str, List[Edge]]] = deque([(start, [])])
    visited = {start}

    while queue:
        table, path = queue.popleft()
        for neighbor, relationship, forward in adjacency.get(table, []):
            if neighbor in visited:
                continue

            next_path = path + [(relationship, forward)]
            if neighbor == goal:
                return next_path

            visited.add(neighbor)
            queue.append((neighbor, next_path))

    raise ValueError(f"tables {start} and {goal} are not related")


def field_sources(datasource: Mapping[str, Any], runner: Any, dialect: str) -> Dict[str, str]:
    """Map each exposed field name to the first logical table that provides it."""
    model = datasource.get("model") or {}
    columns_of = model_engine.probe_columns(runner, dialect)
    sources: Dict[str, str] = {}

    for logical in model.get("logical") or []:
        logical_id = logical["id"]
        sql = model_sql.logical_sql(model, logical_id, columns_of, dialect)
        result = runner.execute(f"SELECT * FROM ({sql}) AS t WHERE 1 = 0")
        for name in result.columns:
            sources.setdefault(str(name), logical_id)

    return sources


def _append_pill(
    pills: List[Tuple[str, Pill]],
    pill: Optional[Pill],
    kind: Optional[str] = None,
) -> None:
    if pill is None:
        return

    field = pill.get("field")
    if isinstance(field, str) and field.startswith(":"):
        return

    if kind is None:
        agg = str(pill.get("agg") or "NONE").strip().upper()
        kind = "measure" if agg != "NONE" else "dim"

    pills.append((kind, pill))


def sheet_pills(sheet: Mapping[str, Any]) -> List[Tuple[str, Pill]]:
    """Return every field pill on a sheet, classified by its role."""
    pills: List[Tuple[str, Pill]] = []

    for shelf in ("columns", "rows"):
        for pill in sheet.get(shelf) or []:
            _append_pill(pills, pill)

    marks = sheet.get("marks") or {}
    for channel in ("color", "size", "shape", "angle"):
        _append_pill(pills, marks.get(channel))

    for channel in ("label", "detail", "path", "tooltip"):
        for pill in marks.get(channel) or []:
            _append_pill(pills, pill)

    for pill in sheet.get("measureValues") or []:
        _append_pill(pills, pill, "measure")

    for filter_spec in sheet.get("filters") or []:
        _append_pill(pills, filter_spec.get("field"), "filter")
        for entry in filter_spec.get("fields") or []:   # a tuples filter lists its dimensions
            _append_pill(pills, entry if isinstance(entry, dict) else {"field": entry, "agg": "NONE"}, "filter")
        # Top filters additionally use a measure pill to rank each member.
        _append_pill(pills, filter_spec.get("by"), "filter")

    return pills


def tables_used(sheet: Mapping[str, Any], sources: Mapping[str, str]) -> List[str]:
    """Return distinct source tables in order of first use on the sheet."""
    fields: Dict[str, str] = {}
    for name, table in sources.items():
        fields.setdefault(str(name).casefold(), table)

    used: List[str] = []
    seen = set()
    for _, pill in sheet_pills(sheet):
        field = pill.get("field")
        if not isinstance(field, str):
            continue

        key = field.casefold()
        if key not in fields:
            continue

        table = fields[key]
        if table not in seen:
            seen.add(table)
            used.append(table)

    return used


def uses_relationships(
    datasource: Mapping[str, Any],
    sheet: Mapping[str, Any],
    sources: Mapping[str, str],
) -> bool:
    """Whether evaluating the sheet requires more than one related logical table."""
    model = datasource.get("model") or {}
    return bool(relationships(model)) and len(tables_used(sheet, sources)) > 1
