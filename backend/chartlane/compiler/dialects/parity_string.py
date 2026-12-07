# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""String rewrites that preserve DuckDB results on other dialects."""

import re
from typing import List, Optional, Tuple

from sqlglot import exp

from chartlane.compiler.dialects.parity import UnsupportedForDialect


_BACKREFERENCE = re.compile(r"\\([0-9])")
_MYSQL_NUMBER_PATTERN = (
    r"^\s*[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)"
    r"(?:[eE][+-]?[0-9]+)?\s*$"
)


def _fn(name: str, *args: exp.Expression) -> exp.Anonymous:
    return exp.Anonymous(this=name, expressions=list(args))


def _name(node: exp.Expression) -> str:
    if isinstance(node, exp.Anonymous):
        return node.name.upper()
    if isinstance(node, exp.RegexpReplace):
        return "REGEXP_REPLACE"
    if isinstance(node, exp.RegexpLike):
        return "REGEXP_LIKE"
    if isinstance(node, exp.Ascii):
        return "ASCII"
    if isinstance(node, exp.Chr):
        return "CHAR"
    if isinstance(node, exp.Repeat):
        return "REPEAT"
    if isinstance(node, exp.Substring):
        return "SUBSTR"
    if isinstance(node, exp.Length):
        return "LENGTH"
    return ""


def _arguments(node: exp.Expression) -> List[exp.Expression]:
    if isinstance(node, exp.Anonymous):
        return list(node.expressions)

    arguments: List[exp.Expression] = []
    for key in node.arg_types:
        value = node.args.get(key)
        if isinstance(value, exp.Expression):
            arguments.append(value)
        elif isinstance(value, list):
            # Variadic functions such as sqlglot's CHAR/CHR node can store
            # their arguments in an expressions list instead of scalar keys.
            arguments.extend(
                item for item in value if isinstance(item, exp.Expression)
            )

    if not arguments:
        expressions = node.args.get("expressions")
        if isinstance(expressions, list):
            arguments.extend(
                item
                for item in expressions
                if isinstance(item, exp.Expression)
            )
    return arguments


def _set_argument(
    node: exp.Expression, index: int, value: exp.Expression
) -> None:
    if isinstance(node, exp.Anonymous):
        expressions = list(node.expressions)
        if index < len(expressions):
            expressions[index] = value
            node.set("expressions", expressions)
        return

    keys = [
        key
        for key in node.arg_types
        if isinstance(node.args.get(key), exp.Expression)
    ]
    if index < len(keys):
        node.set(keys[index], value)


def _literal_int(expression: exp.Expression) -> Optional[int]:
    while isinstance(expression, (exp.Paren, exp.Cast)):
        expression = expression.this
    if isinstance(expression, exp.Literal) and not expression.is_string:
        try:
            return int(expression.name)
        except (TypeError, ValueError):
            pass
    return None


def _string_literal(expression: exp.Expression) -> Optional[exp.Literal]:
    while isinstance(expression, (exp.Paren, exp.Cast)):
        expression = expression.this
    if isinstance(expression, exp.Literal) and expression.is_string:
        return expression
    return None


def _is_null(expression: exp.Expression) -> bool:
    while isinstance(expression, exp.Paren):
        expression = expression.this
    return isinstance(expression, exp.Null)


def _varchar_if_null(expression: exp.Expression) -> exp.Expression:
    if not _is_null(expression):
        return expression
    # Discard parentheses around NULL: Trino needs the typed value inside the
    # string function, and CAST((NULL) AS VARCHAR) is needlessly harder to read.
    return exp.Cast(
        this=exp.Null(),
        to=exp.DataType.build("VARCHAR"),
    )


def _is_split(node: exp.Expression) -> bool:
    if isinstance(node, (exp.Split, exp.StringToArray)):
        return True
    return (
        isinstance(node, exp.Anonymous)
        and node.name.upper() in ("SPLIT", "STRING_TO_ARRAY")
    )


def _is_array_size(node: exp.Expression) -> bool:
    if isinstance(node, exp.ArraySize):
        return True
    return (
        isinstance(node, exp.Anonymous)
        and node.name.upper() in ("ARRAY_LENGTH", "ARRAY_SIZE")
    )


def _is_array_slice(node: exp.Expression) -> bool:
    if isinstance(node, exp.ArraySlice):
        return True
    return isinstance(node, exp.Bracket) and any(
        isinstance(item, exp.Slice) for item in (node.expressions or [])
    )


