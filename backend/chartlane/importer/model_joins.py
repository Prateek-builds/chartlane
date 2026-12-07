# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Build Sheet Spec v0.4 models from legacy Tableau join/union relations."""
import logging
import re
from typing import List, Optional, Tuple

from lxml import etree


_LOG = logging.getLogger(__name__)
_KINDS = {
    "exasol": "exasol",
    "trino": "trino",
    "mysql": "mysql",
    "postgres": "postgres",
}
_JOIN_ALIASES = {
    "left-outer": "left",
    "right-outer": "right",
    "full-outer": "full",
    "outer": "full",
}
_BRACKET_REF = re.compile(r"^(?:\[[^\]]*\]\.)*\[[^\]]*\]$")
_BRACKET_PART = re.compile(r"\[([^\]]*)\]")
_PLAIN_REF = re.compile(r"^([^.\s]+)\.([^.\s]+)$")


def _relation_type(el: etree._Element) -> str:
    return (el.get("type") or "").lower()


def _relation_children(el: etree._Element) -> List[etree._Element]:
    return [child for child in el if child.tag == "relation"]


def _clean_table(table: Optional[str]) -> str:
    return (table or "").replace("[", "").replace("]", "")


def _leaf_name(el: etree._Element) -> str:
    name = el.get("name")
    if name:
        return name
    fallback = _clean_table(el.get("table"))
    if not fallback:
        fallback = "custom_sql" if _relation_type(el) == "text" else "table"
    _LOG.warning("unnamed %s relation: using %s as its id",
                 _relation_type(el), fallback)
    return fallback


def _leaves(root: etree._Element) -> List[etree._Element]:
    """Table and custom-SQL leaves, depth-first in document order."""
    result: List[etree._Element] = []

    def walk(node: etree._Element) -> None:
        if _relation_type(node) in ("table", "text"):
            result.append(node)
            return
        children = _relation_children(node)
        if not children and node is not root:
            _LOG.warning("ignoring unsupported leaf relation type %s",
                         _relation_type(node) or "unknown")
        for child in children:
            walk(child)

    walk(root)
    return result


def _named_connections(top: etree._Element) -> List[Tuple[Optional[str], Optional[etree._Element]]]:
    return [
        (named.get("name"), named.find("connection"))
        for named in top.findall("./named-connections/named-connection")
    ]


def _empty_connection() -> dict:
    return {
        "kind": "", "class": "", "server": "", "port": "",
        "dbname": "", "schema": "",
    }


def _table_connection(
    leaf: etree._Element,
    named: List[Tuple[Optional[str], Optional[etree._Element]]],
) -> Optional[dict]:
    if len(named) <= 1:
        return None
    connection_name = leaf.get("connection")
    connections = {name: conn for name, conn in named if name is not None}
    conn = connections.get(connection_name)
    if conn is None:
        _LOG.warning("table %s references unknown named connection %r",
                     _leaf_name(leaf), connection_name)
        return _empty_connection()
    raw_class = conn.get("class") or ""
    return {
        "kind": _KINDS.get(raw_class.lower(), raw_class),
        "class": raw_class,
        "server": conn.get("server") or "",
        "port": conn.get("port") or "",
        "dbname": conn.get("dbname") or "",
        "schema": conn.get("schema") or "",
    }


def _table_models(
    leaves: List[etree._Element],
    named: List[Tuple[Optional[str], Optional[etree._Element]]],
) -> List[dict]:
    tables: List[dict] = []
    for leaf in leaves:
        name = _leaf_name(leaf)
        if _relation_type(leaf) == "text":
            table = {"id": name, "name": name, "custom_sql": leaf.text or ""}
        else:
            if leaf.get("table") is None:
                _LOG.warning("table relation %s has no table attribute", name)
            table = {
                "id": name,
                "name": name,
                "table": _clean_table(leaf.get("table")),
            }
        connection = _table_connection(leaf, named)
        if connection is not None:
            table["connection"] = connection
        tables.append(table)
    return tables


