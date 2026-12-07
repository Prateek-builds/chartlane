# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Field and table usage reports built from the metadata dependency graph."""

from typing import Any, Dict, List, Optional, Set, Tuple

from chartlane.metadata.graph import Graph, build_graph


Node = Dict[str, Any]
Report = Dict[str, Any]


def _field_datasource_id(node: Node) -> str:
    """Extract the data source id from a field node id."""
    node_id = str(node.get("id", ""))
    prefix = "field:"
    if not node_id.startswith(prefix):
        return ""

    body = node_id[len(prefix):]
    # Using the node name as the suffix also handles field names containing
    # colons without confusing them with the id separator.
    suffix = ":" + str(node.get("name", ""))
    if body.endswith(suffix):
        return body[:-len(suffix)]
    return body.split(":", 1)[0]


def _owner_workbook_id(node: Node) -> Optional[str]:
    """Return the workbook node id owning a sheet or dashboard node."""
    workbook = node.get("workbook")
    if workbook is not None:
        return "workbook:{}".format(workbook)

    node_id = str(node.get("id", ""))
    prefix = "{}:".format(node.get("kind", ""))
    if not node_id.startswith(prefix):
        return None
    workbook_part = node_id[len(prefix):].split(":", 1)[0]
    if not workbook_part:
        return None
    return "workbook:{}".format(workbook_part)


def _coerce_workbook_id(value: str) -> Any:
    """Restore numeric workbook ids when no original typed id is available."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return value


def _report_sort_key(report: Report) -> Tuple[int, Any]:
    workbook_id = report["workbook"]["id"]
    if isinstance(workbook_id, (int, float)):
        return (0, workbook_id)
    return (1, str(workbook_id))


def _usage_report(graph: Graph, start_nodes: List[Node]) -> List[Report]:
    """Collect workbook, sheet, and dashboard consumers of start nodes."""
    downstream: Dict[str, Node] = {}
    for start in start_nodes:
        start_id = start.get("id")
        if start_id is None:
            continue
        for node in graph.downstream(str(start_id)):
            downstream[str(node["id"])] = node

    workbooks = {
        node_id: node
        for node_id, node in downstream.items()
        if node.get("kind") == "workbook"
    }
    if not workbooks:
        return []

    # Non-workbook nodes retain the original workbook id, including its type.
    original_ids: Dict[str, Any] = {}
    for node in downstream.values():
        workbook = node.get("workbook")
        if workbook is not None:
            original_ids.setdefault(
                "workbook:{}".format(workbook), workbook
            )

    sheets: Dict[str, Set[str]] = {
        workbook_id: set() for workbook_id in workbooks
    }
    dashboards: Dict[str, Set[str]] = {
        workbook_id: set() for workbook_id in workbooks
    }

    for node in downstream.values():
        kind = node.get("kind")
        if kind not in ("sheet", "dashboard"):
            continue
        workbook_id = _owner_workbook_id(node)
        if workbook_id not in workbooks:
            continue
        target = sheets if kind == "sheet" else dashboards
        target[workbook_id].add(str(node.get("name", "")))

    reports: List[Report] = []
    for workbook_node_id, workbook_node in workbooks.items():
        raw_id = workbook_node_id
        if raw_id.startswith("workbook:"):
            raw_id = raw_id[len("workbook:"):]
        workbook_id = original_ids.get(workbook_node_id)
        if workbook_id is None:
            workbook_id = _coerce_workbook_id(raw_id)

        reports.append({
            "workbook": {
                "id": workbook_id,
                "name": str(workbook_node.get("name", "")),
            },
            "sheets": sorted(sheets[workbook_node_id]),
            "dashboards": sorted(dashboards[workbook_node_id]),
        })

    reports.sort(key=_report_sort_key)
    return reports


def usage_of_field(
    graph: Graph,
    name: str,
    datasource: Optional[str] = None,
) -> List[Report]:
    """Return workbook usage for every field matching name and data source.

    Calculation dependencies are followed transitively by the graph, so a
    sheet using a calculation derived from the field is included as well.
    """
    folded_name = str(name).casefold()
    datasource_text = None if datasource is None else str(datasource)
    starts: List[Node] = []

    for node in graph.nodes("field"):
        if str(node.get("name", "")).casefold() != folded_name:
            continue
        if datasource_text is not None:
            datasource_id = _field_datasource_id(node)
            if (
                datasource_id != datasource_text
                and not datasource_id.endswith("." + datasource_text)
            ):
                continue
        starts.append(node)

    return _usage_report(graph, starts)


def usage_of_table(graph: Graph, name: str) -> List[Report]:
    """Return workbook usage for tables matching a qualified or short name."""
    query = str(name)
    folded_name = query.casefold()
    match_last_part = "." not in query
    starts: List[Node] = []

    for node in graph.nodes("table"):
        table_name = str(node.get("name", ""))
        matches = table_name.casefold() == folded_name
        if not matches and match_last_part:
            matches = (
                table_name.rsplit(".", 1)[-1].casefold() == folded_name
            )
        if matches:
            starts.append(node)

    return _usage_report(graph, starts)


__all__ = ["Graph", "build_graph", "usage_of_field", "usage_of_table"]
