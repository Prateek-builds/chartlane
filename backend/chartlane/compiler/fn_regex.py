# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Regular-expression functions for the calculation compiler."""
from typing import Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}


def _has_null_literal(args: List[exp.Expression]) -> bool:
    return any(isinstance(arg, exp.Null) for arg in args)


def _pattern_has_capture(pattern: exp.Expression) -> bool:
    """Return whether a literal pattern contains a capturing group."""
    if not isinstance(pattern, exp.Literal) or not pattern.is_string:
        return False

    text = pattern.this
    in_character_class = False
    i = 0
    while i < len(text):
        char = text[i]

        if char == "\\":
            # Parentheses inside a quoted literal section are not group syntax.
            if text.startswith("\\Q", i):
                end = text.find("\\E", i + 2)
                if end == -1:
                    return False
                i = end + 2
            else:
                i += 2
            continue

        if in_character_class:
            if char == "]":
                in_character_class = False
            i += 1
            continue

        if char == "[":
            in_character_class = True
        elif char == "(":
            if i + 1 == len(text) or text[i + 1] != "?":
                return True
            # Named capturing groups also start with '(?', unlike ordinary
            # non-capturing groups, flags, and assertions.
            if text.startswith("(?P<", i):
                return True
            if (
                text.startswith("(?<", i)
                and i + 3 < len(text)
                and text[i + 3] not in ("=", "!")
            ):
                return True
        i += 1

    return False


def _regexp_match(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if _has_null_literal(args):
        return exp.Null()
    return sql_template("regexp_matches({0}, {1})", args[0], args[1])


def _regexp_replace(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if _has_null_literal(args):
        return exp.Null()
    return sql_template(
        "regexp_replace({0}, {1}, {2}, 'g')",
        args[0],
        args[1],
        args[2],
    )


def _regexp_extract(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if _has_null_literal(args):
        return exp.Null()

    group = 1 if _pattern_has_capture(args[1]) else 0
    # DuckDB can return an empty string when there is no match. Distinguish
    # that case from a successful match whose captured text is empty.
    return sql_template(
        "CASE WHEN regexp_matches({0}, {1}) "
        "THEN regexp_extract({0}, {1}, %d) ELSE NULL END" % group,
        args[0],
        args[1],
    )


def _regexp_extract_nth(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if _has_null_literal(args):
        return exp.Null()

    return sql_template(
        "CASE WHEN regexp_matches({0}, {1}) "
        "THEN regexp_extract({0}, {1}, {2}) ELSE NULL END",
        args[0],
        args[1],
        args[2],
    )


reg(
    FUNCS,
    "REGEXP_MATCH",
    "String",
    "REGEXP_MATCH(string, pattern)",
    "Returns true when the regular expression matches anywhere in the string.",
    2,
    2,
    "boolean",
    _regexp_match,
)
reg(
    FUNCS,
    "REGEXP_REPLACE",
    "String",
    "REGEXP_REPLACE(string, pattern, replacement)",
    "Replaces every substring that matches the regular expression.",
    3,
    3,
    "string",
    _regexp_replace,
)
reg(
    FUNCS,
    "REGEXP_EXTRACT",
    "String",
    "REGEXP_EXTRACT(string, pattern)",
    "Returns the first capture group, or the whole first match when there are no groups.",
    2,
    2,
    "string",
    _regexp_extract,
)
reg(
    FUNCS,
    "REGEXP_EXTRACT_NTH",
    "String",
    "REGEXP_EXTRACT_NTH(string, pattern, index)",
    "Returns the requested 1-based capture group from the first match.",
    3,
    3,
    "string",
    _regexp_extract_nth,
)
