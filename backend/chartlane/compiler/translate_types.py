# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Typing helpers of the translator."""

from dataclasses import dataclass, field
from typing import Any, Dict, Optional, Sequence, Set

from sqlglot import exp

from .errors import FormulaError


@dataclass
class Typed:
    sql: exp.Expression
    type: str
    is_agg: bool = False
    has_tablecalc: bool = False
    deps: Set[str] = field(default_factory=set)


def _quoted_column(name: str) -> exp.Expression:
    return exp.Column(this=exp.Identifier(this=name, quoted=True))


def _find_key(mapping: Dict[str, Any], name: str) -> Optional[str]:
    if name in mapping:
        return name
    folded = name.casefold()
    for key in mapping:
        if key.casefold() == folded:
            return key
    return None


def _merge_types(types: Sequence[str]) -> str:
    if not types:
        return "unknown"

    non_null = [item for item in types if item != "null"]
    if not non_null:
        return "null"

    known = [item for item in non_null if item != "unknown"]
    if not known:
        return "unknown"
    if all(item == known[0] for item in known):
        return known[0]

    unique = set(known)
    if unique.issubset({"integer", "real"}):
        return "real" if "real" in unique else "integer"
    if unique.issubset({"date", "datetime"}):
        return "datetime"
    return "unknown"


def _strict_merge(types: Sequence[str], pos: int, what: str) -> str:
    """Result type of branch values; Tableau rejects branches of unrelated types (string vs number ...)."""
    known = {t for t in types if t not in ("null", "unknown")}
    if len(known) > 1 and not (known <= {"integer", "real"} or known <= {"date", "datetime"}):
        raise FormulaError("{} must all have the same type (found {})".format(what, ", ".join(sorted(known))), pos)
    return _merge_types(types)


def _arithmetic_operand(sql: exp.Expression) -> exp.Expression:
    """Preserve the AST grouping when sqlglot renders nested arithmetic.

    The formula parser quite correctly discards redundant parentheses. When
    an arithmetic node is nested below another arithmetic node, however, the
    grouping is part of the AST and must be made explicit in the generated
    SQL. In particular, without this helper ``(quantity + 1) * 3`` can be
    rendered as ``quantity + 1 * 3``.
    """
    if isinstance(
        sql,
        (exp.Add, exp.Sub, exp.Mul, exp.Div, exp.Mod, exp.Pow),
    ):
        return exp.Paren(this=sql)
    return sql