def _operand(op: Optional[str]) -> Optional[Tuple[str, str]]:
    """Return (table id, field) from a Tableau field reference."""
    if not op:
        return None
    text = op.strip()
    if _BRACKET_REF.match(text):
        parts = _BRACKET_PART.findall(text)
        if len(parts) >= 2:
            return parts[-2], parts[-1]
        return None
    match = _PLAIN_REF.match(text)
    if match:
        return _clean_table(match.group(1)), _clean_table(match.group(2))
    return None


def _join_conditions(rel: etree._Element) -> List[Tuple[Tuple[str, str], Tuple[str, str]]]:
    pairs: List[Tuple[Tuple[str, str], Tuple[str, str]]] = []

    def collect(expr: etree._Element) -> None:
        children = expr.findall("expression")
        if (expr.get("op") or "").lower() == "=":
            if len(children) < 2:
                _LOG.warning("join equality has fewer than two operands")
                return
            left = _operand(children[0].get("op"))
            right = _operand(children[1].get("op"))
            if left is None or right is None:
                _LOG.warning("unsupported join operands %r and %r",
                             children[0].get("op"), children[1].get("op"))
                return
            pairs.append((left, right))
            return
        for child in children:
            collect(child)

    for clause in rel.findall("clause"):
        if clause.get("type") != "join":
            continue
        for expr in clause.findall("expression"):
            collect(expr)
    return pairs


def _first_leaf_id(rel: etree._Element) -> str:
    leaves = _leaves(rel)
    return _leaf_name(leaves[0]) if leaves else ""


def _join_model(rel: etree._Element) -> dict:
    pairs = _join_conditions(rel)
    on = [
        {"left": left[1], "op": "=", "right": right[1]}
        for left, right in pairs
    ]
    if pairs:
        left_id = pairs[0][0][0]
        right_id = pairs[0][1][0]
    else:
        children = _relation_children(rel)
        left_id = _first_leaf_id(children[0]) if children else ""
        right_id = _first_leaf_id(children[1]) if len(children) > 1 else ""
        _LOG.warning("join relation has no usable equality clause")
    join_type = (rel.get("join") or "inner").lower()
    join_type = _JOIN_ALIASES.get(join_type, join_type)
    return {"left": left_id, "right": right_id, "type": join_type, "on": on}


def _append_joins(rel: etree._Element, joins: List[dict]) -> None:
    """Children precede their parent, so nested inner joins come first."""
    for child in _relation_children(rel):
        _append_joins(child, joins)
    if _relation_type(rel) == "join":
        joins.append(_join_model(rel))


def parse_relation_model(ds_el: etree._Element) -> Optional[dict]:
    """Parse a direct legacy join/union relation, ignoring object graphs."""
    top = ds_el.find("connection")
    if top is None:
        return None
    # Deliberately do not unwrap relation-legacy, collections or object-graph.
    rel = top.find("relation")
    if rel is None or _relation_type(rel) not in ("join", "union"):
        return None

    leaves = _leaves(rel)
    tables = _table_models(leaves, _named_connections(top))

    if _relation_type(rel) == "union":
        union_name = rel.get("name") or "Union"
        union = {
            "id": union_name,
            "tables": [table["id"] for table in tables],
            "addSourceColumn": True,
        }
        wildcard_el = rel.find("wildcard")
        pattern = rel.get("pattern")
        folder = rel.get("folder")
        if wildcard_el is not None:
            if pattern is None:
                pattern = wildcard_el.get("pattern")
            if folder is None:
                folder = wildcard_el.get("folder")
        if pattern is not None:
            wildcard = {"pattern": pattern}
            if folder is not None:
                wildcard["folder"] = folder
            union["wildcard"] = wildcard
        elif wildcard_el is not None:
            _LOG.warning("wildcard union %s has no pattern", union_name)
        logical = [{
            "id": union_name,
            "physical": {
                "root": union_name,
                "joins": [],
                "unions": [union],
            },
        }]
    else:
        if not tables:
            _LOG.warning("join relation has no table or custom-SQL leaves")
            return None
        joins: List[dict] = []
        _append_joins(rel, joins)
        root_id = tables[0]["id"]
        logical = [{
            "id": root_id,
            "physical": {"root": root_id, "joins": joins, "unions": []},
        }]

    return {"tables": tables, "logical": logical, "relationships": []}
