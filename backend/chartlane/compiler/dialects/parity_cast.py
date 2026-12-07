# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Cast, numeric, and statistical-aggregate parity rewrites."""
from sqlglot import exp


_POSTGRES_INPUT_TYPES = {
    "DOUBLE": "double precision",
    "FLOAT": "double precision",
    "DECIMAL": "double precision",
    "BIGINT": "bigint",
    "INT": "bigint",
    "DATE": "date",
    "TIMESTAMP": "timestamp",
    "TIMESTAMPNTZ": "timestamp",   # what sqlglot parses DuckDB's TIMESTAMP as
    "DATETIME": "timestamp",
}
_MYSQL_NUMBER_TYPES = {"DOUBLE", "FLOAT", "DECIMAL", "INT", "BIGINT", "SIGNED"}
_MYSQL_NUMBER_REGEXP = (
    r"^[[:space:]]*[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)"
    r"([eE][+-]?[0-9]+)?[[:space:]]*$"
)
_STRING_FUNCTIONS = {"SUBSTR", "SUBSTRING", "LEFT", "RIGHT"}


def _fn(name, *args):
    return exp.Anonymous(this=name, expressions=list(args))


def _cast(value, type_name):
    return exp.Cast(this=value.copy(), to=exp.DataType.build(type_name))


def _target_name(target):
    if not isinstance(target, exp.DataType):
        return ""
    kind = target.args.get("this")
    if isinstance(kind, exp.DataType.Type) and kind.name != "USER_DEFINED":
        return kind.name.upper()
    if isinstance(kind, str):
        return kind.upper()
    return target.sql(dialect="mysql").upper().split("(", 1)[0].strip()


def _function_name(node):
    if isinstance(node, exp.Anonymous):
        return (node.name or "").upper()
    return node.__class__.__name__.upper()


def _postgres_try_cast(node):
    value = node.args.get("this")
    target = node.args.get("to")
    input_type = _POSTGRES_INPUT_TYPES.get(_target_name(target))
    if value is None or target is None or input_type is None:
        return None
    valid = _fn(
        "PG_INPUT_IS_VALID",
        _cast(value, "TEXT"),
        exp.Literal.string(input_type),
    )
    converted = exp.Cast(this=value.copy(), to=target.copy())
    return exp.Case(ifs=[exp.If(this=valid, true=converted)])


_STRPTIME_TOKENS = {
    "%Y": r"\d{4}", "%y": r"\d{2}", "%m": r"\d{1,2}", "%d": r"\d{1,2}", "%H": r"\d{1,2}", "%I": r"\d{1,2}",
    "%M": r"\d{1,2}", "%S": r"\d{1,2}", "%f": r"\d{1,9}", "%b": "[A-Za-z]{3}", "%B": "[A-Za-z]+", "%p": "(AM|PM|am|pm)",
    "%a": "[A-Za-z]{3}", "%A": "[A-Za-z]+", "%j": r"\d{1,3}",
}


def _strptime_regex(fmt):
    import re

    out, i = [], 0
    while i < len(fmt):
        token = fmt[i:i + 2]
        if token == "%-" and fmt[i + 2:i + 3]:
            token = "%" + fmt[i + 2]
            i += 1
        if token in _STRPTIME_TOKENS:
            out.append(_STRPTIME_TOKENS[token])
            i += 2
        else:
            out.append(re.escape(fmt[i]))
            i += 1
    return "^\\s*" + "".join(out) + "\\s*$"


def _postgres_try_strptime(node):
    """TRY_STRPTIME(text, format) must be NULL for text that does not fit: TO_TIMESTAMP raises on Postgres."""
    if not (isinstance(node, exp.Anonymous) and _function_name(node) in ("TRYSTRPTIME", "TRY_STRPTIME")):
        return None
    args = list(node.expressions)
    if len(args) != 2 or not (isinstance(args[1], exp.Literal) and args[1].is_string):
        return None
    fmt = args[1].name
    value = args[0]
    while isinstance(value, (exp.Paren, exp.Cast)):
        value = value.this
    if isinstance(value, exp.Literal) and value.is_string:
        import datetime

        import re as _re

        try:
            datetime.datetime.strptime(value.name, _re.sub(r"%-([a-zA-Z])", r"%\1", fmt))
        except ValueError:
            return exp.Cast(this=exp.Null(), to=exp.DataType.build("TIMESTAMP"))
        return None
    fits = exp.RegexpLike(this=args[0].copy() if isinstance(args[0], exp.Cast) else _cast(args[0], "TEXT"), expression=exp.Literal.string(_strptime_regex(fmt)))
    return exp.Case(ifs=[exp.If(this=fits, true=node.copy())])


def _mysql_try_cast(node):
    value = node.args.get("this")
    target = node.args.get("to")
    if value is None or target is None:
        return None
    target_name = _target_name(target)
    converted = exp.Cast(this=value.copy(), to=target.copy())
    if target_name in _MYSQL_NUMBER_TYPES:
        valid = exp.RegexpLike(
            this=_cast(value, "CHAR"),
            expression=exp.Literal.string(_MYSQL_NUMBER_REGEXP),
        )
        return exp.Case(ifs=[exp.If(this=valid, true=converted)])
    if target_name in ("DATE", "DATETIME", "TIMESTAMP", "TIMESTAMPNTZ"):
        return converted
    return None


