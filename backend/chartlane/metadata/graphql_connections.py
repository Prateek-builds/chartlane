# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Relay-style connections and filtering for the metadata GraphQL API."""

import base64
from typing import Any, Dict, List, Optional

from ariadne import ObjectType, QueryType, ScalarType
from graphql.utilities import value_from_ast_untyped


query = QueryType()
workbook_filter = ScalarType("WorkbookFilter")


def _parse_workbook_filter(value: Any) -> Any:
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        return dict(value)
    raise ValueError("WorkbookFilter must be a string or an input object")


@workbook_filter.value_parser
def parse_workbook_filter_value(value: Any) -> Any:
    return _parse_workbook_filter(value)


@workbook_filter.literal_parser
def parse_workbook_filter_literal(node: Any, variables: Any = None) -> Any:
    return _parse_workbook_filter(value_from_ast_untyped(node, variables))


def _options(value: Any) -> List[Any]:
    if isinstance(value, (list, tuple, set)):
        return list(value)
    return [value]


def _exact_within(actual: Any, wanted: Any) -> bool:
    text = str(actual if actual is not None else "")
    return any(
        option is not None and text == str(option)
        for option in _options(wanted)
    )


def _folded_within(actual: Any, wanted: Any) -> bool:
    text = str(actual if actual is not None else "").casefold()
    return any(
        option is not None and text == str(option).casefold()
        for option in _options(wanted)
    )


def _same_text(actual: Any, wanted: Any) -> bool:
    return actual is not None and str(actual) == str(wanted)


def _same_folded(actual: Any, wanted: Any) -> bool:
    return (
        actual is not None
        and str(actual).casefold() == str(wanted).casefold()
    )


def _item_id(row: Dict[str, Any], kind: str) -> Any:
    raw = row.get("_raw")
    if not isinstance(raw, dict):
        raw = row
    item_id = raw.get("id")
    if item_id is None:
        item_id = row.get("id")
    if item_id is None:
        return None

    text = str(item_id)
    if kind == "workbook" and text.startswith("workbook:"):
        return text[len("workbook:"):]
    if kind == "datasource":
        if text.startswith("datasource:pub-"):
            return text[len("datasource:pub-"):]
        if text.startswith("pub-"):
            return text[len("pub-"):]
    return item_id


def _details(context: Any, kind: str, row: Dict[str, Any]) -> Dict[str, Any]:
    root = getattr(context, "info", None) or {}
    entries = root.get(kind) or {}
    item_id = _item_id(row, kind)
    keys = [item_id, str(item_id)]
    try:
        keys.append(int(item_id))
    except (TypeError, ValueError):
        pass
    for key in keys:
        try:
            value = entries.get(key)
        except (AttributeError, TypeError):
            return {}
        if isinstance(value, dict):
            return value
    return {}


def _matches_workbook(
    context: Any, row: Dict[str, Any], spec: Dict[str, Any]
) -> bool:
    name = row.get("name", "")
    if spec.get("name") is not None and not _same_text(name, spec["name"]):
        return False
    if spec.get("nameWithin") is not None and not _exact_within(
        name, spec["nameWithin"]
    ):
        return False

    details = _details(context, "workbook", row)
    if spec.get("luid") is not None and not _same_text(
        details.get("luid"), spec["luid"]
    ):
        return False
    if spec.get("projectName") is not None and not _same_text(
        details.get("projectName"), spec["projectName"]
    ):
        return False
    if spec.get("ownerUsername") is not None:
        owner = details.get("owner") or {}
        if not _same_text(owner.get("username"), spec["ownerUsername"]):
            return False
    return True


def _workbook_rows(context: Any, spec: Any) -> List[Dict[str, Any]]:
    rows = list(context.workbooks)
    if spec is None:
        return rows
    if isinstance(spec, str):
        folded = spec.casefold()
        return [
            row for row in rows
            if folded in str(row.get("name", "")).casefold()
        ]
    if not isinstance(spec, dict):
        return rows
    return [row for row in rows if _matches_workbook(context, row, spec)]


