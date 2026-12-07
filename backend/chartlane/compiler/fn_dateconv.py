# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Safe date/time conversion, parsing, and construction functions."""
from typing import Dict, Tuple

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}


def _data_type(name: str) -> exp.DataType:
    return exp.DataType.build(name)


def _str_to_time(value: exp.Expression, format_string: str) -> exp.StrToTime:
    """Parse text without raising on malformed or impossible values."""
    return exp.StrToTime(
        this=exp.Cast(this=value.copy(), to=_data_type("VARCHAR")),
        format=exp.Literal.string(format_string),
        safe=True,
    )


def _safe_date(value: exp.Expression) -> exp.Expression:
    """Convert ISO or US text, DATE, or TIMESTAMP to DATE, safely."""
    direct = exp.TryCast(this=value.copy(), to=_data_type("DATE"))
    us_text = exp.TryCast(
        this=_str_to_time(value, "%m/%d/%Y"),
        to=_data_type("DATE"),
    )
    return sql_template("COALESCE({0}, {1})", direct, us_text)


def _safe_datetime(value: exp.Expression) -> exp.Expression:
    """Convert text, DATE, or TIMESTAMP to TIMESTAMP, safely."""
    direct = exp.TryCast(this=value.copy(), to=_data_type("TIMESTAMP"))
    us_text = exp.TryCast(
        this=_str_to_time(value, "%m/%d/%Y"),
        to=_data_type("TIMESTAMP"),
    )
    return sql_template("COALESCE({0}, {1})", direct, us_text)


def _build_date(args, ctx: Ctx) -> exp.Expression:
    return _safe_date(args[0])


def _build_datetime(args, ctx: Ctx) -> exp.Expression:
    return _safe_datetime(args[0])


def _build_isdate(args, ctx: Ctx) -> exp.Expression:
    # IS NOT NULL alone would turn a NULL input into FALSE, so handle NULL first.
    return sql_template(
        "CASE WHEN {0} IS NULL THEN NULL ELSE {1} IS NOT NULL END",
        args[0],
        _safe_date(args[0]),
    )


def _build_makedate(args, ctx: Ctx) -> exp.Expression:
    # A canonical ISO string plus TRY_CAST validates month lengths and leap days.
    # SQL concatenation also supplies the required NULL propagation.
    return sql_template(
        "TRY_CAST("
        "LPAD(CAST({0} AS VARCHAR), 4, '0') || '-' || "
        "LPAD(CAST({1} AS VARCHAR), 2, '0') || '-' || "
        "LPAD(CAST({2} AS VARCHAR), 2, '0') AS DATE)",
        args[0],
        args[1],
        args[2],
    )


def _build_maketime(args, ctx: Ctx) -> exp.Expression:
    # MAKE_TIME returns a native TIME (datetime.time through DuckDB).
    # fn_datepart.py can consume that value directly: _extract_source only adds
    # casts for NULL and string literals, so EXTRACT receives the TIME itself.
    # Do not add a TIME -> TIMESTAMP cast here; that cast is not portable and
    # can fail on DuckDB.
    #
    # NULL comparisons are not true, so NULL parts take the ELSE branch. CASE
    # evaluates MAKE_TIME only for valid parts, preventing out-of-range values
    # from raising. The upper second bound is exclusive to admit fractions.
    return sql_template(
        "CASE WHEN {0} BETWEEN 0 AND 23 "
        "AND {1} BETWEEN 0 AND 59 "
        "AND {2} >= 0 AND {2} < 60 THEN "
        "MAKE_TIME("
        "CAST({0} AS BIGINT), "
        "CAST({1} AS BIGINT), "
        "CAST({2} AS DOUBLE)) "
        "ELSE NULL END",
        args[0],
        args[1],
        args[2],
    )


def _build_makedatetime(args, ctx: Ctx) -> exp.Expression:
    # Casting the first argument to DATE discards its time part. DATE + TIME
    # produces a TIMESTAMP in DuckDB; the explicit outer cast also makes the
    # result type clear to subsequent expression generation. Casting the second
    # argument to TIME accepts both native TIME values and datetime values,
    # whose time-of-day is retained.
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL ELSE "
        "CAST(CAST({0} AS DATE) + CAST({1} AS TIME) AS TIMESTAMP) END",
        args[0],
        args[1],
    )


