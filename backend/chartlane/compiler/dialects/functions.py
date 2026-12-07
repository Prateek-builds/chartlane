# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Rewrite DuckDB function expressions for the target SQL dialect."""

from typing import List, Optional, Tuple

from sqlglot import exp


_MYSQL_TRUNC_FORMATS = {
    "YEAR": ("%Y-01-01", "DATE"),
    "MONTH": ("%Y-%m-01", "DATE"),
    "DAY": ("%Y-%m-%d", "DATE"),
    "HOUR": ("%Y-%m-%d %H:00:00", "DATETIME"),
    "MINUTE": ("%Y-%m-%d %H:%i:00", "DATETIME"),
    "SECOND": ("%Y-%m-%d %H:%i:%S", "DATETIME"),
}


def _fn(name: str, *args: exp.Expression) -> exp.Anonymous:
    return exp.Anonymous(this=name, expressions=list(args))


def _unit(expression: Optional[exp.Expression]) -> str:
    if expression is None:
        return ""
    if isinstance(expression, exp.Literal):
        return str(expression.this).upper()
    return expression.name.upper()


def _interval_amount(expression: exp.Expression) -> exp.Expression:
    # DuckDB parses INTERVAL 3 DAY with a string literal for the amount.
    # Target date functions and MySQL's interval syntax require a number.
    if isinstance(expression, exp.Literal) and expression.is_string:
        text = str(expression.this)
        try:
            value = int(text)
        except ValueError:
            try:
                value = float(text)
            except ValueError:
                return expression
        return exp.Literal.number(value)
    return expression


def _date_add_parts(
    node: exp.Expression,
) -> Optional[Tuple[exp.Expression, exp.Expression, str]]:
    if isinstance(node, exp.DateAdd):
        date = node.this
        value = node.args.get("expression")
        unit = node.args.get("unit")
    elif isinstance(node, exp.Add) and isinstance(node.expression, exp.Interval):
        date = node.this
        value = node.expression
        unit = None
    else:
        return None

    if isinstance(value, exp.Interval):
        amount = value.this
        unit = value.args.get("unit")
    elif unit is not None:
        amount = value
    else:
        return None

    unit_name = _unit(unit)
    if amount is None or not unit_name:
        return None
    return date, _interval_amount(amount), unit_name


def _month_diff(
    start: exp.Expression, end: exp.Expression
) -> exp.Expression:
    years = exp.Paren(
        this=exp.Sub(this=_fn("YEAR", end), expression=_fn("YEAR", start))
    )
    months = exp.Paren(
        this=exp.Sub(this=_fn("MONTH", end), expression=_fn("MONTH", start))
    )
    return exp.Add(
        this=exp.Mul(this=years, expression=exp.Literal.number(12)),
        expression=months,
    )


def _mysql_date_trunc(node: exp.Expression) -> exp.Expression:
    unit = _unit(node.args.get("unit"))
    value = node.this

    if unit in _MYSQL_TRUNC_FORMATS:
        date_format, target_type = _MYSQL_TRUNC_FORMATS[unit]
        return exp.Cast(
            this=_fn("DATE_FORMAT", value, exp.Literal.string(date_format)),
            to=exp.DataType.build(target_type),
        )

    if unit == "WEEK":
        # WEEKDAY is zero on Monday, matching DuckDB's week truncation.
        return exp.Sub(
            this=_fn("DATE", value),
            expression=exp.Interval(
                this=_fn("WEEKDAY", value), unit=exp.Var(this="DAY")
            ),
        )

    if unit == "QUARTER":
        first_month = exp.Add(
            this=exp.Mul(
                this=exp.Paren(
                    this=exp.Sub(
                        this=_fn("QUARTER", value),
                        expression=exp.Literal.number(1),
                    )
                ),
                expression=exp.Literal.number(3),
            ),
            expression=exp.Literal.number(1),
        )
        return exp.Cast(
            this=_fn(
                "CONCAT",
                _fn("YEAR", value),
                exp.Literal.string("-"),
                first_month,
                exp.Literal.string("-01"),
            ),
            to=exp.DataType.build("DATE"),
        )

    return node


def _concat_parts(node: exp.Expression) -> List[exp.Expression]:
    if isinstance(node, exp.DPipe):
        return _concat_parts(node.this) + _concat_parts(node.expression)
    if type(node) is exp.Concat:
        parts = node.args.get("expressions")
        if parts is not None:
            return list(parts)
        return [
            part
            for part in (node.args.get("this"), node.args.get("expression"))
            if isinstance(part, exp.Expression)
        ]
    return [node]


