# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Additional date rewrites for parity with DuckDB on the target databases."""

from sqlglot import exp

from chartlane.compiler.dialects.parity import UnsupportedForDialect


_TIME_PARTS = {"TIMEFROMPARTS", "MAKETIME"}
_DATEADD_UNITS = {
    "YEAR",
    "MONTH",
    "DAY",
    "WEEK",
    "QUARTER",
    "HOUR",
    "MINUTE",
    "SECOND",
    "MILLISECOND",
    "MICROSECOND",
}
_TEMPORAL_FUNCTIONS = {
    "DATE",
    "DATETIME",
    "TIMESTAMP",
    "DATEADD",
    "DATESUB",
    "DATETRUNC",
    "CURRENTDATE",
    "CURRENTTIMESTAMP",
}
_TEMPORAL_TYPES = {
    "DATE",
    "DATETIME",
    "TIMESTAMP",
    "TIMESTAMPNTZ",
    "TIMESTAMPLTZ",
    "TIMESTAMPTZ",
}
_MYSQL_DIFF_UNITS = {
    "%Y-%m-%d %H:00:00": "HOUR",
    "%Y-%m-%d %H:%i:00": "MINUTE",
    "%Y-%m-%d %H:%i:%S": "SECOND",
    "%Y-%m-%d %H:%i:%s": "SECOND",
}


def _fn(name, *args):
    return exp.Anonymous(this=name, expressions=list(args))


def _unwrap_paren(value):
    while isinstance(value, exp.Paren):
        value = value.this
    return value


def _function_name(node):
    """Return a normalised name for both anonymous and typed sqlglot functions."""
    if isinstance(node, exp.Anonymous):
        name = node.name
    elif isinstance(node, exp.Func):
        name = node.__class__.__name__
    else:
        return ""
    return "".join(char for char in str(name).upper() if char.isalnum())


def _positional_args(node):
    if isinstance(node, exp.Anonymous):
        return list(node.expressions)
    if isinstance(node, exp.TimeFromParts):
        # DuckDB's MAKE_TIME(h, m, s) parses to TimeFromParts(hour=, min=, sec=)
        return [node.args[k] for k in ("hour", "min", "sec") if isinstance(node.args.get(k), exp.Expression)]

    args = []
    for key in ("this", "expression"):
        value = node.args.get(key)
        if isinstance(value, exp.Expression):
            args.append(value)
    values = node.args.get("expressions")
    if isinstance(values, list):
        args.extend(value for value in values if isinstance(value, exp.Expression))
    return args


def _cast_type_name(node):
    if not isinstance(node, (exp.Cast, exp.TryCast)):
        return ""
    target = node.args.get("to")
    if not isinstance(target, exp.DataType):
        return ""
    kind = target.this
    name = getattr(kind, "name", None)
    return name.upper() if isinstance(name, str) else str(kind).upper()


def _ensure_cast(value, type_name):
    if isinstance(value, (exp.Cast, exp.TryCast)):
        value.set("to", exp.DataType.build(type_name))
        return value
    return exp.Cast(this=value, to=exp.DataType.build(type_name))


def _as_paren(value):
    return value if isinstance(value, exp.Paren) else exp.Paren(this=value)


def _interval_scale(interval):
    amount = interval.this
    if not isinstance(amount, exp.Literal):
        return None
    try:
        return int(str(amount.this).strip())
    except (TypeError, ValueError):
        return None


def _interval_unit(interval):
    unit = interval.args.get("unit")
    if unit is None:
        return ""
    name = getattr(unit, "name", None)
    if not isinstance(name, str):
        name = str(getattr(unit, "this", unit))
    name = name.upper()
    return name[:-1] if name.endswith("S") else name


