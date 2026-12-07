# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Regular-expression rewrites that preserve DuckDB results on other dialects."""

from typing import List, Optional

from sqlglot import exp

from chartlane.compiler.dialects.parity import UnsupportedForDialect


def _fn(name: str, *args: exp.Expression) -> exp.Anonymous:
    return exp.Anonymous(this=name, expressions=list(args))


def _name(node: exp.Expression) -> str:
    if isinstance(node, exp.Anonymous):
        return node.name.upper()
    if isinstance(node, exp.RegexpExtract):
        return "REGEXP_EXTRACT"
    if isinstance(node, exp.RegexpReplace):
        return "REGEXP_REPLACE"
    return ""


def _arguments(node: exp.Expression) -> List[exp.Expression]:
    if isinstance(node, exp.Anonymous):
        return list(node.expressions)
    # Function arg_types are ordered positionally, including optional arguments.
    return [
        node.args[key]
        for key in node.arg_types
        if isinstance(node.args.get(key), exp.Expression)
    ]


def _literal_int(expression: exp.Expression) -> Optional[int]:
    # SQL text can retain parentheses and casts around an otherwise literal
    # group index. Unwrapping either still rejects non-literal expressions.
    while isinstance(expression, (exp.Paren, exp.Cast)):
        expression = expression.this

    if isinstance(expression, exp.Literal) and not expression.is_string:
        try:
            return int(expression.name)
        except (TypeError, ValueError):
            pass
    return None


def _is_global_modifier(expression: exp.Expression) -> bool:
    while isinstance(expression, exp.Paren):
        expression = expression.this
    return (
        isinstance(expression, exp.Literal)
        and expression.is_string
        and expression.name == "g"
    )


def _extract(args: List[exp.Expression], dialect: str) -> exp.Expression:
    if len(args) not in (2, 3):
        raise UnsupportedForDialect(
            "REGEXP_EXTRACT options are not supported exactly on " + dialect
        )

    if dialect == "trino":
        # Trino has the same two- and three-argument function, including groups.
        return _fn("REGEXP_EXTRACT", *args)

    string, pattern = args[:2]
    group = args[2] if len(args) == 3 else None
    index = 0 if group is None else _literal_int(group)
    if index is None:
        raise UnsupportedForDialect(
            "REGEXP_EXTRACT requires a literal group index on " + dialect
        )

    if index == 0:
        # Group zero is the whole match, just like an omitted group.
        return _fn("REGEXP_SUBSTR", string, pattern)
    if index < 0:
        raise UnsupportedForDialect("Negative regex group index on " + dialect)

    if dialect in ("exasol", "mysql"):
        # Their REGEXP_SUBSTR functions have no capture-group argument, so a
        # nonzero group cannot be requested natively.
        raise UnsupportedForDialect(
            "REGEXP_EXTRACT capture groups are not supported exactly on "
            + dialect
        )

    # Postgres regexp_match returns an array of capture groups. Its subscripts
    # are one-based, and subscripting its NULL no-match result also yields NULL.
    # sqlglot's bracket AST is zero-based; its Postgres generator adds one.
    match = exp.Paren(this=_fn("REGEXP_MATCH", string, pattern))
    return exp.Bracket(
        this=match, expressions=[exp.Literal.number(index - 1)]
    )


def _proper_subject(node):
    """The string argument of the PROPER() expansion (tagged by fn_string with a chartlane:proper comment)."""
    comments = " ".join(str(c) for c in (node.comments or []))
    if not isinstance(node, exp.Case) or "chartlane:proper" not in comments:
        return None
    first = node.args["ifs"][0].this          # CASE WHEN <x> IS NULL ...
    subject = first.this if isinstance(first, exp.Is) else None
    return subject.this if isinstance(subject, exp.Paren) else subject


def _convert(node: exp.Expression, dialect: str) -> exp.Expression:
    subject = _proper_subject(node)
    if subject is not None:
        if dialect in ("postgres", "exasol"):
            # INITCAP's word rule (letters and digits form a word) is exactly Tableau's PROPER
            return _fn("INITCAP", subject.copy())
        if dialect == "mysql":
            raise UnsupportedForDialect("PROPER() has no exact equivalent on mysql")
        return node
    name = _name(node)
    if name == "REGEXP_EXTRACT":
        return _extract(_arguments(node), dialect)

    if name == "REGEXP_REPLACE":
        args = _arguments(node)
        if len(args) > 3:
            if dialect == "postgres":
                # Postgres accepts the flags argument natively.
                return _fn("REGEXP_REPLACE", *args)

            if (
                dialect in ("trino", "exasol", "mysql")
                and len(args) == 4
                and _is_global_modifier(args[3])
            ):
                # These dialects already replace every match by default.
                return _fn("REGEXP_REPLACE", *args[:3])

            raise UnsupportedForDialect(
                "REGEXP_REPLACE modifiers are not supported exactly on "
                + dialect
            )

    return node


def _rewrite(node: exp.Expression, dialect: str) -> exp.Expression:
    # Rewrite children first so nested regex calls are handled exactly once.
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


def adapt(tree: exp.Expression, dialect: str) -> exp.Expression:
    """Rewrite DuckDB regex expressions for *dialect*, or flag unsupported ones."""
    dialect = dialect.lower()
    if dialect == "duckdb":
        return tree
    return _rewrite(tree, dialect)


__all__ = ["adapt"]
