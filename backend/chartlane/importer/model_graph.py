# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Convert a Tableau object graph to the Sheet Spec v0.4 data source model."""
from typing import Dict, List, Optional

from lxml import etree


_KINDS = {
    "exasol": "exasol",
    "trino": "trino",
    "mysql": "mysql",
    "postgres": "postgres",
}


def _without_brackets(value: str) -> str:
    return value.replace("[", "").replace("]", "")


def _error(ds_caption: str, message: str) -> ValueError:
    return ValueError(
        "invalid object graph in datasource %r: %s" % (ds_caption, message)
    )


def _connection_map(
    ds_el: etree._Element, ds_caption: str
) -> Optional[Dict[str, dict]]:
    """Connection details are needed only when a relation must disambiguate them."""
    named = ds_el.findall(".//named-connection")
    if len(named) <= 1:
        return None

    connections: Dict[str, dict] = {}
    for named_connection in named:
        name = named_connection.get("name")
        connection = named_connection.find("connection")
        if not name:
            raise _error(ds_caption, "a named-connection has no name")
        if connection is None:
            raise _error(
                ds_caption, "named-connection %s has no connection" % name
            )
        if name in connections:
            raise _error(ds_caption, "duplicate named-connection %s" % name)

        raw_class = connection.get("class") or ""
        connection_class = raw_class.lower()
        connections[name] = {
            "kind": _KINDS.get(connection_class, connection_class),
            "class": raw_class,
            "server": connection.get("server") or "",
            "port": connection.get("port") or "",
            "dbname": connection.get("dbname") or "",
            "schema": connection.get("schema") or "",
        }
    return connections


def _table_for_object(
    obj: etree._Element,
    connections: Optional[Dict[str, dict]],
    ds_caption: str,
) -> dict:
    object_id = obj.get("id")
    if not object_id:
        raise _error(ds_caption, "an object has no id")

    relation = obj.find("./properties/relation")
    if relation is None:
        relation = obj.find(".//relation")
    if relation is None:
        raise _error(ds_caption, "object %s has no relation" % object_id)

    table = {
        "id": object_id,
        "name": obj.get("caption") or relation.get("name") or object_id,
    }
    relation_type = (relation.get("type") or "table").lower()
    if relation_type == "text":
        table["custom_sql"] = relation.text or ""
    elif relation_type == "table":
        physical_table = relation.get("table")
        if physical_table is None:
            raise _error(
                ds_caption, "object %s has no physical table" % object_id
            )
        table["table"] = _without_brackets(physical_table)
    else:
        raise _error(
            ds_caption,
            "object %s has unsupported relation type %s"
            % (object_id, relation_type),
        )

    if connections is not None:
        connection_name = relation.get("connection")
        if not connection_name or connection_name not in connections:
            raise _error(
                ds_caption,
                "object %s does not identify a known named-connection"
                % object_id,
            )
        table["connection"] = dict(connections[connection_name])
    return table


def _collect_on(expression: etree._Element, pairs: List[dict]) -> None:
    """Collect binary predicates, including predicates below an AND/OR wrapper."""
    children = expression.findall("expression")
    operator = expression.get("op")
    if len(children) >= 2:
        left = children[0].get("op")
        right = children[1].get("op")
        if operator is not None and left is not None and right is not None:
            pairs.append({
                "left": _without_brackets(left),
                "op": operator,
                "right": _without_brackets(right),
            })
            return
    for child in children:
        _collect_on(child, pairs)


def _parse_relationships(graph: etree._Element, ds_caption: str) -> List[dict]:
    container = graph.find("relationships")
    if container is None:
        return []

    relationships: List[dict] = []
    for relationship in container.findall("relationship"):
        first = relationship.find("first-end-point")
        second = relationship.find("second-end-point")
        from_id = first.get("object-id") if first is not None else None
        to_id = second.get("object-id") if second is not None else None
        if not from_id or not to_id:
            raise _error(ds_caption, "a relationship has no two end points")

        expressions = relationship.findall("expression")
        if not expressions:
            raise _error(ds_caption, "a relationship has no expression")
        on: List[dict] = []
        for expression in expressions:
            before = len(on)
            _collect_on(expression, on)
            if len(on) == before:
                raise _error(
                    ds_caption, "a relationship expression is not binary"
                )
        relationships.append({"from": from_id, "to": to_id, "on": on})
    return relationships


def parse_object_graph(ds_el, report, ds_caption: str) -> Optional[dict]:
    """Parse the logical tables and relationships of one datasource.

    ``report`` is accepted for the importer's calling convention. Reporting is
    deliberately owned by the caller, which also emits the import summary.
    Malformed graph data raises rather than being silently discarded.
    """
    graph = None
    objects: List[etree._Element] = []
    for candidate in ds_el.findall(".//object-graph"):
        candidate_objects = candidate.findall("./objects/object")
        if candidate_objects:
            graph = candidate
            objects = candidate_objects
            break
    if graph is None:
        return None

    connections = _connection_map(ds_el, ds_caption)
    tables = [
        _table_for_object(obj, connections, ds_caption) for obj in objects
    ]
    logical = [
        {
            "id": table["id"],
            "physical": {
                "root": table["id"],
                "joins": [],
                "unions": [],
            },
        }
        for table in tables
    ]
    return {
        "tables": tables,
        "logical": logical,
        "relationships": _parse_relationships(graph, ds_caption),
    }