def _build_date_add(node, amount, unit_name, scale=1):
    # Quarter and week are emitted by the compiler as INTERVAL '3' MONTH and
    # INTERVAL '7' DAY respectively, so retain a non-unit interval multiplier.
    if scale != 1:
        scaled = exp.Mul(
            this=exp.Literal.number(scale), expression=_as_paren(amount)
        )
        amount = exp.Paren(this=scaled)
    if isinstance(node, exp.Sub):
        amount = exp.Neg(this=_as_paren(amount))
    return exp.DateAdd(
        this=node.this,
        expression=amount,
        unit=exp.Var(this=unit_name),
    )


def _is_number(value):
    value = _unwrap_paren(value)
    if isinstance(value, exp.Neg):
        return _is_number(value.this)
    return isinstance(value, exp.Literal) and not value.is_string


def _looks_temporal(value):
    value = _unwrap_paren(value)
    if _cast_type_name(value) in _TEMPORAL_TYPES:
        return True

    name = _function_name(value)
    if name in _TEMPORAL_FUNCTIONS:
        return True
    if name == "COALESCE":
        return any(_looks_temporal(arg) for arg in _positional_args(value))
    return False


def _date_arithmetic(node):
    right = _unwrap_paren(node.expression)
    if isinstance(right, exp.Mul):
        interval = _unwrap_paren(right.this)
        if isinstance(interval, exp.Interval):
            scale = _interval_scale(interval)
            unit_name = _interval_unit(interval)
            if scale is not None and unit_name in _DATEADD_UNITS:
                return _build_date_add(
                    node, right.expression, unit_name, scale=scale
                )

    # A date plus an integer is a day offset. Restrict this to syntactically
    # temporal values so ordinary numeric addition and raw SQL are untouched.
    if _looks_temporal(node.this) and _is_number(node.expression):
        return _build_date_add(node, node.expression, "DAY")
    return node


def _without_percent_p(value):
    if (
        isinstance(value, exp.Literal)
        and value.is_string
        and "%p" in str(value.this)
    ):
        return exp.Literal.string(str(value.this).replace("%p", "AM"))
    return value


def _postgres(node):
    name = _function_name(node)

    if name == "DAYOFYEAR":
        args = _positional_args(node)
        if len(args) == 1:
            return exp.Extract(this=exp.Var(this="DOY"), expression=args[0])
        return node

    if name in _TIME_PARTS:
        args = _positional_args(node)
        if len(args) == 3:
            # PostgreSQL's MAKE_TIME signature is (int, int, double).
            return _fn(
                "MAKE_TIME",
                _ensure_cast(args[0], "INT"),
                _ensure_cast(args[1], "INT"),
                args[2],
            )
        return node

    if isinstance(node, exp.StrToTime):
        node.set("format", _without_percent_p(node.args.get("format")))
        return node

    if name not in {"TOTIMESTAMP", "STRPTIME", "TRYSTRPTIME", "STRTOTIME"}:
        return node

    # DATEPARSE can reach this pass either as StrToTime or as one of the
    # anonymous parser functions that parity_date converts later.
    if isinstance(node, exp.Anonymous):
        args = list(node.expressions)
        if len(args) >= 2:
            args[1] = _without_percent_p(args[1])
            node.set("expressions", args)
    elif node.args.get("format") is not None:
        node.set("format", _without_percent_p(node.args.get("format")))
    elif node.args.get("expression") is not None:
        node.set("expression", _without_percent_p(node.args.get("expression")))
    return node


def _trino(node):
    if _function_name(node) not in _TIME_PARTS:
        return node
    args = _positional_args(node)
    if len(args) != 3:
        raise UnsupportedForDialect("TIME_FROM_PARTS requires three arguments")

    formatted = _fn(
        "FORMAT",
        exp.Literal.string("%02d:%02d:%09.6f"),
        _ensure_cast(args[0], "BIGINT"),
        _ensure_cast(args[1], "BIGINT"),
        _ensure_cast(args[2], "DOUBLE"),
    )
    return exp.Cast(this=formatted, to=exp.DataType.build("TIME"))


