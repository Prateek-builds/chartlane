# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Scalar numeric functions for the calculation compiler."""
from typing import Callable, Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, FuncDef, lit, reg, sql_template


FUNCS: Dict[str, FuncDef] = {}


def _template(template: str) -> Callable[[List[exp.Expression], Ctx], exp.Expression]:
    """Create a function builder from a SQL expression template."""
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return sql_template(template, *args)

    return build


def _round(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if len(args) == 1:
        return sql_template("ROUND({0})", args[0])
    return sql_template("ROUND({0}, {1})", args[0], args[1])


def _log(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    base = args[1] if len(args) > 1 else lit(10)
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL OR {0} <= 0 "
        "OR {1} <= 0 OR {1} = 1 THEN NULL "
        "ELSE LN({0}) / NULLIF(LN({1}), 0) END",
        args[0],
        base,
    )


def _power(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    # A negative base is valid for integral exponents only. Zero to a
    # negative power is a division-by-zero domain error.
    return sql_template(
        "CASE WHEN {0} IS NULL OR {1} IS NULL "
        "OR ({0} = 0 AND {1} < 0) "
        "OR ({0} < 0 AND {1} <> FLOOR({1})) "
        "THEN NULL ELSE POWER({0}, {1}) END",
        args[0],
        args[1],
    )


reg(
    FUNCS,
    "ABS",
    "Number",
    "ABS(number)",
    "Returns the absolute value of number.",
    1,
    1,
    "arg0",
    _template("ABS({0})"),
)
reg(
    FUNCS,
    "CEILING",
    "Number",
    "CEILING(number)",
    "Rounds number up to the nearest integer.",
    1,
    1,
    "integer",
    _template("CEIL({0})"),
)
reg(
    FUNCS,
    "FLOOR",
    "Number",
    "FLOOR(number)",
    "Rounds number down to the nearest integer.",
    1,
    1,
    "integer",
    _template("FLOOR({0})"),
)
reg(
    FUNCS,
    "ROUND",
    "Number",
    "ROUND(number[, decimals])",
    "Rounds number to decimals places, rounding halfway values away from zero.",
    1,
    2,
    "arg0",
    _round,
)
reg(
    FUNCS,
    "SQRT",
    "Number",
    "SQRT(number)",
    "Returns the square root of number, or NULL for a negative input.",
    1,
    1,
    "real",
    _template(
        "CASE WHEN {0} IS NULL OR {0} < 0 THEN NULL ELSE SQRT({0}) END"
    ),
)
reg(
    FUNCS,
    "SQUARE",
    "Number",
    "SQUARE(number)",
    "Returns number multiplied by itself.",
    1,
    1,
    "arg0",
    _template("{0} * {0}"),
)
reg(
    FUNCS,
    "POWER",
    "Number",
    "POWER(number, power)",
    "Raises number to power, returning NULL for invalid real domains.",
    2,
    2,
    "real",
    _power,
)
reg(
    FUNCS,
    "EXP",
    "Number",
    "EXP(number)",
    "Returns e raised to the specified power.",
    1,
    1,
    "real",
    _template("EXP({0})"),
)
reg(
    FUNCS,
    "LN",
    "Number",
    "LN(number)",
    "Returns the natural logarithm of number, or NULL when number is not positive.",
    1,
    1,
    "real",
    _template(
        "CASE WHEN {0} IS NULL OR {0} <= 0 THEN NULL ELSE LN({0}) END"
    ),
)
reg(
    FUNCS,
    "LOG",
    "Number",
    "LOG(number[, base])",
    "Returns the logarithm of number in base, using base 10 when omitted.",
    1,
    2,
    "real",
    _log,
)
reg(
    FUNCS,
    "SIGN",
    "Number",
    "SIGN(number)",
    "Returns -1, 0, or 1 according to whether number is negative, zero, or positive.",
    1,
    1,
    "integer",
    _template("SIGN({0})"),
)
reg(
    FUNCS,
    "SIN",
    "Number",
    "SIN(number)",
    "Returns the sine of number, with number expressed in radians.",
    1,
    1,
    "real",
    _template("SIN({0})"),
)
reg(
    FUNCS,
    "COS",
    "Number",
    "COS(number)",
    "Returns the cosine of number, with number expressed in radians.",
    1,
    1,
    "real",
    _template("COS({0})"),
)
reg(
    FUNCS,
    "TAN",
    "Number",
    "TAN(number)",
    "Returns the tangent of number, with number expressed in radians.",
    1,
    1,
    "real",
    _template("TAN({0})"),
)
reg(
    FUNCS,
    "ASIN",
    "Number",
    "ASIN(number)",
    "Returns the arcsine of number in radians, or NULL outside [-1, 1].",
    1,
    1,
    "real",
    _template(
        "CASE WHEN {0} IS NULL OR {0} < -1 OR {0} > 1 "
        "THEN NULL ELSE ASIN({0}) END"
    ),
)
reg(
    FUNCS,
    "ACOS",
    "Number",
    "ACOS(number)",
    "Returns the arccosine of number in radians, or NULL outside [-1, 1].",
    1,
    1,
    "real",
    _template(
        "CASE WHEN {0} IS NULL OR {0} < -1 OR {0} > 1 "
        "THEN NULL ELSE ACOS({0}) END"
    ),
)
reg(
    FUNCS,
    "ATAN",
    "Number",
    "ATAN(number)",
    "Returns the arctangent of number in radians.",
    1,
    1,
    "real",
    _template("ATAN({0})"),
)
reg(
    FUNCS,
    "ATAN2",
    "Number",
    "ATAN2(y, x)",
    "Returns the arctangent of y / x in radians, using both signs to choose the quadrant.",
    2,
    2,
    "real",
    _template("ATAN2({0}, {1})"),
)
reg(
    FUNCS,
    "COT",
    "Number",
    "COT(number)",
    "Returns the cotangent of number in radians, or NULL when its sine is zero.",
    1,
    1,
    "real",
    _template("COS({0}) / NULLIF(SIN({0}), 0)"),
)
reg(
    FUNCS,
    "DEGREES",
    "Number",
    "DEGREES(number)",
    "Converts an angle in radians to degrees.",
    1,
    1,
    "real",
    _template("DEGREES({0})"),
)
reg(
    FUNCS,
    "RADIANS",
    "Number",
    "RADIANS(number)",
    "Converts an angle in degrees to radians.",
    1,
    1,
    "real",
    _template("RADIANS({0})"),
)
reg(
    FUNCS,
    "PI",
    "Number",
    "PI()",
    "Returns the value of pi.",
    0,
    0,
    "real",
    _template("PI()"),
)
reg(
    FUNCS,
    "DIV",
    "Number",
    "DIV(dividend, divisor)",
    "Returns the integer part of dividend / divisor, truncating toward zero.",
    2,
    2,
    "integer",
    _template("CAST(TRUNC({0} / NULLIF({1}, 0)) AS BIGINT)"),
)
