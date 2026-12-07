# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Date rewrites that preserve DuckDB semantics on the target dialects."""

from sqlglot import exp

from chartlane.compiler.dialects.parity import UnsupportedForDialect


_PARTS = {
    "year": "YEAR",
    "month": "MONTH",
    "day": "DAY",
    "quarter": "QUARTER",
    "hour": "HOUR",
    "minute": "MINUTE",
    "second": "SECOND",
}


def _fn(name, *args):
    return exp.Anonymous(this=name, expressions=list(args))


def _unit(expression):
    if isinstance(expression, exp.Literal):
        return str(expression.this).lower()
    if isinstance(expression, exp.Var):
        return expression.name.lower()
    return ""


def _extract(part, value):
    return exp.Extract(this=exp.Var(this=part), expression=value)


def _date_part(node, dialect):
    args = node.expressions
    if len(args) != 2:
        raise UnsupportedForDialect("DATE_PART requires two arguments")
    unit, value = _unit(args[0]), args[1]

    if unit in _PARTS:
        part = _PARTS[unit]
        return _fn(part, value) if dialect == "mysql" else _extract(part, value)
    if unit != "dow":
        raise UnsupportedForDialect(
            "Unsupported DATE_PART unit for {}: {!r}".format(dialect, unit)
        )

    if dialect == "postgres":
        return _extract("DOW", value)
    if dialect == "trino":
        return exp.Mod(
            this=_fn("DAY_OF_WEEK", value), expression=exp.Literal.number(7)
        )
    if dialect == "mysql":
        return exp.Sub(
            this=_fn("DAYOFWEEK", value), expression=exp.Literal.number(1)
        )
    if dialect == "exasol":
        # 1900-01-07 was a Sunday. The outer MOD also handles dates before it.
        anchor = exp.Date(this=exp.Literal.string("1900-01-07"))
        days = _fn("DAYS_BETWEEN", value, anchor)
        inner = _fn("MOD", days, exp.Literal.number(7))
        return _fn(
            "MOD",
            exp.Add(this=inner, expression=exp.Literal.number(7)),
            exp.Literal.number(7),
        )
    raise UnsupportedForDialect("DATE_PART('dow') is unsupported for " + dialect)


def _diff_parts(node):
    """Return (unit, start, end) for native or already-rewritten DATE_DIFF."""
    if isinstance(node, exp.DateDiff):
        return _unit(node.args.get("unit")), node.expression, node.this
    if (
        isinstance(node, exp.Anonymous)
        and node.name.upper() == "DATE_DIFF"
        and len(node.expressions) == 3
    ):
        unit, start, end = node.expressions
        return _unit(unit), start, end
    return None


def _postgres_diff(unit, start, end):
    years = exp.Sub(
        this=_extract("YEAR", end.copy()),
        expression=_extract("YEAR", start.copy()),
    )
    if unit == "year":
        value = years
    else:
        months = exp.Sub(
            this=_extract("MONTH", end.copy()),
            expression=_extract("MONTH", start.copy()),
        )
        value = exp.Add(
            this=exp.Mul(
                this=exp.Paren(this=years), expression=exp.Literal.number(12)
            ),
            expression=exp.Paren(this=months),
        )
    return exp.Cast(this=value, to=exp.DataType.build("BIGINT"))


def _strptime(node, dialect):
    """DuckDB (TRY_)STRPTIME(text, format) -> sqlglot's StrToTime so each dialect gets its own parser function.

    DuckDB's TRY_STRPTIME gives NULL for text that does not match; Trino's DATE_PARSE raises, so it is wrapped in TRY()."""
    args = node.expressions
    if len(args) != 2:
        raise UnsupportedForDialect("STRPTIME requires two arguments")
    safe = node.name.upper() == "TRY_STRPTIME"
    parsed = exp.StrToTime(this=args[0], format=args[1], safe=safe)
    if dialect == "trino" and safe:
        return _fn("TRY", parsed)
    return parsed


_EXASOL_ADD = {"DAY": "ADD_DAYS", "WEEK": "ADD_WEEKS", "MONTH": "ADD_MONTHS", "YEAR": "ADD_YEARS",
               "HOUR": "ADD_HOURS", "MINUTE": "ADD_MINUTES", "SECOND": "ADD_SECONDS"}


def _interval_arithmetic(node, dialect):
    """`date +/- INTERVAL (n) UNIT` with a non-literal n (DuckDB's spelling) for the other dialects.

    sqlglot cannot render a computed interval on Postgres/Trino/Exasol (the amount is dropped)."""
    interval = node.expression if isinstance(node, (exp.Add, exp.Sub)) else None
    if not isinstance(interval, exp.Interval):
        return node
    amount, unit = interval.this, interval.args.get("unit")
    if amount is None or unit is None or isinstance(amount, exp.Literal):
        return node
    unit_name = str(unit.name).upper() if hasattr(unit, "name") else ""
    if unit_name.endswith("S"):
        unit_name = unit_name[:-1]
    inner = amount.this if isinstance(amount, exp.Paren) else amount
    negative = isinstance(node, exp.Sub)
    signed = exp.Neg(this=exp.Paren(this=inner.copy())) if negative else inner.copy()
    if dialect == "postgres":
        one = exp.Interval(this=exp.Literal.string("1"), unit=exp.Var(this=unit_name))
        return exp.Add(this=node.this, expression=exp.Mul(this=exp.Paren(this=signed), expression=one))
    if dialect == "trino":
        return _fn("DATE_ADD", exp.Literal.string(unit_name.lower()), signed, node.this)
    if dialect == "exasol" and unit_name in _EXASOL_ADD:
        return _fn(_EXASOL_ADD[unit_name], node.this, signed)
    return node


def _convert(node, dialect):
    if isinstance(node, (exp.Add, exp.Sub)) and dialect in ("postgres", "trino", "exasol"):
        node = _interval_arithmetic(node, dialect)
    if isinstance(node, exp.Anonymous) and node.name.upper() == "DATE_PART":
        return _date_part(node, dialect)
    if isinstance(node, exp.Anonymous) and node.name.upper() in ("TRY_STRPTIME", "STRPTIME"):
        return _strptime(node, dialect)

    if dialect not in ("trino", "postgres"):
        return node
    parts = _diff_parts(node)
    if parts is None:
        return node
    unit, start, end = parts
    if unit not in ("month", "year") or start is None or end is None:
        return node
    if dialect == "postgres":
        return _postgres_diff(unit, start, end)

    # Trino's plain DATE_DIFF counts complete units; truncation makes it count
    # calendar boundaries instead, including for negative differences.
    return _fn(
        "DATE_DIFF",
        exp.Literal.string(unit),
        _fn("DATE_TRUNC", exp.Literal.string(unit), start),
        _fn("DATE_TRUNC", exp.Literal.string(unit), end),
    )


def _rewrite(node, dialect):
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


def adapt(tree, dialect):
    dialect = dialect.lower()
    if dialect == "postgresql":
        dialect = "postgres"
    if dialect == "duckdb":
        return tree
    return _rewrite(tree, dialect)


__all__ = ["adapt"]
