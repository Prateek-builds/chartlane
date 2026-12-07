# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile Tableau-style wildcard filters into portable SQL predicates."""
from sqlglot import exp

from chartlane.compiler.errors import FormulaError


_ESCAPE = "\\"


def wildcard_condition(field_sql: exp.Expression, wildcard: dict, exclude: bool) -> exp.Expression:
    """Return a NULL-safe condition for a contains/starts/ends/exact wildcard filter.

    LIKE metacharacters in the user's value are escaped so that only the
    wildcards added for the selected match mode have special meaning.
    """
    match = wildcard.get("match")
    value = wildcard.get("value", "")

    if match not in ("contains", "starts_with", "ends_with", "exactly"):
        raise FormulaError("Unsupported wildcard match")

    if match == "exactly":
        predicate = exp.EQ(
            this=field_sql,
            expression=exp.Literal.string(value),
        )
    else:
        escaped = (
            value.replace(_ESCAPE, _ESCAPE + _ESCAPE)
            .replace("%", _ESCAPE + "%")
            .replace("_", _ESCAPE + "_")
        )

        if match == "contains":
            pattern = "%" + escaped + "%"
        elif match == "starts_with":
            pattern = escaped + "%"
        else:
            pattern = "%" + escaped

        like = exp.Like(
            this=field_sql,
            expression=exp.Literal.string(pattern),
        )
        predicate = exp.Escape(
            this=like,
            expression=exp.Literal.string(_ESCAPE),
        )

    condition = exp.Coalesce(
        this=predicate,
        expressions=[exp.Boolean(this=False)],
    )
    return exp.Not(this=condition) if exclude else condition
