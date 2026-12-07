# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared date helpers for the calculation language."""
from typing import Optional

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx


def _string_literal(node: exp.Expression) -> Optional[str]:
    """Return a string literal's value, or None for SQL NULL."""
    while isinstance(node, exp.Paren):
        node = node.this
    if isinstance(node, exp.Null):
        return None
    if isinstance(node, exp.Literal) and node.args.get("is_string"):
        return str(node.this)
    raise ValueError("Date units and start_of_week must be string literals")


def _is_date_only(value: exp.Expression, ctx: Ctx) -> bool:
    """Best-effort input type detection so DATETRUNC/DATEADD can preserve DATE."""
    node = value
    while isinstance(node, exp.Paren):
        node = node.this

    if isinstance(node, exp.CurrentDate):
        return True

    if isinstance(node, exp.Cast):
        target = node.args.get("to")
        if target is not None:
            type_name = target.sql(dialect="duckdb").upper()
            if type_name == "DATE":
                return True
            if "TIMESTAMP" in type_name or type_name == "DATETIME":
                return False

    if isinstance(node, exp.Literal) and node.args.get("is_string"):
        text = str(node.this).strip()
        return ":" not in text and "T" not in text

    if isinstance(node, exp.Column):
        field_type = ctx.fields.get(node.name)
        if field_type:
            return field_type.lower() == "date"

    return False
