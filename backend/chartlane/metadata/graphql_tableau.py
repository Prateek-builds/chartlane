# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tableau-shaped metadata types resolved from ChartLane's repository and graph."""

from pathlib import Path
from typing import Any, Dict, List, Optional

from ariadne import ObjectType


workbook = ObjectType("Workbook")
published = ObjectType("PublishedDatasource")
datasource = ObjectType("Datasource")
table = ObjectType("Table")
view = ObjectType("View")
field = ObjectType("Field")


def sdl() -> str:
    return Path(__file__).with_name("schema_tableau.graphql").read_text(
        encoding="utf-8"
    )


def _raw(obj: Dict[str, Any]) -> Dict[str, Any]:
    raw = obj.get("_raw")
    return raw if isinstance(raw, dict) else {}


def _repo_id(obj: Dict[str, Any]) -> Any:
    raw = _raw(obj)
    if raw.get("id") is not None:
        return raw["id"]
    if obj.get("repoId") is not None:
        return obj["repoId"]
    return obj.get("id")


def _facts(info: Any, kind: str, obj: Dict[str, Any]) -> Dict[str, Any]:
    all_facts = getattr(info.context, "info", None) or {}
    facts = all_facts.get(kind, {}) or {}
    item_id = _repo_id(obj)
    if item_id is None:
        return {}

    try:
        value = facts.get(item_id)
    except TypeError:
        return {}
    if value is None:
        value = facts.get(str(item_id))
    if value is None:
        try:
            value = facts.get(int(item_id))
        except (TypeError, ValueError):
            value = None
    return value if isinstance(value, dict) else {}


def _fact_value(
    obj: Dict[str, Any], info: Any, kind: str, name: str
) -> Any:
    facts = _facts(info, kind, obj)
    if name in facts:
        return facts[name]
    if name in obj:
        return obj[name]
    return _raw(obj).get(name)


def _fact_resolver(kind: str, name: str):
    def resolve(obj: Dict[str, Any], info: Any) -> Any:
        return _fact_value(obj, info, kind, name)

    return resolve


def _luid(obj: Dict[str, Any], info: Any, kind: str) -> Optional[str]:
    value = _fact_value(obj, info, kind, "luid")
    if value is None:
        value = _repo_id(obj)
    return None if value is None else str(value)


def _project_name(obj: Dict[str, Any], info: Any, kind: str) -> Any:
    value = _fact_value(obj, info, kind, "projectName")
    if value is not None:
        return value
    project = obj.get("project", _raw(obj).get("project"))
    if isinstance(project, dict):
        return project.get("name")
    return project


def _project_luid(obj: Dict[str, Any], info: Any, kind: str) -> Optional[str]:
    value = _fact_value(obj, info, kind, "projectLuid")
    if value is None:
        value = obj.get("projectId", _raw(obj).get("projectId"))
    return None if value is None else str(value)


def _tags(obj: Dict[str, Any], info: Any, kind: str) -> List[Dict[str, Any]]:
    value = _fact_value(obj, info, kind, "tags")
    if value is None:
        return []
    if isinstance(value, str):
        value = [value]
    result = []
    for tag in value:
        if isinstance(tag, dict):
            result.append(dict(tag))
        else:
            result.append({"name": str(tag)})
    return result


def _content(obj: Dict[str, Any]) -> Dict[str, Any]:
    raw = _raw(obj)
    content = raw.get("content")
    if not isinstance(content, dict):
        content = obj.get("content")
    return content if isinstance(content, dict) else {}


def _has_extracts(obj: Dict[str, Any]) -> bool:
    content = _content(obj)
    from chartlane.metadata.published_content import has_extracts

    if has_extracts(content):
        return True
    mode = content.get("mode")
    if isinstance(mode, str) and mode.casefold() == "extract":
        return True
    extract = content.get("extract")
    return isinstance(extract, dict) and extract.get("enabled") is True


def _same(left: Any, right: Any) -> bool:
    return left is not None and right is not None and str(left) == str(right)


def _published_ref(source: Dict[str, Any]) -> Any:
    raw = _raw(source)
    reference = raw.get("published")
    if reference is None:
        reference = source.get("published")
    if isinstance(reference, dict):
        return reference.get("id")
    return reference


def _walk(graph: Any, node_id: str, direction: str) -> List[Dict[str, Any]]:
    try:
        method = graph.upstream if direction == "upstream" else graph.downstream
        return list(method(node_id, depth=None))
    except Exception:
        return []


def _upstream_tables(obj: Dict[str, Any], info: Any) -> List[Dict[str, Any]]:
    nodes = _walk(info.context.graph, str(obj.get("id")), "upstream")
    tables = [node for node in nodes if node.get("kind") == "table"]
    if tables:
        return tables
    return list(info.context.children(obj, "table"))


def _upstream_datasources(
    obj: Dict[str, Any], info: Any
) -> List[Dict[str, Any]]:
    result = []
    seen = set()
    for source in obj.get("_sources", []):
        reference = _published_ref(source)
        if reference is None:
            continue
        match = next(
            (
                candidate
                for candidate in info.context.published
                if _same(_repo_id(candidate), reference)
            ),
            None,
        )
        if match is None:
            continue
        marker = str(_repo_id(match))
        if marker not in seen:
            seen.add(marker)
            result.append(match)
    return result


