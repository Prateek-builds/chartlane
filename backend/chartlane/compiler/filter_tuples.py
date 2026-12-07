# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tuple filter: Keep Only / Exclude of exact combinations of dimension members.

Contract (a sheet filter)::

    {"kind": "tuples", "fields": ["Region", "Category"],
     "tuples": [["East", "Furniture"], ["West", None]], "exclude": false}

``fields`` are field names or dimension pills; each tuple has one value per field, in order. Keep Only keeps exactly
the listed combinations, Exclude removes exactly them (NOT (a=x AND b=y) OR ...), and a NULL member matches NULL.
It compiles to an OR of ANDs, which every dialect understands; each comparison is two-valued, so NOT is safe.
"""

from typing import Any, List, Optional

from sqlglot import exp

from .errors import FormulaError


def _two_valued_eq(info, value, literal) -> exp.Expression:
    from .filters import _is_not_null, _is_null, _require_sql

    field_sql = _require_sql(info)
    if value is None:
        return _is_null(field_sql)
    # "f = v AND f IS NOT NULL" is FALSE (never NULL) for a NULL field, so negating it keeps NULL rows
    return exp.And(
        this=exp.EQ(this=field_sql.copy(), expression=literal),
        expression=_is_not_null(field_sql),
    )


def _balanced_or(items: List[exp.Expression]) -> exp.Expression:
    """OR the items together as a balanced tree (a long left-deep chain would hit recursion limits)."""
    if len(items) == 1:
        return items[0]
    middle = len(items) // 2
    # Explicit parentheses at every level: the SQL text is parsed again by the dialect renderer, and without them a long
    # OR chain comes back as a left-deep tree (one recursion level per OR) that overflows the recursion limit
    return exp.Paren(this=exp.Or(this=_balanced_or(items[:middle]), expression=_balanced_or(items[middle:])))


def _big_threshold() -> int:
    from .dialects.big_tuples import THRESHOLD

    return THRESHOLD


def _marker(infos: list, rows: list, exclude: bool) -> exp.Expression:
    """One CHARTLANE_TUPLES(payload, field expressions...) call; the dialect render writes its clauses (see dialects/big_tuples.py)."""
    from .dialects.big_tuples import MARKER, encode

    for row in rows:
        if isinstance(row, (str, bytes)) or not isinstance(row, (list, tuple)) or len(row) != len(infos):
            raise FormulaError("Each tuple must list one value per field ({} values)".format(len(infos)), 0)
    payload = encode([info.type for info in infos], [list(row) for row in rows], exclude)
    return exp.Anonymous(this=MARKER, expressions=[exp.Literal.string(payload)] + [info.sql.copy() for info in infos])


def tuples_infos(specification: dict, ctx, selection_info) -> list:
    fields = specification.get("fields")
    if not isinstance(fields, (list, tuple)) or not fields:
        raise FormulaError("A tuples filter needs a non-empty fields list", 0)
    return [selection_info(entry, ctx) for entry in fields]


def tuples_condition(infos: list, specification: dict, dialect: str = "duckdb") -> Optional[exp.Expression]:
    from .filters import _literal, _require_sql

    for info in infos:
        _require_sql(info)
    rows: Any = specification.get("tuples")
    if rows is None:
        rows = []
    if isinstance(rows, (str, bytes)) or not isinstance(rows, (list, tuple)):
        raise FormulaError("A tuples filter's tuples must be a list", 0)
    exclude = bool(specification.get("exclude", False))

    if str(dialect).lower() != "duckdb" and len(rows) > _big_threshold():
        return _marker(infos, rows, exclude)
    seen, clauses = set(), []
    for row in rows:
        if isinstance(row, (str, bytes)) or not isinstance(row, (list, tuple)) or len(row) != len(infos):
            raise FormulaError(
                "Each tuple must list one value per field ({} values)".format(len(infos)), 0
            )
        key = tuple(repr(value) for value in row)
        if key in seen:
            continue
        seen.add(key)
        parts = [
            _two_valued_eq(info, value, None if value is None else _literal(value, info.type))
            for info, value in zip(infos, row)
        ]
        clause = parts[0]
        for part in parts[1:]:
            clause = exp.And(this=clause, expression=part)
        clauses.append(exp.Paren(this=clause))

    if not clauses:
        return exp.Boolean(this=bool(exclude))
    combined = exp.Paren(this=_balanced_or(clauses))
    return exp.Not(this=combined) if exclude else combined
