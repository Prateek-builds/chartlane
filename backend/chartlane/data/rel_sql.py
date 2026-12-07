# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile the relation used for one measure table of a relationship model."""

from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Tuple

from sqlglot import exp

from chartlane.data.model_sql import logical_sql
from chartlane.data.rel_graph import shortest_path


ColumnsOf = Callable[[Mapping[str, Any]], Iterable[Any]]
Relationship = Mapping[str, Any]
PathStep = Tuple[str, Relationship, str]

__all__ = ["relation_sql"]


_OPERATORS = {
    "=": exp.EQ,
    "<": exp.LT,
    ">": exp.GT,
    "<=": exp.LTE,
    ">=": exp.GTE,
    "!=": exp.NEQ,
}

_SWAPPED_OPERATORS = {
    "=": "=",
    "<": ">",
    ">": "<",
    "<=": ">=",
    ">=": "<=",
    "!=": "!=",
}


@dataclass
class _Side:
    logical_id: str
    alias: str
    select: str
    columns: List[str]


def _identifier(name: str) -> exp.Identifier:
    return exp.Identifier(this=name, quoted=True)


def _qualified_column(name: str, alias: str) -> exp.Column:
    # Construct the node directly so dots remain part of the column name.
    return exp.Column(this=_identifier(name), table=_identifier(alias))


def _logical(model: Mapping[str, Any], logical_id: str) -> Mapping[str, Any]:
    logical = next(
        (item for item in model.get("logical", []) if item.get("id") == logical_id),
        None,
    )
    if logical is None:
        raise ValueError(f"unknown logical table {logical_id}")
    return logical


def _column_names(columns: Iterable[Any]) -> List[str]:
    names: List[str] = []
    for column in columns:
        names.append(column if isinstance(column, str) else str(column[0]))
    return names


def _logical_columns(
    model: Mapping[str, Any], logical_id: str, columns_of: ColumnsOf
) -> List[str]:
    logical_columns = getattr(columns_of, "logical", None)
    if callable(logical_columns):
        return _column_names(logical_columns(logical_id))

    logical = _logical(model, logical_id)
    physical_id = logical["physical"]["root"]
    table = next(
        (item for item in model.get("tables", []) if item.get("id") == physical_id),
        None,
    )
    if table is None:
        raise ValueError(f"unknown physical table {physical_id}")
    return _column_names(columns_of(table))


def _make_side(
    model: Mapping[str, Any],
    logical_id: str,
    alias: str,
    columns_of: ColumnsOf,
    dialect: str,
) -> _Side:
    return _Side(
        logical_id=logical_id,
        alias=alias,
        select=logical_sql(model, logical_id, columns_of, dialect),
        columns=_logical_columns(model, logical_id, columns_of),
    )


def _is_relationship(value: Any) -> bool:
    return (
        isinstance(value, Mapping)
        and "from" in value
        and "to" in value
        and "on" in value
    )


def _relationship_in(step: Any) -> Optional[Relationship]:
    """Accept the node, edge, and step representations used by path helpers."""
    if isinstance(step, Mapping):
        # Prefer the contained relationship: a wrapper's from/to may describe
        # traversal direction rather than the relationship's original direction.
        for key in ("relationship", "rel", "edge", "via"):
            candidate = step.get(key)
            found = _relationship_in(candidate)
            if found is not None:
                return found
        return step if _is_relationship(step) else None

    if isinstance(step, (tuple, list)):
        for item in step:
            found = _relationship_in(item)
            if found is not None:
                return found
    return None


def _other_end(relationship: Relationship, current: str) -> str:
    if relationship.get("from") == current:
        return str(relationship["to"])
    if relationship.get("to") == current:
        return str(relationship["from"])
    raise ValueError("shortest_path returned a relationship outside the path")


def _relationship_between(
    model: Mapping[str, Any], left: str, right: str
) -> Optional[Relationship]:
    for relationship in model.get("relationships", []):
        if (
            relationship.get("from") == left
            and relationship.get("to") == right
        ) or (
            relationship.get("from") == right
            and relationship.get("to") == left
        ):
            return relationship
    return None


def _next_without_relationship(step: Any, current: str) -> Optional[str]:
    if isinstance(step, str):
        return step

    if isinstance(step, Mapping):
        if "from" in step and "to" in step:
            left, right = step["from"], step["to"]
            if left == current:
                return str(right)
            if right == current:
                return str(left)
        for key in ("next", "table", "logical", "logical_id", "node", "id"):
            if key in step:
                return str(step[key])
        return None

    if isinstance(step, (tuple, list)):
        endpoints = [item for item in step if isinstance(item, str)]
        if len(endpoints) == 1:
            return endpoints[0]
        if len(endpoints) == 2:
            left, right = endpoints
            if left == current:
                return right
            if right == current:
                return left
    return None