def _round_with_cast(node, type_name):
    if node.args.get("this") is not None:
        node.set("this", _cast(node.this, type_name))
    return node


def _cast_average_value(value):
    if isinstance(value, exp.Distinct):
        distinct = value.copy()
        if value.expressions:
            distinct.set(
                "expressions", [_cast(item, "DOUBLE") for item in value.expressions]
            )
        elif value.args.get("this") is not None:
            distinct.set("this", _cast(value.this, "DOUBLE"))
        return distinct
    return _cast(value, "DOUBLE")


def _average_with_cast(node):
    if isinstance(node, exp.Anonymous):
        arguments = list(node.expressions)
        if not arguments:
            return node
        arguments[0] = _cast_average_value(arguments[0])
        node.set("expressions", arguments)
        return node

    value = node.args.get("this")
    if value is None:
        return node
    node.set("this", _cast_average_value(value))
    return node


def _mysql_division(node):
    value = node.args.get("this")
    if value is None:
        return node
    if isinstance(value, exp.Cast) and _target_name(value.args.get("to")) == "DOUBLE":
        return node
    # Without an approximate operand, MySQL `/` produces a scaled DECIMAL.
    node.set("this", _cast(value, "DOUBLE"))
    return node


def _is_bare_null(value):
    while isinstance(value, exp.Paren):
        value = value.args.get("this")
    return isinstance(value, exp.Null)


def _typed_null(value, type_name):
    if not _is_bare_null(value):
        return None
    return exp.Cast(this=exp.Null(), to=exp.DataType.build(type_name))


def _rewrite_typed_nulls(node):
    if isinstance(node, exp.Mul):
        for key in ("this", "expression"):
            replacement = _typed_null(node.args.get(key), "DOUBLE")
            if replacement is not None:
                node.set(key, replacement)
        return node

    if _function_name(node) not in _STRING_FUNCTIONS:
        return node
    if isinstance(node, exp.Anonymous):
        arguments = list(node.expressions)
        if arguments:
            replacement = _typed_null(arguments[0], "VARCHAR")
            if replacement is not None:
                arguments[0] = replacement
                node.set("expressions", arguments)
        return node

    replacement = _typed_null(node.args.get("this"), "VARCHAR")
    if replacement is not None:
        node.set("this", replacement)
    return node


def _not_null(value):
    is_null = exp.Is(this=value.copy(), expression=exp.Null())
    return exp.Not(this=exp.Paren(this=is_null))


def _complete_pair_condition(left, right):
    return exp.And(this=_not_null(left), expression=_not_null(right))


def _paired_case(left, right, value):
    return exp.Case(
        ifs=[
            exp.If(
                this=_complete_pair_condition(left, right),
                true=value,
            )
        ]
    )


def _paired_values(left, right):
    paired_left = _paired_case(left, right, _cast(left, "DOUBLE"))
    paired_right = _paired_case(left, right, _cast(right, "DOUBLE"))
    product = exp.Mul(
        this=_cast(left, "DOUBLE"),
        expression=_cast(right, "DOUBLE"),
    )
    paired_product = _paired_case(left, right, product)
    return paired_left, paired_right, paired_product


def _binary_aggregate(node):
    name = _function_name(node).replace("_", "")
    if name not in ("CORR", "COVARSAMP", "COVARPOP"):
        return None
    if isinstance(node, exp.Anonymous):
        arguments = list(node.expressions)
    else:
        arguments = [node.args.get("this"), node.args.get("expression")]
    if len(arguments) < 2 or arguments[0] is None or arguments[1] is None:
        return None
    return name, arguments[0], arguments[1]


def _mysql_binary_aggregate(name, left, right):
    paired_left, paired_right, paired_product = _paired_values(left, right)

    if name == "CORR":
        numerator = exp.Sub(
            this=_fn("AVG", paired_product.copy()),
            expression=exp.Mul(
                this=_fn("AVG", paired_left.copy()),
                expression=_fn("AVG", paired_right.copy()),
            ),
        )
        denominator = exp.Mul(
            this=_fn("STDDEV_POP", paired_left.copy()),
            expression=_fn("STDDEV_POP", paired_right.copy()),
        )
        return exp.Div(
            this=exp.Paren(this=numerator),
            expression=exp.Paren(this=denominator),
        )

    if name == "COVARSAMP":
        count = _fn("COUNT", paired_product.copy())
        correction = exp.Div(
            this=exp.Mul(
                this=_fn("SUM", paired_left.copy()),
                expression=_fn("SUM", paired_right.copy()),
            ),
            expression=count.copy(),
        )
        numerator = exp.Sub(
            this=_fn("SUM", paired_product.copy()),
            expression=correction,
        )
        denominator = exp.Sub(
            this=count.copy(), expression=exp.Literal.number(1)
        )
        return exp.Div(
            this=exp.Paren(this=numerator),
            expression=exp.Paren(this=denominator),
        )

    return exp.Sub(
        this=_fn("AVG", paired_product.copy()),
        expression=exp.Mul(
            this=_fn("AVG", paired_left.copy()),
            expression=_fn("AVG", paired_right.copy()),
        ),
    )