def _matches_published(
    context: Any, row: Dict[str, Any], spec: Dict[str, Any]
) -> bool:
    name = row.get("name", "")
    if spec.get("name") is not None and not _same_text(name, spec["name"]):
        return False
    if spec.get("nameWithin") is not None and not _exact_within(
        name, spec["nameWithin"]
    ):
        return False

    details = _details(context, "datasource", row)
    if spec.get("luid") is not None and not _same_text(
        details.get("luid"), spec["luid"]
    ):
        return False
    if spec.get("projectName") is not None and not _same_text(
        details.get("projectName"), spec["projectName"]
    ):
        return False
    return True


def _source_for(context: Any, row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    try:
        return context.source_for(row)
    except Exception:
        return None


def _full_name(row: Dict[str, Any]) -> str:
    return str(row.get("fullName") or row.get("name") or "")


def _schema(row: Dict[str, Any]) -> Optional[str]:
    if row.get("schema"):
        return str(row["schema"])
    for value in (row.get("fullName"), row.get("name")):
        text = str(value or "")
        if "." in text:
            return text.rsplit(".", 1)[0]
    return None


def _connection_type(context: Any, row: Dict[str, Any]) -> Optional[str]:
    source = _source_for(context, row) or {}
    raw = source.get("_raw")
    if not isinstance(raw, dict):
        raw = source

    for candidate in (row, source, raw):
        if not isinstance(candidate, dict):
            continue
        for key in ("connectionType", "connectionKind"):
            value = candidate.get(key)
            if value:
                return str(value)

    for candidate in (raw, source):
        content = candidate.get("content") if isinstance(candidate, dict) else None
        if not isinstance(content, dict):
            continue
        for key in ("connectionType", "connectionKind", "kind"):
            value = content.get(key)
            if value:
                return str(value)

    value = raw.get("kind") if isinstance(raw, dict) else None
    if value and str(value) != "datasource":
        return str(value)
    return None


def _scope(row: Dict[str, Any]) -> str:
    kind = row.get("kind")
    node_id = str(row.get("id", ""))
    prefix = "{}:".format(kind)
    if not kind or not node_id.startswith(prefix):
        return ""
    body = node_id[len(prefix):]
    suffix = ":" + str(row.get("name", ""))
    if body.endswith(suffix):
        return body[:-len(suffix)]
    return body.split(":", 1)[0]


def _table_rows(context: Any) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    seen = set()
    for row in context.graph.nodes("table"):
        if not isinstance(row, dict):
            continue
        source = _source_for(context, row) or {}
        datasource = str(source.get("id") or _scope(row))
        key = (_full_name(row), datasource)
        if key in seen:
            continue
        seen.add(key)
        rows.append(row)
    return rows


def _matches_table(
    context: Any, row: Dict[str, Any], spec: Dict[str, Any]
) -> bool:
    if spec.get("name") is not None:
        wanted = str(spec["name"]).casefold()
        candidates = set()
        for value in (row.get("name"), _full_name(row)):
            text = str(value or "")
            candidates.add(text.casefold())
            if "." in text:
                candidates.add(text.rsplit(".", 1)[1].casefold())
        if wanted not in candidates:
            return False
    if spec.get("schema") is not None and not _same_folded(
        _schema(row), spec["schema"]
    ):
        return False
    if spec.get("fullName") is not None and not _same_folded(
        _full_name(row), spec["fullName"]
    ):
        return False
    if spec.get("connectionType") is not None and not _same_folded(
        _connection_type(context, row), spec["connectionType"]
    ):
        return False
    return True


def _is_calculated_node(row: Dict[str, Any]) -> bool:
    return row.get("kind") == "calc" or bool(row.get("isCalculated", False))


def _field_rows(context: Any) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    seen = set()
    for source in context.sources:
        for kind in ("field", "calc"):
            for row in context.children(source, kind):
                if not isinstance(row, dict):
                    continue
                node_id = row.get("id")
                if node_id is not None:
                    key = str(node_id)
                    if key in seen:
                        continue
                    seen.add(key)
                rows.append(row)
    return rows


def _matches_field(row: Dict[str, Any], spec: Dict[str, Any]) -> bool:
    name = row.get("name", "")
    if spec.get("name") is not None and not _same_folded(name, spec["name"]):
        return False
    if spec.get("nameWithin") is not None and not _folded_within(
        name, spec["nameWithin"]
    ):
        return False
    if spec.get("isCalculated") is not None:
        if _is_calculated_node(row) != bool(spec["isCalculated"]):
            return False
    return True


def _cursor(offset: int) -> str:
    raw = "offset:{}".format(offset).encode("ascii")
    return base64.b64encode(raw).decode("ascii")


def _start_offset(after: Any) -> int:
    if after is None:
        return 0
    try:
        decoded = base64.b64decode(
            str(after).encode("ascii"), validate=True
        ).decode("ascii")
        prefix, value = decoded.split(":", 1)
        if prefix != "offset":
            return 0
        return max(0, int(value) + 1)
    except (ValueError, TypeError, UnicodeError, base64.binascii.Error):
        return 0


def _page(rows: List[Dict[str, Any]], first: Any, after: Any) -> Dict[str, Any]:
    total = len(rows)
    requested = 100 if first is None else int(first)
    limit = min(1000, max(0, requested))
    start = _start_offset(after)
    nodes = rows[start:start + limit]

    edges = [
        {"cursor": _cursor(start + index), "node": node}
        for index, node in enumerate(nodes)
    ]
    end = start + len(nodes)
    return {
        "nodes": nodes,
        "edges": edges,
        "pageInfo": {
            "hasNextPage": end < total,
            "hasPreviousPage": start > 0,
            "startCursor": edges[0]["cursor"] if edges else None,
            "endCursor": edges[-1]["cursor"] if edges else None,
        },
        "totalCount": total,
    }


@query.field("workbooks")
def resolve_workbooks(obj, info, filter=None, first=None, after=None):
    """Retain ChartLane's original list paging while accepting object filters."""
    rows = _workbook_rows(info.context, filter)
    if after is not None:
        cursor = str(after)
        for index, row in enumerate(rows):
            if cursor in (
                str(row.get("id")), "workbook:{}".format(row.get("id"))
            ):
                rows = rows[index + 1:]
                break
    if first is not None:
        rows = rows[:max(0, first)]
    return rows


@query.field("workbooksConnection")
def resolve_workbooks_connection(obj, info, first=None, after=None, filter=None):
    rows = _workbook_rows(info.context, filter)
    return _page(rows, first, after)


@query.field("publishedDatasourcesConnection")
def resolve_published_connection(obj, info, first=None, after=None, filter=None):
    spec = filter if isinstance(filter, dict) else {}
    rows = [
        row for row in info.context.published
        if _matches_published(info.context, row, spec)
    ]
    return _page(rows, first, after)


@query.field("databaseTablesConnection")
def resolve_tables_connection(obj, info, first=None, after=None, filter=None):
    spec = filter if isinstance(filter, dict) else {}
    rows = [
        row for row in _table_rows(info.context)
        if _matches_table(info.context, row, spec)
    ]
    return _page(rows, first, after)


@query.field("fieldsConnection")
def resolve_fields_connection(obj, info, first=None, after=None, filter=None):
    spec = filter if isinstance(filter, dict) else {}
    rows = [
        row for row in _field_rows(info.context)
        if _matches_field(row, spec)
    ]
    return _page(rows, first, after)


# Calculated fields are returned through FieldConnection's Field node type.
field_type = ObjectType("Field")


@field_type.field("isCalculated")
def resolve_field_is_calculated(obj, info):
    return _is_calculated_node(obj)


BINDABLES = [query, workbook_filter, field_type]
