# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""LOD expressions. Tableau's order: extract/data-source filters, context filters, FIXED, dimension filters, INCLUDE/EXCLUDE,
measure filters, table calcs. So context filters change FIXED results; ordinary dimension filters do not."""
from .case import E, V

K = ("K",)
GRP_SUM = [100] * 4 + [15] * 4 + [121] * 4
GRP_FILTER_A = {"field": {"field": "Grp", "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None},
                "kind": "categorical", "values": ["A"], "exclude": False}

CASES = [
    V("lod.fixed.one_dim", "MIN({FIXED [Grp] : SUM([N])})", GRP_SUM, K),
    V("lod.fixed.table_scope", "MIN({FIXED : SUM([N])})", [236] * 12, K),
    V("lod.fixed.shorthand_table_scope", "MIN({SUM([N])})", [236] * 12, K, confirm=True),
    V("lod.fixed.two_dims", "MIN({FIXED [Grp], [Cat] : SUM([N])})", [40, 60, 40, 60, 5, 10, 5, 10, 14, 7, 14, 100], K),
    V("lod.fixed.null_dim_is_a_group", "MIN({FIXED [Cat] : SUM([N])})", [59, 77, 59, 77, 59, 77, 59, 77, 59, 77, 59, 100], K),
    V("lod.fixed.expression_dim", "MIN({FIXED YEAR([D]) : SUM([N])})", [60, 60, 60, 40, 12, 15, 0, -5, 7, 12, 7, 100], K),
    V("lod.fixed.countd", "MIN({FIXED [Grp] : COUNTD([Cat])})", [2] * 12, K),
    V("lod.fixed.avg", "MIN({FIXED [Grp] : AVG([N])})", [25.0] * 4 + [3.75] * 4 + [30.25] * 4, K),
    V("lod.fixed.max", "MIN({FIXED [Grp] : MAX([N])})", [40] * 4 + [15] * 4 + [100] * 4, K),
    V("lod.fixed.percent_of_group", "SUM([N]) / MIN({FIXED [Grp] : SUM([N])})",
      [n / g for n, g in zip([10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100], GRP_SUM)], K),
    V("lod.fixed.row_level_difference", "[N] - {FIXED [Grp] : AVG([N])}",
      [n - a for n, a in zip([10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100], [25.0] * 4 + [3.75] * 4 + [30.25] * 4)], K),
    V("lod.fixed.avg_of_fixed_is_row_weighted", "AVG({FIXED [Grp] : SUM([N])})", 944 / 12),
    V("lod.fixed.nested", "MIN({FIXED [Grp] : MAX({FIXED [Cat] : SUM([N])})})", [77] * 8 + [100] * 4, K),
    V("lod.fixed.view_level_sum_of_group_totals", "SUM({FIXED [Grp] : SUM([N])})", 944),
    V("lod.fixed.ignores_dimension_filter", "MIN({FIXED : SUM([N])})", [236] * 4, K, filters=[dict(GRP_FILTER_A)]),
    V("lod.fixed.sees_context_filter", "MIN({FIXED : SUM([N])})", [100] * 4, K, filters=[dict(GRP_FILTER_A, context=True)]),
    V("lod.fixed.group_total_under_dimension_filter", "MIN({FIXED [Grp] : SUM([N])})", [100] * 4, K, filters=[dict(GRP_FILTER_A)]),
    V("lod.include.avg_over_included_dim", "AVG({INCLUDE [Cat] : SUM([N])})", {"A": 50.0, "B": 7.5, "C": 121 / 3}, ("Grp",)),
    V("lod.include.sum_stays_same", "SUM({INCLUDE [Cat] : SUM([N])})", {"A": 100, "B": 15, "C": 121}, ("Grp",)),
    V("lod.include.max_over_included", "MAX({INCLUDE [Cat] : SUM([N])})", {"A": 60, "B": 10, "C": 100}, ("Grp",)),
    V("lod.include.dim_already_in_view_is_noop", "SUM({INCLUDE [Grp] : SUM([N])})", {"A": 100, "B": 15, "C": 121}, ("Grp",)),
    V("lod.exclude.dim_in_view", "MIN({EXCLUDE [Cat] : SUM([N])})",
      {("A", "x"): 100, ("A", "y"): 100, ("B", "x"): 15, ("B", "y"): 15, ("C", "x"): 121, ("C", "y"): 121, ("C", None): 121},
      ("Grp",), cols=("Cat",)),
    V("lod.exclude.all_dims", "MIN({EXCLUDE [Grp] : SUM([N])})", {"A": 236, "B": 236, "C": 236}, ("Grp",)),
    V("lod.exclude.percent_of_group", "SUM([N]) / MIN({EXCLUDE [Cat] : SUM([N])})",
      {("A", "x"): 0.4, ("A", "y"): 0.6, ("B", "x"): 5 / 15, ("B", "y"): 10 / 15, ("C", "x"): 14 / 121, ("C", "y"): 7 / 121, ("C", None): 100 / 121},
      ("Grp",), cols=("Cat",)),
    E("lod.err.missing_colon", "{FIXED [Grp] SUM([N])}"),
    E("lod.err.not_aggregate", "{FIXED [Grp] : [N]}"),
    E("lod.err.unknown_kind", "{AROUND [Grp] : SUM([N])}"),
    E("lod.err.unknown_dim", "{FIXED [Nope] : SUM([N])}", "Nope"),
]