def _slice_parts(
    node: exp.Expression,
) -> Optional[
    Tuple[
        exp.Expression,
        Optional[exp.Expression],
        Optional[exp.Expression],
    ]
]:
    if isinstance(node, exp.Bracket):
        items = node.expressions or []
        if len(items) == 1 and isinstance(items[0], exp.Slice):
            slice_node = items[0]
            return (
                node.this,
                slice_node.args.get("this"),
                slice_node.args.get("expression"),
            )
        return None

    if not isinstance(node, exp.ArraySlice):
        return None

    array = node.args.get("this")
    if not isinstance(array, exp.Expression):
        return None

    for value in node.args.values():
        if isinstance(value, exp.Slice):
            return array, value.args.get("this"), value.args.get("expression")

    start = node.args.get("start")
    end = node.args.get("end")
    expression = node.args.get("expression")

    if isinstance(start, exp.Expression) and isinstance(end, exp.Expression):
        return array, start, end
    if (
        start is None
        and isinstance(expression, exp.Expression)
        and isinstance(end, exp.Expression)
    ):
        return array, expression, end

    # ArraySlice's optional bound keys differ between sqlglot versions. For
    # the compiler's one-based slices, the literal lower bound disambiguates
    # the two possible layouts without guessing for other slice forms.
    if (
        end is None
        and isinstance(expression, exp.Expression)
        and isinstance(start, exp.Expression)
    ):
        if _literal_int(expression) == 1:
            return array, expression, start
        if _literal_int(start) == 1:
            return array, start, expression

    if isinstance(start, exp.Expression) and expression is None and end is None:
        return array, start, None
    if isinstance(end, exp.Expression) and expression is None and start is None:
        return array, None, end
    return None


def _trino_slice(node: exp.Expression) -> exp.Expression:
    parts = _slice_parts(node)
    if parts is None:
        raise UnsupportedForDialect(
            "This array slice is not supported exactly on trino"
        )

    array, start, end = parts
    if start is None:
        start = exp.Literal.number(1)
    if end is None:
        raise UnsupportedForDialect(
            "Open-ended array slices are not supported exactly on trino"
        )

    if _literal_int(start) == 1:
        # DuckDB's inclusive arr[1:n] contains exactly n elements.
        length = end
    else:
        difference = exp.Sub(this=end.copy(), expression=start.copy())
        length = exp.Add(
            this=exp.Paren(this=difference),
            expression=exp.Literal.number(1),
        )
    return _fn("SLICE", array, start, length)


def _rewrite_backreferences(expression: exp.Expression) -> None:
    literal = _string_literal(expression)
    if literal is None:
        return
    replacement = _BACKREFERENCE.sub(
        lambda match: "$" + match.group(1), literal.name
    )
    if replacement != literal.name:
        literal.set("this", replacement)


def _mysql_using(
    name: str, argument: exp.Expression, charset: str
) -> exp.Anonymous:
    # sqlglot 30 normalizes CONVERT(x USING charset) into a CAST and drops the
    # USING clause from CHAR. Keep that small piece of MySQL syntax in a Var;
    # the argument itself is still rendered by sqlglot's MySQL generator.
    rendered = argument.sql(dialect="mysql")
    raw_argument = exp.Var(this="%s USING %s" % (rendered, charset))
    return exp.Anonymous(this=name, expressions=[raw_argument])


def _safe_string_to_double(
    node: exp.Expression, dialect: str
) -> Optional[exp.Expression]:
    """Validate literal string-to-double casts before the database casts them.

    Postgres raises on malformed input, while MySQL silently produces zero.
    The compiler's numeric conversion cases require NULL instead. Non-literal
    and non-string casts are left for parity_cast and the other adapters.
    """
    if dialect not in ("postgres", "mysql") or not isinstance(node, exp.Cast):
        return None

    target = node.args.get("to")
    if (
        not isinstance(target, exp.DataType)
        or target.this != exp.DataType.Type.DOUBLE
    ):
        return None

    literal = _string_literal(node.this)
    if literal is None:
        return None

    # Preserve the existing handling of special floating-point values. MySQL
    # cannot reproduce all of them through a string cast, so do not pretend a
    # numeric-pattern check makes those conversions exact.
    if literal.name.strip().lower() in (
        "nan",
        "+nan",
        "-nan",
        "inf",
        "+inf",
        "-inf",
        "infinity",
        "+infinity",
        "-infinity",
    ):
        return None

    source = node.this.copy()
    if dialect == "postgres":
        condition = _fn(
            "PG_INPUT_IS_VALID",
            source,
            exp.Literal.string("double precision"),
        )
    else:
        condition = _fn(
            "REGEXP_LIKE",
            source,
            exp.Literal.string(_MYSQL_NUMBER_PATTERN),
            exp.Literal.string("c"),
        )

    return exp.Case(
        ifs=[exp.If(this=condition, true=node.copy())],
        default=exp.Null(),
    )


