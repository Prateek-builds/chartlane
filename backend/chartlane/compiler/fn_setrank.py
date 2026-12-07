# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""CHARTLANE_MEMBER_RANK: internal aggregate behind Top/Bottom N sets (not a Tableau function).

`{FIXED [Region] : CHARTLANE_MEMBER_RANK(SUM([Sales]), 'desc')} <= 3` is true for the three members with the largest sum (ties
for the last place are broken by the member value, so exactly N members qualify, like Tableau's Top N); 'asc' ranks from
the smallest. NULL aggregates rank last."""
from typing import Dict

from chartlane.compiler.funcdef import AGGREGATE, FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}


def _build(args, ctx):
    direction = str(getattr(args[1], "name", "desc")).lower() if len(args) > 1 else "desc"
    order = "ASC" if direction == "asc" else "DESC"
    if len(args) > 2:    # tie-break on the member itself, so the same N members win on every run
        return sql_template("ROW_NUMBER() OVER (ORDER BY {0} %s NULLS LAST, {2} ASC NULLS LAST)" % order, args[0], args[1], args[2])
    return sql_template("ROW_NUMBER() OVER (ORDER BY {0} %s NULLS LAST)" % order, args[0])


reg(
    FUNCS,
    "CHARTLANE_MEMBER_RANK",
    "Aggregate",
    "CHARTLANE_MEMBER_RANK(aggregate, 'desc'|'asc', member)",
    "Internal: the position (1 = best, ties broken by the member) of the group among all groups by an aggregate; used by Top/Bottom N sets.",
    1,
    3,
    "integer",
    _build,
    kind=AGGREGATE,
)
