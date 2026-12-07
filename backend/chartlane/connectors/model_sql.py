# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Connector previews backed by the shared data-model SQL compiler."""

from collections.abc import Mapping as MappingABC, Sequence as SequenceABC
from copy import deepcopy
from typing import Any, Callable, Iterable, List, Mapping, Optional, Set

from sqlglot import expressions as exp

from chartlane.data.model_sql import logical_sql

__all__ = [
    "logical_table_sql",
    "relationship_preview_sql",
    "validate_model_sql",
]

_OPERATORS = frozenset(("=", "<", ">", "<=", ">=", "!="))
_JOIN_TYPES = {"inner": "INNER", "left": "LEFT", "right": "RIGHT", "full": "FULL"}

ColumnsOf = Callable[[Mapping[str, Any]], Iterable[Any]]
ExpandWildcard = Callable[[str, Optional[str]], List[str]]


def _quote(value: str, dialect: str) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError("identifiers must be non-empty strings")
    return exp.Identifier(this=value, quoted=True).sql(dialect=dialect)


def _list(value: Any, label: str) -> List[Any]:
    if value is None:
        return []
    if isinstance(value, (str, bytes)) or not isinstance(value, SequenceABC):
        raise ValueError("%s must be a list" % label)
    return list(value)


def _known_id(value: Any, known: Set[str], label: str) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError("%s must be a non-empty id" % label)
    if value not in known:
        raise ValueError("unknown %s: %s" % (label, value))
    return value


def _operator(value: Any) -> str:
    if not isinstance(value, str) or value.strip() not in _OPERATORS:
        raise ValueError("unsupported operator: %r" % (value,))
    return value.strip()


def _clauses(value: Any, label: str, required: bool = False, formulas: bool = False) -> None:
    clauses = _list(value, label)
    if required and not clauses:
        raise ValueError("%s must not be empty" % label)
    for clause in clauses:
        if not isinstance(clause, MappingABC):
            raise ValueError("each %s entry must be an object" % label)
        for side in ("left", "right"):
            field = clause.get(side)
            if formulas and isinstance(field, MappingABC):
                # a join calculation: {"formula": "..."} in place of a column name
                formula = field.get("formula")
                if not isinstance(formula, str) or not formula.strip():
                    raise ValueError("%s %s calculation must not be empty" % (label, side))
                continue
            if not isinstance(field, str) or not field.strip():
                raise ValueError("%s %s field must not be empty" % (label, side))
        _operator(clause.get("op"))


def _ids(items: SequenceABC, label: str) -> Set[str]:
    result: Set[str] = set()
    for item in items:
        if not isinstance(item, MappingABC):
            raise ValueError("each %s entry must be an object" % label)
        identifier = item.get("id")
        if not isinstance(identifier, str) or not identifier:
            raise ValueError("%s entries require a non-empty id" % label)
        if identifier in result:
            raise ValueError("duplicate id: %s" % identifier)
        result.add(identifier)
    return result


def validate_model_sql(model: Mapping[str, Any]) -> None:
    """Validate references and operators without requiring a connection."""
    if not isinstance(model, MappingABC):
        raise ValueError("model must be an object")
    tables = _list(model.get("tables"), "tables")
    logicals = _list(model.get("logical"), "logical")
    relationships = _list(model.get("relationships"), "relationships")
    table_ids = _ids(tables, "tables")
    logical_ids = _ids(logicals, "logical")

    for logical in logicals:
        physical = logical.get("physical")
        if not isinstance(physical, MappingABC):
            raise ValueError("logical table %s requires physical" % logical["id"])
        root = _known_id(physical.get("root"), table_ids, "root table")
        available = {root}
        for join in _list(physical.get("joins"), "joins"):
            if not isinstance(join, MappingABC):
                raise ValueError("each join must be an object")
            left = _known_id(join.get("left"), table_ids, "join left table")
            right = _known_id(join.get("right"), table_ids, "join right table")
            if left not in available:
                raise ValueError("join left table is not available: %s" % left)
            join_type = join.get("type", "inner")
            if not isinstance(join_type, str) or join_type.strip().lower() not in _JOIN_TYPES:
                raise ValueError("unsupported join type: %r" % (join_type,))
            _clauses(join.get("on"), "join clauses", formulas=True)
            available.add(right)

        pivots = _list(physical.get("pivots"), "pivots")
        _ids(pivots, "pivots")
        for pivot in pivots:
            columns = pivot.get("columns")
            if not isinstance(columns, list) or not columns or not all(isinstance(c, str) and c for c in columns):
                raise ValueError("a pivot needs a list of column names")
            for key in ("names", "values"):
                if key in pivot and (not isinstance(pivot[key], str) or not pivot[key].strip()):
                    raise ValueError("pivot %s field name must be text" % key)

        unions = _list(physical.get("unions"), "unions")
        _ids(unions, "unions")
        for union in unions:
            manual = union.get("tables")
            wildcard = union.get("wildcard")
            if manual is not None and wildcard is not None:
                raise ValueError("a union cannot have both tables and wildcard")
            if manual is not None:
                members = _list(manual, "union tables")
                if not members:
                    raise ValueError("manual union tables must not be empty")
                for member in members:
                    _known_id(member, table_ids, "union table")
            elif wildcard is not None:
                if not isinstance(wildcard, MappingABC):
                    raise ValueError("union wildcard must be an object")
                pattern = wildcard.get("pattern")
                if not isinstance(pattern, str) or not pattern:
                    raise ValueError("union wildcard requires a pattern")
                folder = wildcard.get("folder")
                if folder is not None and not isinstance(folder, str):
                    raise ValueError("union wildcard folder must be a string")
            else:
                raise ValueError("union requires tables or wildcard")

    for relationship in relationships:
        if not isinstance(relationship, MappingABC):
            raise ValueError("each relationship must be an object")
        from_id = _known_id(relationship.get("from"), logical_ids, "relationship from")
        to_id = _known_id(relationship.get("to"), logical_ids, "relationship to")
        if from_id == to_id:
            raise ValueError("a relationship cannot connect a logical table to itself")
        _clauses(relationship.get("on"), "relationship clauses", required=True)
        for key, allowed in (
            ("cardinality", {"one", "many"}),
            ("integrity", {"all", "some"}),
        ):
            options = relationship.get(key)
            if options is None:
                continue
            if not isinstance(options, MappingABC):
                raise ValueError("relationship %s must be an object" % key)
            for side in ("from", "to"):
                if side in options and options[side] not in allowed:
                    raise ValueError("invalid relationship %s value" % key)


