# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Exact median, quantile, and truncating integer-division rewrites."""
from sqlglot import exp
from chartlane.compiler.dialects.parity import UnsupportedForDialect


def _fn(name, *args):
    return exp.Anonymous(this=name, expressions=list(args))


def _aggregate_parts(node):
    if isinstance(node, exp.Anonymous):
        name, args = node.name.upper(), list(node.expressions)
    else:
        name = node.__class__.__name__.upper()
        args = [node.args.get("this"), node.args.get("expression")]
        if args[1] is None:
            args[1] = node.args.get("quantile")
    name = name.replace("_", "")
    if not args or args[0] is None:
        return None
    if name == "MEDIAN":
        return args[0], exp.Literal.number(0.5)
    if name in ("QUANTILECONT", "QUANTILE", "PERCENTILECONT"):
        if len(args) > 1 and args[1] is not None:
            quantile = args[1]
            if isinstance(quantile, exp.Order):
                # DuckDB text form QUANTILE_CONT(x, 0.5 ORDER BY x): the quantile is the Order's `this`
                quantile = quantile.this
            if quantile is not None:
                return args[0], quantile
    return None


def _within_group(value, quantile):
    return exp.WithinGroup(
        this=_fn("PERCENTILE_CONT", quantile.copy()),
        expression=exp.Order(expressions=[exp.Ordered(this=value.copy())]),
    )


def _sorted_array(value):
    not_null = exp.Not(
        this=exp.Paren(this=exp.Is(this=value.copy(), expression=exp.Null()))
    )
    aggregated = exp.Filter(
        this=_fn("ARRAY_AGG", value.copy()), expression=exp.Where(this=not_null)
    )
    return _fn("ARRAY_SORT", aggregated)


def _trino_percentile(value, quantile):
    double, bigint = exp.DataType.build("DOUBLE"), exp.DataType.build("BIGINT")

    def count():
        return _fn("CARDINALITY", _sorted_array(value))

    def position():
        scaled = exp.Mul(
            this=exp.Paren(
                this=exp.Sub(this=count(), expression=exp.Literal.number(1))
            ),
            expression=exp.Cast(this=quantile.copy(), to=double.copy()),
        )
        return exp.Add(this=exp.Literal.number(1), expression=scaled)

    def index(function):
        return exp.Cast(this=_fn(function, position()), to=bigint.copy())

    lower = _fn("ELEMENT_AT", _sorted_array(value), index("FLOOR"))
    upper = _fn("ELEMENT_AT", _sorted_array(value), index("CEILING"))
    fraction = exp.Paren(
        this=exp.Sub(this=position(), expression=_fn("FLOOR", position()))
    )
    interpolated = exp.Add(
        this=lower,
        expression=exp.Mul(
            this=exp.Paren(this=exp.Sub(this=upper, expression=lower.copy())),
            expression=fraction,
        ),
    )
    empty = exp.EQ(this=count(), expression=exp.Literal.number(0))
    return exp.Case(
        ifs=[exp.If(this=empty, true=exp.Null())], default=interpolated
    )


def _truncating_division(division, dialect):
    quotient = exp.Div(
        this=exp.Cast(
            this=division.this.copy(), to=exp.DataType.build("DOUBLE")
        ),
        expression=division.expression.copy(),
    )
    function = "TRUNCATE" if dialect == "trino" else "TRUNC"
    return exp.Cast(
        this=_fn(function, quotient), to=exp.DataType.build("BIGINT")
    )


def _is_rendered_intdiv(node):
    if not isinstance(node, exp.Cast) or not isinstance(node.this, exp.Div):
        return False
    target = node.args.get("to")
    return isinstance(target, exp.DataType) and target.this == exp.DataType.Type.BIGINT


def _rewrite(node, dialect):
    for key, value in list(node.args.items()):
        if isinstance(value, exp.Expression):
            node.set(key, _rewrite(value, dialect))
        elif isinstance(value, list):
            node.set(key, [
                _rewrite(item, dialect) if isinstance(item, exp.Expression) else item
                for item in value
            ])
    aggregate = _aggregate_parts(node)
    if aggregate is not None:
        if dialect == "mysql":
            raise UnsupportedForDialect(
                "MySQL has no exact MEDIAN/QUANTILE_CONT equivalent"
            )
        value, quantile = aggregate
        if dialect == "trino":
            return _trino_percentile(value, quantile)
        if dialect in ("postgres", "exasol"):
            return _within_group(value, quantile)
    if dialect in ("postgres", "trino"):
        if isinstance(node, exp.IntDiv):
            division = exp.Div(
                this=node.this.copy(), expression=node.expression.copy()
            )
            return _truncating_division(division, dialect)
        if _is_rendered_intdiv(node):
            return _truncating_division(node.this, dialect)
    return node


def adapt(tree, dialect):
    dialect = dialect.lower()
    if dialect == "postgresql":
        dialect = "postgres"
    if dialect == "duckdb":
        return tree
    return _rewrite(tree.copy(), dialect)


__all__ = ["adapt"]
