# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Translate operators and branching expressions into typed SQL expressions."""

from typing import List, Optional, Tuple

from sqlglot import exp

from .ast import BinOp, Case, If, In, Unary
from .errors import FormulaError
from .funcdef import sql_template
from .translate_types import Typed, _arithmetic_operand, _strict_merge


class OperatorMixin:
    def _arithmetic(
        self, node: BinOp, left: Typed, right: Typed
    ) -> Tuple[exp.Expression, str]:
        op = node.op
        left_type = left.type
        right_type = right.type
        numeric = {"integer", "real"}
        dates = {"date", "datetime"}
        left_sql = _arithmetic_operand(left.sql)
        right_sql = _arithmetic_operand(right.sql)

        if op == "+" and {left_type, right_type} <= {"string", "null"} and "string" in (left_type, right_type):
            return exp.DPipe(this=left_sql, expression=right_sql), "string"

        if op == "-" and left_type in dates and right_type in dates:
            # days between the two values; whole days for dates, fractional for datetimes
            if left_type == right_type == "date":
                return exp.DateDiff(this=left_sql, expression=right_sql, unit=exp.var("day")), "integer"
            seconds = exp.DateDiff(this=left_sql, expression=right_sql, unit=exp.var("second"))
            return exp.Div(this=exp.Paren(this=seconds), expression=exp.Literal.number("86400.0")), "real"

        def _plus_days(date_sql, days_sql, date_type, cls):
            # "date + n" is n days on every database: the same INTERVAL form DATEADD('day', ...) uses (the dialect
            # adapters turn it into DATE_ADD / DATEADD / + INTERVAL); a plain "+ n" is not valid on Trino or MySQL
            days = exp.Mul(
                this=exp.Interval(this=exp.Literal.string("1"), unit=exp.var("DAY")),
                expression=exp.Paren(this=days_sql),
            )
            moved = cls(this=date_sql, expression=days)
            if date_type == "date":
                moved = exp.Cast(this=exp.Paren(this=moved), to=exp.DataType.build("DATE"))
            return moved, date_type

        if op in ("+", "-") and left_type in dates and right_type in numeric:
            return _plus_days(left_sql, right_sql, left_type, exp.Add if op == "+" else exp.Sub)

        if op == "+" and left_type in numeric and right_type in dates:
            return _plus_days(right_sql, left_sql, right_type, exp.Add)

        if left_type == "null" and right_type in numeric:
            left_type = right_type
        if right_type == "null" and left_type in numeric:
            right_type = left_type
        if left_type == "unknown":
            left_type = "real"
        if right_type == "unknown":
            right_type = "real"

        if left_type == right_type == "null":
            type_name = "real" if op in ("/", "^") else "null"
        elif left_type not in numeric or right_type not in numeric:
            raise FormulaError(
                "Operator {} does not support {} and {}".format(
                    op, left.type, right.type
                ),
                node.pos,
            )
        elif op in ("/", "^"):
            type_name = "real"
        else:
            type_name = (
                "real"
                if "real" in (left_type, right_type)
                else "integer"
            )

        classes = {
            "+": exp.Add,
            "-": exp.Sub,
            "*": exp.Mul,
            "/": exp.Div,
            "%": exp.Mod,
            "^": exp.Pow,
        }
        if op not in classes:
            raise FormulaError("Unsupported operator {}".format(op), node.pos)

        # DuckDB returns infinity for floating-point division by zero. The
        # calculation language instead treats an undefined division as NULL.
        # NULLIF also handles computed zero denominators without changing the
        # result for ordinary division.
        if op == "/":
            right_sql = exp.Nullif(
                this=right_sql,
                expression=exp.Literal.number(0),
            )

        if op == "^":
            # a negative base with a fractional exponent, or 0 to a negative power, is NULL (never NaN/inf)
            return (
                sql_template(
                    "CASE WHEN {0} < 0 AND {1} <> FLOOR({1}) THEN NULL WHEN {0} = 0 AND {1} < 0 THEN NULL "
                    "ELSE POWER({0}, {1}) END",
                    left_sql,
                    right_sql,
                ),
                type_name,
            )

        return (
            classes[op](this=left_sql, expression=right_sql),
            type_name,
        )

    def _translate_binop(self, node: BinOp, result_mode: bool) -> Typed:
        left = self._translate(node.left, result_mode)
        right = self._translate(node.right, result_mode)
        parts = [left, right]
        self._check_mix(parts, result_mode, node.pos)

        comparisons = {
            "=": exp.EQ,
            "!=": exp.NEQ,
            "<": exp.LT,
            "<=": exp.LTE,
            ">": exp.GT,
            ">=": exp.GTE,
        }
        if node.op in comparisons:
            sql = comparisons[node.op](this=left.sql, expression=right.sql)
            type_name = "boolean"
        elif node.op in ("AND", "OR"):
            # a grouped right operand of the same operator keeps its parentheses in the SQL text: without them a balanced
            # tree of a long OR / AND list prints flat and is parsed back left-deep (one recursion level per item)
            operator = exp.And if node.op == "AND" else exp.Or
            right_sql = exp.Paren(this=right.sql) if isinstance(right.sql, operator) else right.sql
            sql = operator(this=left.sql, expression=right_sql)
            type_name = "boolean"
        else:
            sql, type_name = self._arithmetic(node, left, right)

        return self._combine(sql, type_name, parts)

    def _translate_unary(self, node: Unary, result_mode: bool) -> Typed:
        operand = self._translate(node.operand, result_mode)
        if node.op == "NOT":
            sql = exp.Not(this=exp.Paren(this=operand.sql))
            type_name = "boolean"
        elif node.op == "-":
            if operand.type not in ("integer", "real", "null", "unknown"):
                raise FormulaError(
                    "Unary minus requires a numeric argument", node.pos
                )
            sql = exp.Neg(this=_arithmetic_operand(operand.sql))
            type_name = "real" if operand.type == "unknown" else operand.type
        else:
            raise FormulaError(
                "Unsupported unary operator {}".format(node.op), node.pos
            )
        return self._combine(sql, type_name, [operand])

    def _translate_in(self, node: In, result_mode: bool) -> Typed:
        value = self._translate(node.expr, result_mode)
        items = [self._translate(item, result_mode) for item in node.items]
        parts = [value] + items
        self._check_mix(parts, result_mode, node.pos)

        sql: exp.Expression = exp.In(
            this=value.sql, expressions=[item.sql for item in items]
        )
        if node.negate:
            sql = exp.Not(this=exp.Paren(this=sql))
        return self._combine(sql, "boolean", parts)

    def _translate_if(self, node: If, result_mode: bool) -> Typed:
        parts: List[Typed] = []
        ifs: List[exp.Expression] = []
        value_types: List[str] = []

        for condition_node, value_node in node.branches:
            condition = self._translate(condition_node, result_mode)
            if condition.type not in ("boolean", "null", "unknown"):
                raise FormulaError("IF test must be a boolean", node.pos)
            value = self._translate(value_node, result_mode)
            parts.extend([condition, value])
            value_types.append(value.type)
            ifs.append(exp.If(this=condition.sql, true=value.sql))

        else_value: Optional[Typed] = None
        if node.else_ is not None:
            else_value = self._translate(node.else_, result_mode)
            parts.append(else_value)
            value_types.append(else_value.type)
        else:
            value_types.append("null")

        self._check_mix(parts, result_mode, node.pos)
        sql = exp.Case(
            ifs=ifs,
            default=else_value.sql if else_value is not None else None,
        )
        return self._combine(sql, _strict_merge(value_types, node.pos, "IF branches"), parts)

    def _translate_case(self, node: Case, result_mode: bool) -> Typed:
        parts: List[Typed] = []
        base: Optional[Typed] = None
        if node.expr is not None:
            base = self._translate(node.expr, result_mode)
            parts.append(base)

        ifs: List[exp.Expression] = []
        value_types: List[str] = []
        for when_node, value_node in node.whens:
            when_value = self._translate(when_node, result_mode)
            result_value = self._translate(value_node, result_mode)
            parts.extend([when_value, result_value])
            value_types.append(result_value.type)
            ifs.append(exp.If(this=when_value.sql, true=result_value.sql))

        else_value: Optional[Typed] = None
        if node.else_ is not None:
            else_value = self._translate(node.else_, result_mode)
            parts.append(else_value)
            value_types.append(else_value.type)
        else:
            value_types.append("null")

        self._check_mix(parts, result_mode, node.pos)
        sql = exp.Case(
            this=base.sql if base is not None else None,
            ifs=ifs,
            default=else_value.sql if else_value is not None else None,
        )
        return self._combine(sql, _strict_merge(value_types, node.pos, "CASE branches"), parts)
