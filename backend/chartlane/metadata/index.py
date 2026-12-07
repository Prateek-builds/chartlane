# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Case-insensitive search over workbook and data source metadata."""

from typing import Any, Dict, List, Optional, Tuple

from .graph import Graph


Node = Dict[str, Any]

_SEARCHABLE_KINDS = frozenset(
    {"datasource", "table", "field", "calc", "sheet", "workbook", "dashboard"}
)
_DATASOURCE_CHILDREN = frozenset({"table", "field", "calc"})
_WORKBOOK_CHILDREN = frozenset({"sheet", "dashboard"})


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _ref_id(value: Any) -> Any:
    if isinstance(value, dict):
        return value.get("id")
    return value


def _same_ref(left: Any, right: Any) -> bool:
    if left is None or right is None:
        return False
    return left == right or str(left) == str(right)


def _scoped_key(node: Node) -> Optional[str]:
    """Extract the owner key from ids such as ``field:ds_orders:Sales``."""
    node_id = _text(node.get("id"))
    prefix = _text(node.get("kind")) + ":"
    if not node_id.startswith(prefix):
        return None
    key, separator, _ = node_id[len(prefix):].partition(":")
    return key if separator else None


def _parent_value(parent: Node) -> Dict[str, str]:
    return {"type": _text(parent.get("kind")), "name": _text(parent.get("name"))}


def _parent(
    node: Node,
    nodes_by_id: Dict[str, Node],
    datasources: List[Node],
) -> Optional[Dict[str, str]]:
    kind = node.get("kind")

    if kind in _WORKBOOK_CHILDREN:
        workbook_ref = _ref_id(node.get("workbook"))
        candidate_ids = []
        if workbook_ref is not None:
            candidate_ids.append("workbook:{}".format(workbook_ref))
        scoped_key = _scoped_key(node)
        if scoped_key is not None:
            candidate_ids.append("workbook:{}".format(scoped_key))

        for candidate_id in candidate_ids:
            parent = nodes_by_id.get(candidate_id)
            if parent is not None and parent.get("kind") == "workbook":
                return _parent_value(parent)
        return None

    if kind not in _DATASOURCE_CHILDREN:
        return None

    datasource_ref = _ref_id(node.get("datasource"))
    workbook_ref = _ref_id(node.get("workbook"))
    keys = []

    scoped_key = _scoped_key(node)
    if scoped_key is not None:
        keys.append(scoped_key)
    if datasource_ref is not None:
        if workbook_ref is not None:
            keys.append("w{}.{}".format(workbook_ref, datasource_ref))
        keys.append(str(datasource_ref))

    for key in keys:
        parent = nodes_by_id.get("datasource:{}".format(key))
        if parent is not None and parent.get("kind") == "datasource":
            return _parent_value(parent)

    # Fallback for graph implementations whose node ids do not follow the
    # standard scoped-id convention.  Ambiguous ownership is left unknown.
    if datasource_ref is None:
        return None
    matches = []
    for candidate in datasources:
        candidate_ref = _ref_id(candidate.get("datasource"))
        if not _same_ref(candidate_ref, datasource_ref):
            continue
        if workbook_ref is not None and not _same_ref(
            _ref_id(candidate.get("workbook")), workbook_ref
        ):
            continue
        matches.append(candidate)
    if len(matches) == 1:
        return _parent_value(matches[0])
    return None


def _detail(node: Node) -> str:
    kind = node.get("kind")
    if kind in ("field", "calc"):
        parts = (_text(node.get("datatype")), _text(node.get("role")))
        return " / ".join(part for part in parts if part)
    if kind == "datasource":
        return _text(node.get("connectionKind"))
    return ""


def _used_by(graph: Graph, node: Node) -> int:
    # A workbook has no downstream workbook node, but represents one workbook
    # in its own right.
    if node.get("kind") == "workbook":
        return 1
    workbook_ids = {
        downstream["id"]
        for downstream in graph.downstream(_text(node.get("id")))
        if downstream.get("kind") == "workbook"
    }
    return len(workbook_ids)


def search(
    graph: Graph,
    q: str,
    types: Optional[List[str]] = None,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Search metadata nodes by name and, for calculations, by formula.

    Results are ranked by exact name match, name prefix, and finally general
    substring match.  Formula-only calculation matches use the substring rank.
    """
    if not q or limit <= 0:
        return []

    if types is None:
        allowed_kinds = _SEARCHABLE_KINDS
    else:
        requested = {types} if isinstance(types, str) else set(types)
        allowed_kinds = _SEARCHABLE_KINDS.intersection(requested)
    if not allowed_kinds:
        return []

    query = q.casefold()
    all_nodes = graph.nodes()
    nodes_by_id = {_text(node.get("id")): node for node in all_nodes}
    datasources = [
        node for node in all_nodes if node.get("kind") == "datasource"
    ]

    ranked: List[Tuple[int, str, str, Node]] = []
    for node in all_nodes:
        kind = _text(node.get("kind"))
        if kind not in allowed_kinds:
            continue

        name = _text(node.get("name"))
        folded_name = name.casefold()
        name_matches = query in folded_name
        formula_matches = kind == "calc" and query in _text(
            node.get("formula")
        ).casefold()
        if not name_matches and not formula_matches:
            continue

        if folded_name == query:
            rank = 0
        elif folded_name.startswith(query):
            rank = 1
        else:
            rank = 2

        node_id = _text(node.get("id"))
        ranked.append((rank, folded_name, node_id, node))

    ranked.sort(key=lambda item: (item[0], item[1], item[2]))

    results = []
    for _, _, _, node in ranked[:limit]:
        results.append(
            {
                "type": _text(node.get("kind")),
                "id": _text(node.get("id")),
                "name": _text(node.get("name")),
                "parent": _parent(node, nodes_by_id, datasources),
                "detail": _detail(node),
                "usedBy": _used_by(graph, node),
            }
        )
    return results


__all__ = ["search"]