def _copy_with_expanded_unions(
    model: Mapping[str, Any],
    expand_wildcard: Optional[ExpandWildcard],
) -> Mapping[str, Any]:
    copied = deepcopy(model)
    table_ids = {table["id"] for table in copied.get("tables") or []}

    for logical in copied.get("logical") or []:
        physical = logical.get("physical") or {}
        for union in physical.get("unions") or []:
            if "wildcard" not in union:
                continue
            if expand_wildcard is None or not callable(expand_wildcard):
                raise ValueError("wildcard unions need an expander")

            wildcard = union["wildcard"]
            expanded = expand_wildcard(
                wildcard["pattern"], wildcard.get("folder")
            )
            if expanded is None or isinstance(expanded, (str, bytes)):
                raise ValueError("expand_wildcard must return table ids")
            try:
                members = list(expanded)
            except TypeError as exc:
                raise ValueError("expand_wildcard must return table ids") from exc

            for member in members:
                _known_id(member, table_ids, "union table")
            union["tables"] = members
            del union["wildcard"]

    return copied


def logical_table_sql(
    model: Mapping[str, Any],
    logical_id: str,
    columns_of: ColumnsOf,
    dialect: str,
    expand_wildcard: Optional[ExpandWildcard] = None,
) -> str:
    """Build a standalone SELECT using the shared data-layer builder."""
    model_copy = _copy_with_expanded_unions(model, expand_wildcard)
    return logical_sql(model_copy, logical_id, columns_of, dialect)


def relationship_preview_sql(
    model: Mapping[str, Any],
    relationship_index: int,
    columns_of: ColumnsOf,
    dialect: str,
    limit: int,
    expand_wildcard: Optional[ExpandWildcard] = None,
) -> str:
    """Build a row preview; sheet execution applies relationship semantics later."""
    if isinstance(relationship_index, bool) or not isinstance(relationship_index, int):
        raise ValueError("relationship_index must be an integer")
    relationships = model.get("relationships") or []
    if relationship_index < 0 or relationship_index >= len(relationships):
        raise ValueError("relationship index is out of range")
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 0:
        raise ValueError("limit must be a non-negative integer")

    relationship = relationships[relationship_index]
    left_sql = logical_table_sql(
        model,
        relationship["from"],
        columns_of,
        dialect,
        expand_wildcard=expand_wildcard,
    )
    right_sql = logical_table_sql(
        model,
        relationship["to"],
        columns_of,
        dialect,
        expand_wildcard=expand_wildcard,
    )

    terms = []
    for clause in relationship.get("on") or []:
        terms.append(
            "l_from.%s %s l_to.%s"
            % (
                _quote(clause["left"], dialect),
                _operator(clause["op"]),
                _quote(clause["right"], dialect),
            )
        )
    condition = " AND ".join(terms) if terms else "TRUE"

    return "SELECT * FROM (%s) AS l_from LEFT JOIN (%s) AS l_to ON %s LIMIT %d" % (
        left_sql,
        right_sql,
        condition,
        limit,
    )