# Longer tokens must be recognized before their prefixes. The boolean records
# whether the token makes the result a datetime rather than a date-only value.
_ICU_TOKENS = (
    ("yyyy", "%Y", False),
    ("MMMM", "%B", False),
    ("EEEE", "%A", False),
    ("MMM", "%b", False),
    ("EEE", "%a", False),
    ("yy", "%y", False),
    ("MM", "%m", False),
    ("dd", "%d", False),
    ("HH", "%H", True),
    ("hh", "%I", True),
    ("mm", "%M", True),
    ("ss", "%S", True),
    ("d", "%e", False),
    ("a", "%p", True),
)


def _literal_pattern(node: exp.Expression) -> str:
    while isinstance(node, exp.Paren):
        node = node.this
    if isinstance(node, exp.Literal) and node.args.get("is_string"):
        return str(node.this)
    raise ValueError("DATEPARSE pattern must be a string literal")


def _icu_to_strptime(pattern: str) -> Tuple[str, bool]:
    """Translate ICU/Java pattern letters, preserving quoted literal text."""
    parts = []
    has_time = False
    index = 0
    length = len(pattern)

    while index < length:
        char = pattern[index]

        if char == "'":
            # Two adjacent quotes denote a literal apostrophe outside a quoted
            # section. Inside a quoted section they are handled similarly.
            if index + 1 < length and pattern[index + 1] == "'":
                parts.append("'")
                index += 2
                continue

            index += 1
            literal = []
            closed = False
            while index < length:
                char = pattern[index]
                if char == "'":
                    if index + 1 < length and pattern[index + 1] == "'":
                        literal.append("'")
                        index += 2
                        continue
                    closed = True
                    index += 1
                    break
                literal.append(char)
                index += 1

            if not closed:
                raise ValueError("Unclosed quoted literal in DATEPARSE pattern")
            parts.append("".join(literal).replace("%", "%%"))
            continue

        for token, converted, is_time in _ICU_TOKENS:
            if pattern.startswith(token, index):
                parts.append(converted)
                has_time = has_time or is_time
                index += len(token)
                break
        else:
            # Punctuation, whitespace, and other non-pattern characters are
            # literal. Percent must be escaped in a strptime format string.
            parts.append("%%" if char == "%" else char)
            index += 1

    return "".join(parts), has_time


def _build_dateparse(args, ctx: Ctx) -> exp.Expression:
    pattern = _literal_pattern(args[0])
    format_string, _ = _icu_to_strptime(pattern)
    # StrToTime produces a TIMESTAMP even for a date-only pattern, giving that
    # day at midnight. DATEPARSE must never narrow the result to DATE.
    return _str_to_time(args[1], format_string)


reg(
    FUNCS,
    "DATE",
    "Date",
    "DATE(value)",
    "Safely converts a string, date, or datetime to a date.",
    1,
    1,
    "date",
    _build_date,
)
reg(
    FUNCS,
    "DATETIME",
    "Date",
    "DATETIME(value)",
    "Safely converts a string, date, or datetime to a datetime.",
    1,
    1,
    "datetime",
    _build_datetime,
)
reg(
    FUNCS,
    "ISDATE",
    "Date",
    "ISDATE(string)",
    "Returns whether a string is an ISO or US date, or NULL for NULL input.",
    1,
    1,
    "boolean",
    _build_isdate,
)
reg(
    FUNCS,
    "MAKEDATE",
    "Date",
    "MAKEDATE(year, month, day)",
    "Constructs a valid date, returning NULL for invalid or NULL parts.",
    3,
    3,
    "date",
    _build_makedate,
)
reg(
    FUNCS,
    "MAKETIME",
    "Date",
    "MAKETIME(hour, minute, second)",
    "Constructs a native time, returning NULL for invalid or NULL parts.",
    3,
    3,
    # FuncDef has no separate public "time" type name. Retain the existing
    # datetime metadata while the SQL expression itself returns TIME.
    "datetime",
    _build_maketime,
)
reg(
    FUNCS,
    "MAKEDATETIME",
    "Date",
    "MAKEDATETIME(date, time)",
    "Combines the date part of one value with the time part of another.",
    2,
    2,
    "datetime",
    _build_makedatetime,
)
reg(
    FUNCS,
    "DATEPARSE",
    "Date",
    "DATEPARSE(pattern, string)",
    "Safely parses text using an ICU/Java-style date pattern.",
    2,
    2,
    "datetime",
    _build_dateparse,
)