def _convert(node: exp.Expression, dialect: str) -> exp.Expression:
    # DuckDB DATE_TRUNC may be parsed as TimestampTrunc rather than DateTrunc.
    if isinstance(node, (exp.DateTrunc, exp.TimestampTrunc)):
        if dialect == "mysql":
            return _mysql_date_trunc(node)
        unit = _unit(node.args.get("unit"))
        if unit and not node.args.get("zone"):
            return _fn("DATE_TRUNC", exp.Literal.string(unit), node.this)
        return node

    if isinstance(node, exp.DateDiff):
        end, start = node.this, node.expression
        unit = _unit(node.args.get("unit"))
        if dialect == "trino":
            return _fn(
                "DATE_DIFF", exp.Literal.string(unit or "DAY"), start, end
            )
        if dialect in ("exasol", "mysql"):
            if unit == "MONTH":
                return _month_diff(start, end)
            if unit == "DAY":
                name = "DAYS_BETWEEN" if dialect == "exasol" else "DATEDIFF"
                return _fn(name, end, start)
        return node

    addition = _date_add_parts(node)
    if addition is not None:
        date, amount, unit = addition
        if dialect == "exasol" and unit == "DAY":
            return _fn("ADD_DAYS", date, amount)
        if dialect == "trino":
            return _fn("DATE_ADD", exp.Literal.string(unit), amount, date)
        if dialect == "mysql":
            return exp.Add(
                this=date,
                expression=exp.Interval(
                    this=amount, unit=exp.Var(this=unit)
                ),
            )
        return node

    # TRY_CAST for mysql / postgres is handled by parity_cast (guarded casts; a plain CAST where no guard is needed)

    if isinstance(node, exp.Length) and dialect == "mysql":
        return _fn("CHAR_LENGTH", node.this)

    if isinstance(node, exp.StrPosition):
        string = node.this
        needle = node.args.get("substr")
        if needle is None:
            needle = node.args.get("expression")
        if needle is None:
            return node
        if dialect == "mysql":
            return _fn("LOCATE", needle, string)
        if dialect == "exasol":
            return _fn("INSTR", string, needle)
        if dialect == "trino":
            return _fn("STRPOS", string, needle)
        return node

    if isinstance(node, exp.Substring) and dialect == "exasol":
        args = [node.this]
        for key in ("start", "length"):
            value = node.args.get(key)
            if value is not None:
                args.append(value)
        return _fn("SUBSTRING", *args)

    if dialect == "mysql" and (
        isinstance(node, exp.DPipe) or type(node) is exp.Concat
    ):
        return _fn("CONCAT", *_concat_parts(node))

    is_regexp = isinstance(node, exp.RegexpLike) or (
        isinstance(node, exp.Anonymous)
        and node.name.upper() in ("REGEXP_MATCHES", "REGEXP_LIKE")
    )
    if is_regexp:
        if isinstance(node, exp.Anonymous):
            arguments = node.expressions[:2]
            if len(arguments) != 2:
                return node
            string, pattern = arguments
        else:
            string, pattern = node.this, node.expression
        if dialect == "postgres":
            return exp.RegexpLike(this=string, expression=pattern)
        return _fn("REGEXP_LIKE", string, pattern)

    return node


def _rewrite(node: exp.Expression, dialect: str) -> exp.Expression:
    # Bottom-up rewriting also handles functions nested inside replacements'
    # original arguments without revisiting detached nodes.
    for key, value in list(node.args.items()):
        if isinstance(value, exp.Expression):
            node.set(key, _rewrite(value, dialect))
        elif isinstance(value, list):
            node.set(
                key,
                [
                    _rewrite(item, dialect)
                    if isinstance(item, exp.Expression)
                    else item
                    for item in value
                ],
            )
    return _convert(node, dialect)


def adapt_functions(tree: exp.Expression, dialect: str) -> exp.Expression:
    """Return a tree whose DuckDB functions render correctly for *dialect*."""
    dialect = dialect.lower()
    if dialect == "postgresql":
        dialect = "postgres"
    if dialect == "duckdb":
        return tree
    from chartlane.compiler.dialects.parity import adapt_parity
    return adapt_parity(_rewrite(tree.copy(), dialect), dialect)


__all__ = ["adapt_functions"]
