# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Logical and type-conversion functions for the calculation compiler."""
from typing import Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, FuncDef, reg, sql_template


FUNCS: Dict[str, FuncDef] = {}


def _iif_type(types: List[str]) -> str:
    """Determine the common type of IIF's then and else branches."""
    branches = [t for t in types[1:3] if t not in ("null", "unknown")]
    if not branches:
        return "unknown"
    if all(t in ("integer", "real") for t in branches):
        return "real" if "real" in branches else "integer"
    return branches[0]


def _ifnull_type(types: List[str]) -> str:
    if not types:
        return "unknown"
    first = types[0]
    second = types[1] if len(types) > 1 else "unknown"
    if first in ("null", "unknown"):
        return second
    if first == "integer" and second == "real":
        return "real"
    return first


def _iif(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    """Use a searched CASE so an unknown test can be distinguished from FALSE."""
    unknown = args[3] if len(args) > 3 else exp.Null()
    return sql_template(
        "CASE WHEN {0} THEN {1} WHEN {0} IS NULL THEN {3} ELSE {2} END",
        args[0],
        args[1],
        args[2],
        unknown,
    )


def _ifnull(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return sql_template("COALESCE({0}, {1})", args[0], args[1])


def _isnull(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return sql_template("{0} IS NULL", args[0])


def _zn(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return sql_template("COALESCE({0}, 0)", args[0])


def _str(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    arg_type = ctx.arg_types[0] if ctx.arg_types else "unknown"

    if arg_type == "boolean":
        return sql_template(
            "CASE WHEN {0} IS NULL THEN NULL WHEN {0} THEN 'true' ELSE 'false' END",
            args[0],
        )

    if arg_type == "real":
        # Casting a whole DOUBLE directly to VARCHAR produces a trailing '.0'
        # in DuckDB. Whole values therefore go through BIGINT; other values
        # retain their ordinary decimal representation.
        return sql_template(
            "CASE WHEN {0} = TRUNC({0}) "
            "THEN CAST(CAST({0} AS BIGINT) AS VARCHAR) "
            "ELSE CAST({0} AS VARCHAR) END",
            args[0],
        )

    if arg_type == "datetime":
        # Timestamp casts use ISO-like text on the supported backends. Limiting
        # the result to 19 characters also removes any fractional seconds.
        return sql_template(
            "SUBSTRING(CAST({0} AS VARCHAR), 1, 19)",
            args[0],
        )

    if arg_type == "string":
        return args[0]

    # This covers integers, dates, NULL, and values whose type is not known.
    # Date casts produce yyyy-MM-dd, and casting NULL preserves NULL.
    return sql_template("CAST({0} AS VARCHAR)", args[0])


def _int(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    arg_type = ctx.arg_types[0] if ctx.arg_types else "unknown"

    if arg_type == "string":
        # The inner TRY_CAST turns unparsable text into NULL. The outer one also
        # prevents an out-of-range numeric string from raising during the final
        # integer conversion.
        return sql_template(
            "TRY_CAST(TRUNC(TRY_CAST({0} AS DOUBLE)) AS BIGINT)",
            args[0],
        )

    if arg_type == "boolean":
        return sql_template(
            "CASE WHEN {0} IS NULL THEN NULL WHEN {0} THEN 1 ELSE 0 END",
            args[0],
        )

    # TRUNC is explicit because a direct floating-point-to-integer cast may
    # round. The inner cast also preserves NULL as NULL.
    return sql_template(
        "CAST(TRUNC(CAST({0} AS DOUBLE)) AS BIGINT)",
        args[0],
    )


def _float(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    arg_type = ctx.arg_types[0] if ctx.arg_types else "unknown"

    if arg_type == "string":
        return sql_template("TRY_CAST({0} AS DOUBLE)", args[0])

    if arg_type == "boolean":
        return sql_template(
            "CASE WHEN {0} IS NULL THEN NULL "
            "WHEN {0} THEN CAST(1 AS DOUBLE) "
            "ELSE CAST(0 AS DOUBLE) END",
            args[0],
        )

    return sql_template("CAST({0} AS DOUBLE)", args[0])


reg(
    FUNCS,
    "IIF",
    "Logical",
    "IIF(test, then, else[, unknown])",
    "Returns then for TRUE, else for FALSE, and unknown (or NULL) for a NULL test.",
    3,
    4,
    "unknown",
    _iif,
    ret_fn=_iif_type,
)
reg(
    FUNCS,
    "IFNULL",
    "Logical",
    "IFNULL(a, b)",
    "Returns a unless it is NULL, in which case returns b.",
    2,
    2,
    "arg0",
    _ifnull,
    ret_fn=_ifnull_type,
)
reg(
    FUNCS,
    "ISNULL",
    "Logical",
    "ISNULL(a)",
    "Returns TRUE when a is NULL and FALSE otherwise.",
    1,
    1,
    "boolean",
    _isnull,
)
reg(
    FUNCS,
    "ZN",
    "Logical",
    "ZN(a)",
    "Returns a, replacing a NULL value with zero.",
    1,
    1,
    "arg0",
    _zn,
)
reg(
    FUNCS,
    "STR",
    "Type Conversion",
    "STR(x)",
    "Converts x to a string and preserves NULL.",
    1,
    1,
    "string",
    _str,
)
reg(
    FUNCS,
    "INT",
    "Type Conversion",
    "INT(x)",
    "Converts x to an integer, truncating real values toward zero.",
    1,
    1,
    "integer",
    _int,
)
reg(
    FUNCS,
    "FLOAT",
    "Type Conversion",
    "FLOAT(x)",
    "Converts x to a floating-point number and preserves NULL.",
    1,
    1,
    "real",
    _float,
)
