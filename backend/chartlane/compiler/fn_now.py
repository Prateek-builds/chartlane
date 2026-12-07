# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from typing import Dict

from chartlane.compiler.funcdef import FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}


def _build_today(args, ctx):
    return sql_template("CURRENT_DATE")


def _build_now(args, ctx):
    # Remove the time-zone qualifier while retaining the current timestamp.
    return sql_template("CAST(CURRENT_TIMESTAMP AS TIMESTAMP)")


reg(FUNCS, "TODAY", "Date", "TODAY()", "Returns the current date.", 0, 0, "date", _build_today)
reg(FUNCS, "NOW", "Date", "NOW()", "Returns the current date and time.", 0, 0, "datetime", _build_now)
