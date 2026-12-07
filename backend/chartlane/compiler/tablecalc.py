# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
def quick_formula(tc: dict, inner: str) -> str:
    """Build the formula text for a quick table calculation."""
    kind = tc.get("type")
    relative_to = tc.get("relativeTo", "previous")
    if relative_to not in ("previous", "next", "first", "last"):
        raise ValueError("unsupported relativeTo: {}".format(relative_to))
    # the row the difference is taken against
    target = {"previous": "-1", "next": "1", "first": "FIRST()", "last": "LAST()"}[relative_to]

    if kind in ("running_total", "ytd_total"):
        agg = str(tc.get("agg", "SUM")).upper()
        return "RUNNING_{}({})".format(agg, inner)

    if kind == "difference":
        return "{} - LOOKUP({}, {})".format(inner, inner, target)

    if kind == "percent_difference":
        lookup = "LOOKUP({}, {})".format(inner, target)
        return "({} - {}) / ABS({})".format(inner, lookup, lookup)

    if kind == "percent_of_total":
        return "{} / TOTAL({})".format(inner, inner)

    if kind == "rank":
        rank_functions = {
            "competition": "RANK",
            "dense": "RANK_DENSE",
            "unique": "RANK_UNIQUE",
        }
        rank_type = tc.get("rankType", "competition")
        if rank_type not in rank_functions:
            raise ValueError("unknown rank type: {}".format(rank_type))
        direction = tc.get("direction", "desc")
        return "{}({}, '{}')".format(
            rank_functions[rank_type], inner, direction
        )

    if kind == "percentile":
        return "RANK_PERCENTILE({})".format(inner)

    if kind == "moving_average":
        window = tc.get("window") or {}
        prev = window.get("prev", 2)
        next_ = window.get("next", 0)
        return "WINDOW_AVG({}, {}, {})".format(inner, -prev, next_)

    if kind == "yoy_growth":
        # year over year: relative to the previous value along the addressing (the view has years across)
        lookup = "LOOKUP({}, -1)".format(inner)
        return "({} - {}) / ABS({})".format(inner, lookup, lookup)

    if kind == "compound_growth":
        # compound growth rate per period since the first value
        return "({0} / LOOKUP({0}, FIRST())) ^ (1 / (INDEX() - 1)) - 1".format(inner)

    if kind == "index":
        return "INDEX()"

    raise ValueError("unknown quick table calc type: {}".format(kind))
