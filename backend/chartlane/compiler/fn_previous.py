# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""PREVIOUS_VALUE: a marker the table-calc planner turns into a recursive query (see tc_recursive.py)."""
from typing import Dict

from sqlglot import exp

from chartlane.compiler.funcdef import TABLECALC, FuncDef, reg

FUNCS: Dict[str, FuncDef] = {}

MARKER = "__TC_PV"


def _build(args, ctx):
    return exp.Anonymous(this=MARKER, expressions=[args[0].copy()])


reg(
    FUNCS,
    "PREVIOUS_VALUE",
    "Table Calculation",
    "PREVIOUS_VALUE(expression)",
    "Returns the value of this calculation in the previous row of the partition; in the first row, the expression.",
    1,
    1,
    "arg0",
    _build,
    kind=TABLECALC,
)
