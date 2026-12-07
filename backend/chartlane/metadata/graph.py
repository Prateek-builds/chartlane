# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Dependency graph for workbook and published data source metadata.

Edges always point from an upstream dependency to the object that uses it. The
graph deliberately stores only plain dictionaries so its contents can be used
directly by lineage, search, and API code.
"""

from collections import deque
from typing import Any, Deque, Dict, List, Optional, Set, Tuple


Node = Dict[str, Any]
EdgeKey = Tuple[str, str, str]


class Graph:
    """A small directed graph with breadth-first lineage traversal."""

    def __init__(self) -> None:
        self._nodes: Dict[str, Node] = {}
        self._edges: Set[EdgeKey] = set()
        self._outgoing: Dict[str, Set[str]] = {}
        self._incoming: Dict[str, Set[str]] = {}

    def _add_node(self, node: Node) -> None:
        node_id = node["id"]
        existing = self._nodes.get(node_id)
        if existing is None:
            self._nodes[node_id] = dict(node)
            return

        # A node can be encountered through several relations. Preserve its
        # original identity and fill in attributes that were not known when it
        # was first encountered.
        for key, value in node.items():
            if key not in existing:
                existing[key] = value

    def _add_edge(self, source: str, target: str, kind: str) -> None:
        edge = (source, target, kind)
        if edge in self._edges:
            return
        self._edges.add(edge)
        self._outgoing.setdefault(source, set()).add(target)
        self._incoming.setdefault(target, set()).add(source)

    def node(self, node_id: str) -> Optional[Node]:
        """Return a node by id, or ``None`` when the id is unknown."""
        found = self._nodes.get(node_id)
        return dict(found) if found is not None else None

    def nodes(self, kind: Optional[str] = None) -> List[Node]:
        """Return nodes, optionally filtered by kind, sorted by node id."""
        selected = [
            node
            for node in self._nodes.values()
            if kind is None or node["kind"] == kind
        ]
        return [dict(node) for node in sorted(selected, key=lambda n: n["id"])]

    def edges(self) -> List[Dict[str, str]]:
        """Return all edges in deterministic order."""
        return [
            {"from": source, "to": target, "kind": kind}
            for source, target, kind in sorted(self._edges)
        ]

    def _traverse(
        self,
        start: str,
        depth: Optional[int],
        upstream: bool,
    ) -> List[Node]:
        if start not in self._nodes:
            return []
        if depth is not None and depth <= 0:
            return []

        adjacency = self._incoming if upstream else self._outgoing

        # Marking the start as visited prevents cycles and ensures that a cycle
        # back to the start never includes the start node in the result.
        visited: Set[str] = {start}
        found: Set[str] = set()
        queue: Deque[Tuple[str, int]] = deque([(start, 0)])

        while queue:
            current, hops = queue.popleft()
            if depth is not None and hops >= depth:
                continue

            for neighbour in sorted(adjacency.get(current, set())):
                if neighbour in visited or neighbour not in self._nodes:
                    continue
                visited.add(neighbour)
                found.add(neighbour)
                queue.append((neighbour, hops + 1))

        return [dict(self._nodes[node_id]) for node_id in sorted(found)]

    def upstream(self, node_id: str, depth: Optional[int] = None) -> List[Node]:
        """Return upstream dependencies discovered breadth first."""
        return self._traverse(node_id, depth, upstream=True)

    def downstream(self, node_id: str, depth: Optional[int] = None) -> List[Node]:
        """Return downstream consumers discovered breadth first."""
        return self._traverse(node_id, depth, upstream=False)


def _add_node(
    graph: Graph,
    node_id: str,
    kind: str,
    name: Any,
    workbook: Any = None,
    datasource: Any = None,
) -> None:
    node: Node = {"id": node_id, "kind": kind, "name": str(name)}
    if workbook is not None:
        node["workbook"] = workbook
    if datasource is not None:
        node["datasource"] = datasource
    graph._add_node(node)


def _meta_dict(meta: Any) -> Dict[str, Any]:
    to_dict = getattr(meta, "to_dict", None)
    if callable(to_dict):
        return to_dict()
    return meta


def _id_text(value: Any) -> str:
    return "" if value is None else str(value)


def _fold(value: Any) -> str:
    return str(value).casefold()


def _same_id(left: Any, right: Any) -> bool:
    return left == right or str(left) == str(right)


def build_graph(metas: List[Any], datasources: List[Dict[str, Any]]) -> Graph:
    """Build the complete metadata dependency graph.

    Workbook-local data source ids are scoped as
    ``w<workbook id>.<datasource id>``. This keeps nodes distinct when
    different workbooks reuse the same local data source id while leaving the
    original id available in each node's ``datasource`` attribute.
    """
    prepared = []
    for meta in metas or []:
        data = _meta_dict(meta)
        if not isinstance(data, dict):
            continue

        workbook = data.get("workbook") or {}
        workbook_id = workbook.get("id", data.get("id"))
        workbook_name = workbook.get("name")
        if workbook_name is None:
            workbook_name = data.get("name")
        if workbook_name is None:
            workbook_name = _id_text(workbook_id)

        prepared.append((data, workbook_id, workbook_name))

    def datasource_key(workbook_id: Any, datasource_id: Any) -> str:
        return "w{}.{}".format(workbook_id, _id_text(datasource_id))

    graph = Graph()
    field_maps: Dict[str, Dict[str, str]] = {}
    calc_maps: Dict[str, Dict[str, str]] = {}
    published_consumers: List[Tuple[Any, str]] = []

    # Workbooks, data sources, tables, columns, and ordinary fields.
    for data, workbook_id, workbook_name in prepared:
        workbook_node_id = "workbook:{}".format(workbook_id)
        _add_node(graph, workbook_node_id, "workbook", workbook_name)

        for datasource in data.get("datasources") or []:
            raw_ds_id = datasource.get("id")
            ds_id = _id_text(raw_ds_id)
            key = datasource_key(workbook_id, raw_ds_id)
            datasource_node_id = "datasource:{}".format(key)
            datasource_name = datasource.get("name")
            if datasource_name is None:
                datasource_name = ds_id

            _add_node(
                graph,
                datasource_node_id,
                "datasource",
                datasource_name,
                workbook=workbook_id,
                datasource=raw_ds_id,
            )
            field_maps.setdefault(key, {})
            calc_maps.setdefault(key, {})
            field_map = field_maps[key]

            fields = []
            for field in datasource.get("fields") or []:
                if not isinstance(field, dict) or field.get("name") is None:
                    continue

                fields.append(field)
                field_name = str(field["name"])
                field_node_id = "field:{}:{}".format(key, field_name)
                _add_node(
                    graph,
                    field_node_id,
                    "field",
                    field_name,
                    workbook=workbook_id,
                    datasource=raw_ds_id,
                )
                field_map.setdefault(_fold(field_name), field_node_id)
                graph._add_edge(
                    datasource_node_id,
                    field_node_id,
                    "datasource-field",
                )

            for table_value in datasource.get("tables") or []:
                if table_value is None:
                    continue

                table_name = str(table_value)
                table_node_id = "table:{}:{}".format(key, table_name)
                _add_node(
                    graph,
                    table_node_id,
                    "table",
                    table_name,
                    workbook=workbook_id,
                    datasource=raw_ds_id,
                )
                graph._add_edge(
                    table_node_id,
                    datasource_node_id,
                    "table-datasource",
                )

                for field in fields:
                    field_name = str(field["name"])
                    column_node_id = "column:{}:{}".format(key, field_name)
                    _add_node(
                        graph,
                        column_node_id,
                        "column",
                        field_name,
                        workbook=workbook_id,
                        datasource=raw_ds_id,
                    )
                    graph._add_edge(
                        table_node_id,
                        column_node_id,
                        "table-column",
                    )

                    field_node_id = field_map.get(_fold(field_name))
                    if field_node_id is not None:
                        graph._add_edge(
                            column_node_id,
                            field_node_id,
                            "column-field",
                        )

            published_ref = datasource.get("published")
            if isinstance(published_ref, dict):
                published_id = published_ref.get("id")
            else:
                published_id = published_ref

            if published_id is None:
                published_id = datasource.get("publishedId")
            if published_id is not None:
                published_consumers.append((published_id, datasource_node_id))

    # Create every calculation before adding reference edges. This permits
    # forward references and calculation cycles.
    calc_records = []
    for data, workbook_id, _ in prepared:
        for calc in data.get("calcs") or []:
            calc_name_value = calc.get("name")
            if calc_name_value is None:
                continue

            calc_name = str(calc_name_value)
            raw_ds_id = calc.get("datasource")
            key = datasource_key(workbook_id, raw_ds_id)
            calc_node_id = "calc:{}:{}".format(key, calc_name)
            _add_node(
                graph,
                calc_node_id,
                "calc",
                calc_name,
                workbook=workbook_id,
                datasource=raw_ds_id,
            )
            calc_maps.setdefault(key, {}).setdefault(
                _fold(calc_name), calc_node_id
            )
            field_maps.setdefault(key, {})
            calc_records.append((calc, calc_node_id, key))

    for calc, calc_node_id, key in calc_records:
        for ref in calc.get("refs") or []:
            folded = _fold(ref)

            # A calculation wins if a field and calculation share a name.
            target = calc_maps.get(key, {}).get(folded)
            if target is None:
                target = field_maps.get(key, {}).get(folded)
            if target is not None:
                graph._add_edge(target, calc_node_id, "calc-ref")

    # Sheets and the fields/calculations they use.
    for data, workbook_id, _ in prepared:
        workbook_node_id = "workbook:{}".format(workbook_id)

        for sheet in data.get("sheets") or []:
            sheet_name_value = sheet.get("name")
            if sheet_name_value is None:
                continue

            sheet_name = str(sheet_name_value)
            raw_ds_id = sheet.get("datasource")
            key = datasource_key(workbook_id, raw_ds_id)
            sheet_node_id = "sheet:{}:{}".format(workbook_id, sheet_name)
            _add_node(
                graph,
                sheet_node_id,
                "sheet",
                sheet_name,
                workbook=workbook_id,
                datasource=raw_ds_id,
            )
            graph._add_edge(
                sheet_node_id,
                workbook_node_id,
                "workbook-sheet",
            )

            fields_used = sheet.get("fieldsUsed") or {}
            if not isinstance(fields_used, dict):
                continue

            for used_name_value in fields_used:
                used_name = str(used_name_value)
                folded = _fold(used_name)
                target = calc_maps.get(key, {}).get(folded)
                if target is None:
                    target = field_maps.get(key, {}).get(folded)

                if target is None and raw_ds_id is not None:
                    # Sheets can reference a field that was not present in the
                    # extracted data source field list. Keep that dependency
                    # rather than silently dropping it.
                    target = "field:{}:{}".format(key, used_name)
                    _add_node(
                        graph,
                        target,
                        "field",
                        used_name,
                        workbook=workbook_id,
                        datasource=raw_ds_id,
                    )
                    field_maps.setdefault(key, {}).setdefault(folded, target)

                if target is not None:
                    graph._add_edge(target, sheet_node_id, "sheet-use")

    # Dashboards can contain several sheets; both sheets and dashboards belong
    # to their workbook.
    for data, workbook_id, _ in prepared:
        workbook_node_id = "workbook:{}".format(workbook_id)

        for dashboard in data.get("dashboards") or []:
            dashboard_name_value = dashboard.get("name")
            if dashboard_name_value is None:
                continue

            dashboard_name = str(dashboard_name_value)
            dashboard_node_id = "dashboard:{}:{}".format(
                workbook_id, dashboard_name
            )
            _add_node(
                graph,
                dashboard_node_id,
                "dashboard",
                dashboard_name,
                workbook=workbook_id,
            )
            graph._add_edge(
                dashboard_node_id,
                workbook_node_id,
                "workbook-dashboard",
            )

            for sheet_name_value in dashboard.get("sheets") or []:
                sheet_name = str(sheet_name_value)
                sheet_node_id = "sheet:{}:{}".format(workbook_id, sheet_name)

                if graph.node(sheet_node_id) is None:
                    _add_node(
                        graph,
                        sheet_node_id,
                        "sheet",
                        sheet_name,
                        workbook=workbook_id,
                    )
                    graph._add_edge(
                        sheet_node_id,
                        workbook_node_id,
                        "workbook-sheet",
                    )

                graph._add_edge(
                    sheet_node_id,
                    dashboard_node_id,
                    "dashboard-sheet",
                )

    # Published data sources have their own nodes and table lineage. Linking
    # the published node to each consuming workbook data source makes the
    # published table visible in that workbook's upstream lineage.
    for published in datasources or []:
        published_id = published.get("id")
        if published_id is None:
            continue

        key = "pub-{}".format(published_id)
        published_node_id = "datasource:{}".format(key)
        published_name = published.get("name")
        if published_name is None:
            published_name = str(published_id)

        _add_node(graph, published_node_id, "datasource", published_name)

        content = published.get("content") or {}
        from chartlane.metadata.published_content import table_names

        table_values = table_names(content)
        if not table_values and isinstance(content, dict) and content.get("table") is not None:
            table_values = [str(content.get("table"))]
        for table_name in table_values:
            table_node_id = "table:{}:{}".format(key, table_name)
            _add_node(graph, table_node_id, "table", table_name)
            graph._add_edge(
                table_node_id,
                published_node_id,
                "table-datasource",
            )

        for consumer_id, consumer_node_id in published_consumers:
            if _same_id(consumer_id, published_id):
                graph._add_edge(
                    published_node_id,
                    consumer_node_id,
                    "published",
                )

    return graph


__all__ = ["Graph", "build_graph"]