def _downstream_workbooks(
    obj: Dict[str, Any], info: Any
) -> List[Dict[str, Any]]:
    """Prefer repository references, falling back to graph lineage."""
    target = _repo_id(obj)
    result = []
    seen = set()
    for wb in info.context.workbooks:
        uses_source = any(
            _published_ref(source) is not None
            and _same(_published_ref(source), target)
            for source in wb.get("_sources", [])
        )
        if uses_source:
            marker = str(wb.get("id"))
            if marker not in seen:
                seen.add(marker)
                result.append(wb)
    if result:
        return result

    for node in _walk(info.context.graph, str(obj.get("id")), "downstream"):
        if node.get("kind") != "workbook":
            continue
        wb = info.context.wb_for(node)
        if wb is None:
            continue
        marker = str(wb.get("id"))
        if marker not in seen:
            seen.add(marker)
            result.append(wb)
    return result


def _views(obj: Dict[str, Any], info: Any) -> List[Dict[str, Any]]:
    workbook_name = str(obj.get("name") or "").replace(" ", "")
    workbook_id = obj.get("id")
    result = []
    groups = (
        (obj.get("_sheets") or [], "sheets"),
        (obj.get("_dashboards") or [], "dashboards"),
    )
    for rows, segment in groups:
        for row in rows:
            name = str(row.get("name") or "")
            result.append(
                {
                    "id": row.get("id"),
                    "luid": "{}-{}".format(workbook_id, name),
                    "name": name,
                    "path": "{}/{}/{}".format(workbook_name, segment, name),
                    "kind": row.get("kind"),
                    "workbook": workbook_id,
                    "_wb": obj,
                }
            )
    return result


def _connection_kind(source: Optional[Dict[str, Any]]) -> Optional[str]:
    if not source:
        return None
    raw = _raw(source)
    content = _content(source)
    candidates = (
        source.get("connectionKind"),
        source.get("connectionType"),
        raw.get("connectionKind"),
        raw.get("connectionType"),
        content.get("connectionKind"),
        content.get("connectionType"),
        content.get("kind"),
        raw.get("kind"),
    )
    for value in candidates:
        if value and str(value) != "datasource":
            return str(value)
    return None


def _table_connection_type(obj: Dict[str, Any], info: Any) -> Optional[str]:
    source = info.context.source_for(obj)
    return _connection_kind(source) or _connection_kind(obj)


def _view_workbook(obj: Dict[str, Any], info: Any) -> Optional[Dict[str, Any]]:
    wb = obj.get("_wb")
    if isinstance(wb, dict):
        return wb
    parent = obj.get("workbook")
    if isinstance(parent, dict):
        return parent
    return info.context.find_wb(parent) or info.context.wb_for(obj)


def _field_formula(obj: Dict[str, Any], info: Any) -> Optional[str]:
    formula = obj.get("formula")
    if formula is not None:
        return formula
    if obj.get("kind") == "calc":
        return info.context.calc_raw(obj).get("formula")
    return None


workbook.field("luid")(lambda obj, info: _luid(obj, info, "workbook"))
workbook.field("projectName")(
    lambda obj, info: _project_name(obj, info, "workbook")
)
workbook.field("projectLuid")(
    lambda obj, info: _project_luid(obj, info, "workbook")
)
workbook.field("owner")(_fact_resolver("workbook", "owner"))
workbook.field("createdAt")(_fact_resolver("workbook", "createdAt"))
workbook.field("updatedAt")(_fact_resolver("workbook", "updatedAt"))
workbook.field("tags")(lambda obj, info: _tags(obj, info, "workbook"))
workbook.field("views")(_views)
workbook.field("upstreamDatasources")(_upstream_datasources)
workbook.field("embeddedDatasources")(
    lambda obj, info: [
        source for source in obj.get("_sources", [])
        if _published_ref(source) is None
    ]
)

published.field("luid")(lambda obj, info: _luid(obj, info, "datasource"))
published.field("projectName")(
    lambda obj, info: _project_name(obj, info, "datasource")
)
published.field("projectLuid")(
    lambda obj, info: _project_luid(obj, info, "datasource")
)
published.field("owner")(_fact_resolver("datasource", "owner"))
published.field("hasExtracts")(
    lambda obj, info: bool(
        _fact_value(obj, info, "datasource", "hasExtracts")
        if _fact_value(obj, info, "datasource", "hasExtracts") is not None
        else _has_extracts(obj)
    )
)
published.field("extractLastRefreshTime")(
    lambda obj, info: _fact_value(obj, info, "datasource", "extractLastRefreshTime")
)
published.field("isCertified")(
    lambda obj, info: bool(
        _fact_value(obj, info, "datasource", "isCertified")
        if _fact_value(obj, info, "datasource", "isCertified") is not None
        else obj.get("certified", False)
    )
)
published.field("createdAt")(_fact_resolver("datasource", "createdAt"))
published.field("updatedAt")(_fact_resolver("datasource", "updatedAt"))
published.field("tags")(lambda obj, info: _tags(obj, info, "datasource"))
published.field("upstreamTables")(_upstream_tables)
published.field("downstreamWorkbooks")(_downstream_workbooks)

datasource.field("hasExtracts")(lambda obj, info: _has_extracts(obj))
datasource.field("upstreamTables")(_upstream_tables)

table.field("fullName")(lambda obj, info: obj.get("name"))
table.field("connectionType")(_table_connection_type)
table.field("luid")(
    lambda obj, info: str(
        obj.get("luid")
        if obj.get("luid") is not None
        else obj.get("id", obj.get("name", ""))
    )
)

view.field("workbook")(_view_workbook)

field.field("isCalculated")(lambda obj, info: obj.get("kind") == "calc")
field.field("formula")(_field_formula)


BINDABLES = [workbook, published, datasource, table, view, field]


def bindables() -> List[Any]:
    items = list(BINDABLES)
    from chartlane.metadata import graphql_connections

    items.extend(graphql_connections.BINDABLES)
    return items