def _contains_proper(tree: exp.Expression) -> bool:
    nodes = list(tree.walk())
    for node in nodes:
        comments = " ".join(str(comment) for comment in (node.comments or []))
        if "chartlane:proper" in comments.lower():
            return True

    # The tag normally survives compilation. The structural check also covers
    # trees that have been copied through a comment-stripping operation.
    has_lambda = any(isinstance(node, exp.Lambda) for node in nodes)
    has_sentinel = False
    for node in nodes:
        if _name(node) == "CHAR":
            args = _arguments(node)
            if len(args) == 1 and _literal_int(args[0]) == 1:
                has_sentinel = True
                break
    if not has_lambda and not has_sentinel:
        return False

    for node in nodes:
        if _name(node) != "REGEXP_REPLACE":
            continue
        args = _arguments(node)
        if len(args) < 2:
            continue
        pattern_literal = _string_literal(args[1])
        if pattern_literal is None:
            continue
        pattern = pattern_literal.name
        if (
            "[^" in pattern
            and "\\p{L}" in pattern
            and "\\p{N}" in pattern
        ):
            return True
    return False


def _mysql_needs_arrays(tree: exp.Expression) -> bool:
    return any(
        _is_split(node) or _is_array_size(node) or _is_array_slice(node)
        for node in tree.walk()
    )


def _convert(node: exp.Expression, dialect: str) -> exp.Expression:
    if dialect == "postgres":
        if _is_split(node):
            return _fn("STRING_TO_ARRAY", *_arguments(node))
        safe_cast = _safe_string_to_double(node, dialect)
        return safe_cast if safe_cast is not None else node

    name = _name(node)
    args = _arguments(node) if name else []

    if dialect == "trino":
        if _is_array_slice(node):
            return _trino_slice(node)

        if name in ("SUBSTR", "SUBSTRING", "LENGTH") and args:
            replacement = _varchar_if_null(args[0])
            if replacement is not args[0]:
                _set_argument(node, 0, replacement)

        if name == "ASCII" and len(args) == 1:
            substr = _fn(
                "SUBSTR",
                _varchar_if_null(args[0]),
                exp.Literal.number(1),
                exp.Literal.number(1),
            )
            cast = exp.Cast(
                this=substr,
                to=exp.DataType.build("VARCHAR(1)"),
            )
            return _fn("CODEPOINT", cast)

        if name == "REPEAT" and len(args) == 2:
            repeated = _string_literal(args[0])
            if repeated is not None and repeated.name == " ":
                return _fn(
                    "LPAD",
                    exp.Literal.string(""),
                    args[1],
                    exp.Literal.string(" "),
                )

        if name == "REGEXP_REPLACE" and len(args) >= 3:
            _rewrite_backreferences(args[2])
        return node

    if dialect == "mysql":
        safe_cast = _safe_string_to_double(node, dialect)
        if safe_cast is not None:
            return safe_cast

        if name in ("CHAR", "CHR") and len(args) == 1:
            # CHAR(n USING utf8mb4) reads n as a byte; Tableau's CHAR(233) is the code point U+00E9
            import sqlglot

            return sqlglot.parse_one(
                "CONVERT(CONVERT(UNHEX(LPAD(HEX(%s), 8, '0')) USING utf32) USING utf8mb4)" % args[0].sql(dialect="mysql"),
                read="mysql",
            )

        if name == "ASCII" and len(args) == 1:
            convert = _mysql_using("CONVERT", args[0], "utf32")
            return _fn("ORD", convert)

        if name == "REGEXP_REPLACE" and len(args) == 3:
            _rewrite_backreferences(args[2])
            return _fn(
                "REGEXP_REPLACE",
                args[0],
                args[1],
                args[2],
                exp.Literal.number(1),
                exp.Literal.number(0),
                exp.Literal.string("c"),
            )

        if name == "REGEXP_LIKE" and len(args) == 2:
            return _fn(
                "REGEXP_LIKE",
                args[0],
                args[1],
                exp.Literal.string("c"),
            )

    return node


def _rewrite(node: exp.Expression, dialect: str) -> exp.Expression:
    # Rewrite children first so nested string calls are handled exactly once.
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
    """Rewrite DuckDB string expressions for *dialect*, or flag unsupported ones."""
    dialect = dialect.lower()
    if dialect == "duckdb":
        return tree

    if dialect == "mysql" and _mysql_needs_arrays(tree):
        raise UnsupportedForDialect(
            "SPLIT/FINDNTH need array functions MySQL lacks"
        )
    if dialect == "trino" and _contains_proper(tree):
        raise UnsupportedForDialect("PROPER has no exact Trino equivalent")

    if dialect not in ("postgres", "trino", "mysql"):
        return tree
    return _rewrite(tree, dialect)


__all__ = ["adapt"]