def _mysql_date_format(value):
    if _cast_type_name(value) not in {"DATETIME", "TIMESTAMP"}:
        return None
    date_format = _unwrap_paren(value.this)
    if _function_name(date_format) != "DATEFORMAT":
        return None

    args = _positional_args(date_format)
    if len(args) < 2 and date_format.args.get("format") is not None:
        args = [date_format.args.get("this"), date_format.args.get("format")]
    if len(args) != 2:
        return None
    fmt = args[1]
    if isinstance(fmt, exp.Literal) and fmt.is_string:
        return str(fmt.this)
    return None


def _mysql_datediff(node):
    args = _positional_args(node)
    if len(args) != 2:
        return node

    # DATEDIFF receives (later, earlier); TIMESTAMPDIFF receives the reverse.
    later_fmt = _mysql_date_format(args[0])
    earlier_fmt = _mysql_date_format(args[1])
    if later_fmt is None or earlier_fmt is None:
        known_fmt = later_fmt if later_fmt is not None else earlier_fmt
        if known_fmt in _MYSQL_DIFF_UNITS:
            raise UnsupportedForDialect(
                "MySQL sub-day DATEDIFF requires two truncated values"
            )
        return node

    later_unit = _MYSQL_DIFF_UNITS.get(later_fmt)
    earlier_unit = _MYSQL_DIFF_UNITS.get(earlier_fmt)
    if later_unit is None and earlier_unit is None:
        return node
    if later_unit is None or later_unit != earlier_unit:
        raise UnsupportedForDialect("MySQL DATEDIFF truncation units differ")

    return _fn(
        "TIMESTAMPDIFF",
        exp.Var(this=later_unit),
        args[1],
        args[0],
    )


def _contains_time_parts(node):
    if _function_name(node) in _TIME_PARTS:
        return True
    for value in node.args.values():
        if isinstance(value, exp.Expression) and _contains_time_parts(value):
            return True
        if isinstance(value, list):
            for item in value:
                if isinstance(item, exp.Expression) and _contains_time_parts(item):
                    return True
    return False


def _mysql_timestamp_addition(node):
    left = _unwrap_paren(node.this)
    if _cast_type_name(left) != "DATE":
        return node
    if not _contains_time_parts(node.expression):
        return node

    # MySQL treats DATE + TIME as numeric addition and can return NULL.
    # TIMESTAMP(date, time) performs the intended datetime construction.
    return _fn("TIMESTAMP", node.this, node.expression)


def _mysql(node):
    if _function_name(node) == "DATEDIFF":
        return _mysql_datediff(node)
    if isinstance(node, exp.Add):
        return _mysql_timestamp_addition(node)
    return node


def _trino_timestamp_addition(node):
    """Trino cannot add a TIME to a DATE: MAKEDATETIME(date, time) is the timestamp built from both texts."""
    left = _unwrap_paren(node.this)
    right = _unwrap_paren(node.expression)
    is_time = _contains_time_parts(right) or (isinstance(right, exp.Cast) and _cast_type_name(right) == "TIME")
    if _cast_type_name(left) != "DATE" or not is_time:
        return node
    text = exp.DPipe(
        this=exp.DPipe(
            this=exp.Cast(this=node.this.copy(), to=exp.DataType.build("VARCHAR")),
            expression=exp.Literal.string(" "),
        ),
        expression=exp.Cast(this=node.expression.copy(), to=exp.DataType.build("VARCHAR")),
    )
    return exp.Cast(this=text, to=exp.DataType.build("TIMESTAMP"))


def _convert(node, dialect):
    if dialect == "postgres":
        node = _postgres(node)
    elif dialect == "trino":
        node = _trino(node)
        if isinstance(node, exp.Add):
            node = _trino_timestamp_addition(node)
    elif dialect == "mysql":
        node = _mysql(node)

    if isinstance(node, (exp.Add, exp.Sub)):
        return _date_arithmetic(node)
    return node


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
    if dialect in ("postgresql", "pg"):
        dialect = "postgres"
    elif dialect in ("presto", "prestodb"):
        dialect = "trino"
    if dialect not in ("postgres", "trino", "mysql"):
        return tree
    return _rewrite(tree, dialect)


__all__ = ["adapt"]