def _rewrite(node, dialect):
    for key, value in list(node.args.items()):
        if isinstance(value, exp.Expression):
            node.set(key, _rewrite(value, dialect))
        elif isinstance(value, list):
            node.set(
                key,
                [
                    _rewrite(item, dialect) if isinstance(item, exp.Expression) else item
                    for item in value
                ],
            )

    if dialect == "mysql":
        if isinstance(node, exp.TryCast):
            replacement = _mysql_try_cast(node)
            if replacement is not None:
                return replacement
            node = exp.Cast(this=node.this, to=node.args.get("to"))   # no guard for this target type: a plain CAST
        if isinstance(node, exp.Round):
            return _round_with_cast(node, "DECIMAL(38,10)")
        if isinstance(node, exp.Pi) or (
            isinstance(node, exp.Anonymous)
            and _function_name(node) == "PI"
            and not node.expressions
        ):
            return _fn("ACOS", exp.Literal.number(-1))
        if isinstance(node, exp.Avg) or (
            isinstance(node, exp.Anonymous) and _function_name(node) == "AVG"
        ):
            return _average_with_cast(node)
        aggregate = _binary_aggregate(node)
        if aggregate is not None:
            return _mysql_binary_aggregate(*aggregate)
        if isinstance(node, exp.Div):
            return _mysql_division(node)
        return node

    if dialect == "postgres":
        guarded = _postgres_try_strptime(node)
        if guarded is not None:
            return guarded
        if isinstance(node, exp.TryCast):
            replacement = _postgres_try_cast(node)
            if replacement is not None:
                return replacement
            node = exp.Cast(this=node.this, to=node.args.get("to"))   # no guard for this target type: a plain CAST
        if isinstance(node, exp.Round):
            node = _round_with_cast(node, "NUMERIC")

    divisor = node.args.get("expression") if isinstance(node, exp.Mod) else None
    nonzero_literal = isinstance(divisor, exp.Literal) and not divisor.is_string and float(divisor.name or 0) != 0
    if divisor is not None and not nonzero_literal:   # x % 0 is NULL; a literal non-zero divisor needs no guard
        node.set(
            "expression",
            _fn("NULLIF", node.expression.copy(), exp.Literal.number(0)),
        )
    return _rewrite_typed_nulls(node)


def adapt(tree, dialect):
    dialect = dialect.lower()
    if dialect == "postgresql":
        dialect = "postgres"
    if dialect not in ("postgres", "trino", "mysql"):
        return tree
    return _rewrite(tree.copy(), dialect)


def finish(tree, dialect):
    """Last pass (after every other adapter built its SQL): keep Postgres from folding guarded constants."""
    if dialect.lower() in ("postgres", "postgresql"):
        return tree.transform(_hide_constant)
    return tree


# Postgres folds constant expressions while planning and raises (invalid input syntax, date out of range) even when
# the expression sits in an unreachable CASE branch, so the validity guards above do not protect literals. A scalar
# subselect is evaluated at run time, only when the branch is reached: the guarded expression yields NULL as intended.
_RISKY_CALLS = {"MAKEDATE", "MAKETIME", "MAKETIMESTAMP", "DATEFROMPARTS", "TIMEFROMPARTS", "TIMESTAMPFROMPARTS"}
_RISKY_CAST_TARGETS = {"DOUBLE", "FLOAT", "DECIMAL", "NUMERIC", "INT", "INTEGER", "BIGINT", "SMALLINT", "DATE", "TIMESTAMP", "TIMESTAMPNTZ", "DATETIME", "TIME"}


def _is_constant(node):
    return not any(isinstance(n, (exp.Column, exp.Subquery, exp.Select)) for n in node.walk())


def _opaque(node):
    if not isinstance(node, exp.Expression) or isinstance(node, exp.Subquery) or not _is_constant(node):
        return node
    return exp.Subquery(this=exp.select(node.copy()))


def _call_name(node):
    name = node.name if isinstance(node, exp.Anonymous) else type(node).__name__
    return "".join(ch for ch in str(name).upper() if ch.isalnum())


def _hide_constant(node):
    if isinstance(node, exp.Cast) and _target_name(node.args.get("to")) in _RISKY_CAST_TARGETS:
        value = node.this
        inner = value.this if isinstance(value, exp.Paren) else value
        if _is_constant(inner) and any(isinstance(n, exp.Literal) and n.is_string for n in inner.walk()):
            node.set("this", _opaque(inner))
    elif isinstance(node, exp.StrToTime):
        node.set("this", _opaque(node.this))
    elif _call_name(node) in _RISKY_CALLS or _call_name(node) == "TOTIMESTAMP":
        if isinstance(node, exp.Anonymous):
            node.set("expressions", [_opaque(a) for a in node.expressions])
        else:
            for key, value in list(node.args.items()):
                if isinstance(value, exp.Expression):
                    node.set(key, _opaque(value))
    return node


__all__ = ["adapt"]