def _path_steps(
    model: Mapping[str, Any], root: str, target: str
) -> List[PathStep]:
    path_value = shortest_path(model, root, target)
    if path_value is None:
        raise ValueError(f"no relationship path from {root} to {target}")

    path = list(path_value)
    if not path:
        raise ValueError(f"no relationship path from {root} to {target}")

    # A node-only path may include or omit its starting node. Turn it into
    # endpoint pairs; edge-based paths already carry their relationships.
    if all(isinstance(item, str) for item in path):
        nodes = list(path)
        if nodes[0] != root:
            nodes.insert(0, root)
        path = list(zip(nodes, nodes[1:]))

    steps: List[PathStep] = []
    current = root
    for item in path:
        relationship = _relationship_in(item)
        if relationship is None:
            next_id = _next_without_relationship(item, current)
            if next_id is None:
                raise TypeError(f"unsupported shortest_path step {item!r}")
            relationship = _relationship_between(model, current, next_id)
            if relationship is None:
                raise ValueError(f"no relationship between {current} and {next_id}")
        else:
            next_id = _other_end(relationship, current)

        steps.append((current, relationship, next_id))
        current = next_id

    if current != target:
        raise ValueError(f"relationship path from {root} does not reach {target}")
    return steps


def _on_clause(
    relationship: Relationship,
    left_id: str,
    right_id: str,
    aliases: Mapping[str, str],
) -> Optional[exp.Expression]:
    forward = (
        relationship.get("from") == left_id
        and relationship.get("to") == right_id
    )
    backward = (
        relationship.get("from") == right_id
        and relationship.get("to") == left_id
    )
    if not forward and not backward:
        raise ValueError("relationship does not connect the path tables")

    condition: Optional[exp.Expression] = None
    for clause in relationship.get("on", []) or []:
        operator = clause.get("op")
        if operator not in _OPERATORS:
            raise ValueError(f"unsupported relationship operator {operator}")

        if forward:
            left_field = clause["left"]
            right_field = clause["right"]
        else:
            # Put the already-joined side first while preserving the original
            # comparison's meaning.
            left_field = clause["right"]
            right_field = clause["left"]
            operator = _SWAPPED_OPERATORS[operator]

        comparison = _OPERATORS[operator](
            this=_qualified_column(str(left_field), aliases[left_id]),
            expression=_qualified_column(str(right_field), aliases[right_id]),
        )
        condition = (
            comparison
            if condition is None
            else exp.And(this=condition, expression=comparison)
        )
    return condition


def _side_relation(side: _Side, dialect: str) -> str:
    alias = _identifier(side.alias).sql(dialect=dialect)
    return f"({side.select}) AS {alias}"


def relation_sql(
    model: Mapping[str, Any],
    root: str,
    others: Iterable[str],
    columns_of: ColumnsOf,
    dialect: str = "duckdb",
) -> Tuple[str, Dict[str, str]]:
    """Return the full-outer relation and its output-column ownership map."""
    sides = [_make_side(model, root, "r0", columns_of, dialect)]
    aliases = {root: "r0"}
    joined = {root}
    joins: List[Tuple[_Side, Optional[exp.Expression]]] = []

    for target in others:
        if target in joined:
            continue
        for left_id, relationship, right_id in _path_steps(model, root, target):
            if left_id not in joined:
                raise ValueError("relationship path is not in join order")
            if right_id in joined:
                continue

            side = _make_side(
                model, right_id, f"r{len(sides)}", columns_of, dialect
            )
            aliases[right_id] = side.alias
            condition = _on_clause(relationship, left_id, right_id, aliases)
            sides.append(side)
            joins.append((side, condition))
            joined.add(right_id)

    projections: List[str] = []
    field_table: Dict[str, str] = {}
    seen = set()

    for side in sides:
        for name in side.columns:
            key = name.casefold()
            output_name = (
                name if key not in seen else f"{name} ({side.logical_id})"
            )
            seen.add(key)
            projection = exp.Alias(
                this=_qualified_column(name, side.alias),
                alias=_identifier(output_name),
            )
            projections.append(projection.sql(dialect=dialect))
            field_table[output_name] = side.logical_id

    query = (
        f"SELECT {', '.join(projections)} "
        f"FROM {_side_relation(sides[0], dialect)}"
    )
    for side, condition in joins:
        query += f" FULL OUTER JOIN {_side_relation(side, dialect)}"
        if condition is not None:
            query += f" ON {condition.sql(dialect=dialect)}"

    return query, field_table
