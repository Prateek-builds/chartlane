# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Table calculations. Default view: K (k01..k12, one row each) on Rows, addressing down the rows, so each calc
sees the 12 values of N (or X) in order. Crosstab views use Grp on Rows and Cat on Columns.
Oracle values are computed by plain Python from the reference rows."""
import math
import statistics as st

from .case import V

N = [10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100]
X = [1.5, 2.5, None, 4.0, -1.5, 2.5, 2.5, None, 10.0, 20.0, 30.0, None]
K = ("K",)
DOWN = {"computeUsing": "table_down"}
LAST = len(N) - 1


def running(values, fn):
    out, seen = [], []
    for v in values:
        if v is not None:
            seen.append(v)
        out.append(fn(seen) if seen else None)
    return out


def window(values, fn, lo, hi):
    """lo/hi are offsets from the current row; None = FIRST()/LAST() side."""
    out = []
    for i in range(len(values)):
        a = 0 if lo is None else max(0, i + lo)
        b = len(values) - 1 if hi is None else min(len(values) - 1, i + hi)
        seen = [v for v in values[a:b + 1] if v is not None]
        out.append(fn(seen) if seen else None)
    return out


def rank(values, mode, desc=True):
    out = []
    ordered = sorted([v for v in values if v is not None], reverse=desc)
    for i, v in enumerate(values):
        if v is None:
            out.append(None)
        elif mode == "competition":
            out.append(ordered.index(v) + 1)
        elif mode == "dense":
            out.append(sorted(set(ordered), reverse=desc).index(v) + 1)
        elif mode == "modified":
            out.append(len(ordered) - ordered[::-1].index(v))
        elif mode == "unique":
            out.append(sum(1 for w in values[:i] if w is not None and (w > v if desc else w < v)) +
                       sum(1 for w in values[:i] if w == v) +
                       sum(1 for w in values if w is not None and (w > v if desc else w < v)) + 1 - sum(1 for w in values[:i] if w is not None and (w > v if desc else w < v)))
    return out


def pctl(v, p):
    v = sorted(v)
    pos = p * (len(v) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(v) - 1)
    return v[lo] + (pos - lo) * (v[hi] - v[lo])


def per_group_running(values, groups):
    out, acc = [], {}
    for v, g in zip(values, groups):
        acc[g] = acc.get(g, 0) + v
        out.append(acc[g])
    return out


GRP = list("AAAABBBBCCCC")
PAIRS = [(n, x) for n, x in zip(N, X) if x is not None]


def _cov(pairs, sample):
    mx, my = st.mean(p[0] for p in pairs), st.mean(p[1] for p in pairs)
    return sum((a - mx) * (b - my) for a, b in pairs) / (len(pairs) - (1 if sample else 0))


def _corr(pairs):
    return _cov(pairs, False) / (st.pstdev([p[0] for p in pairs]) * st.pstdev([p[1] for p in pairs]))

# Crosstab (Grp rows x Cat columns), SUM(N) per existing cell, rows ordered (Grp, Cat) with NULL last
XT = [("A", "x", 40), ("A", "y", 60), ("B", "x", 5), ("B", "y", 10), ("C", "x", 14), ("C", "y", 7), ("C", None, 100)]
XT_DIMS = {"dims": ("Grp",), "cols": ("Cat",)}


def xt(expected):
    return {(g, c): v for (g, c, _), v in zip(XT, expected)}


CASES = [
    # --- position functions
    V("tc.index.down", "INDEX()", list(range(1, 13)), K, "integer", compute=DOWN),
    V("tc.first.down", "FIRST()", [-i for i in range(12)], K, "integer", compute=DOWN),
    V("tc.last.down", "LAST()", [LAST - i for i in range(12)], K, "integer", compute=DOWN),
    V("tc.size.down", "SIZE()", [12] * 12, K, "integer", compute=DOWN),
    V("tc.index.restarts_per_partition", "INDEX()", [1, 2, 3, 4] * 3, ("Grp", "K"), compute={"computeUsing": "fields", "fields": ["K"]}),
    V("tc.size.per_partition", "SIZE()", [4] * 12, ("Grp", "K"), compute={"computeUsing": "fields", "fields": ["K"]}),

    # --- LOOKUP
    V("tc.lookup.previous", "LOOKUP(SUM([N]), -1)", [None] + N[:-1], K, compute=DOWN),
    V("tc.lookup.next", "LOOKUP(SUM([N]), 1)", N[1:] + [None], K, compute=DOWN),
    V("tc.lookup.self", "LOOKUP(SUM([N]), 0)", N, K, compute=DOWN),
    V("tc.lookup.two_back", "LOOKUP(SUM([N]), -2)", [None, None] + N[:-2], K, compute=DOWN),
    V("tc.lookup.first_plus_one", "LOOKUP(SUM([N]), FIRST() + 1)", [N[1]] * 12, K, compute=DOWN),
    V("tc.lookup.last", "LOOKUP(SUM([N]), LAST())", [N[-1]] * 12, K, compute=DOWN),
    V("tc.lookup.difference", "SUM([N]) - LOOKUP(SUM([N]), -1)", [None] + [N[i] - N[i - 1] for i in range(1, 12)], K, compute=DOWN),
    V("tc.lookup.null_values", "LOOKUP(SUM([X]), -1)", [None] + X[:-1], K, compute=DOWN),
    V("tc.lookup.respects_partition", "LOOKUP(SUM([N]), -1)", [None, 10, 20, 30, None, 5, 15, 0, None, 7, 7, 7], ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["K"]}),

    # --- PREVIOUS_VALUE
    V("tc.previous_value.running_sum", "PREVIOUS_VALUE(0) + SUM([N])", running(N, sum), K, compute=DOWN),
    V("tc.previous_value.counter", "PREVIOUS_VALUE(0) + 1", list(range(1, 13)), K, compute=DOWN),
    V("tc.previous_value.doubling", "PREVIOUS_VALUE(1) * 2", [2 ** (i + 1) for i in range(12)], K, compute=DOWN),
    V("tc.previous_value.per_partition", "PREVIOUS_VALUE(0) + SUM([N])", per_group_running(N, GRP), ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["K"]}),
    V("tc.previous_value.initial_is_the_expression", "PREVIOUS_VALUE(SUM([N])) + 1", [10 + i for i in range(1, 13)], K, compute=DOWN),
    V("tc.previous_value.with_window_function", "PREVIOUS_VALUE(0) + INDEX()", [i * (i + 1) // 2 for i in range(1, 13)], K, compute=DOWN),
    V("tc.previous_value.two_references", "PREVIOUS_VALUE(1) + PREVIOUS_VALUE(1)", [2 ** i for i in range(1, 13)], K, compute=DOWN),
    V("tc.previous_value.first_row_is_expression", "PREVIOUS_VALUE(SUM([N]))", [10] * 12, K, compute=DOWN, confirm=True),

    # --- RUNNING_*
    V("tc.running_sum.basic", "RUNNING_SUM(SUM([N]))", running(N, sum), K, compute=DOWN),
    V("tc.running_sum.nulls_skipped", "RUNNING_SUM(SUM([X]))", running(X, sum), K, compute=DOWN, confirm=True),
    V("tc.running_sum.per_partition", "RUNNING_SUM(SUM([N]))", per_group_running(N, GRP), ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["K"]}),
    V("tc.running_avg.basic", "RUNNING_AVG(SUM([N]))", running(N, st.mean), K, compute=DOWN),
    V("tc.running_min.basic", "RUNNING_MIN(SUM([N]))", running(N, min), K, compute=DOWN),
    V("tc.running_max.basic", "RUNNING_MAX(SUM([N]))", running(N, max), K, compute=DOWN),
    V("tc.running_count.basic", "RUNNING_COUNT(SUM([X]))", running(X, len), K, compute=DOWN, confirm=True),
    V("tc.running_sum.plain_ratio", "RUNNING_SUM(SUM([N])) / SUM([N])", [r / n if n else None for r, n in zip(running(N, sum), N)], K, compute=DOWN),

    # --- WINDOW_*: bounds are offsets from the current row; FIRST()/LAST() reach the partition edges
    V("tc.window_sum.whole_partition", "WINDOW_SUM(SUM([N]))", [sum(N)] * 12, K, compute=DOWN),
    V("tc.window_sum.centered", "WINDOW_SUM(SUM([N]), -1, 1)", window(N, sum, -1, 1), K, compute=DOWN),
    V("tc.window_sum.to_current", "WINDOW_SUM(SUM([N]), FIRST(), 0)", running(N, sum), K, compute=DOWN),
    V("tc.window_sum.from_current", "WINDOW_SUM(SUM([N]), 0, LAST())", window(N, sum, 0, None), K, compute=DOWN),
    V("tc.window_sum.trailing_three", "WINDOW_SUM(SUM([N]), -2, 0)", window(N, sum, -2, 0), K, compute=DOWN),
    V("tc.window_sum.ahead_only", "WINDOW_SUM(SUM([N]), 1, 2)", window(N, sum, 1, 2), K, compute=DOWN),
    V("tc.window_avg.moving", "WINDOW_AVG(SUM([N]), -2, 0)", window(N, st.mean, -2, 0), K, compute=DOWN),
    V("tc.window_avg.whole", "WINDOW_AVG(SUM([N]))", [sum(N) / 12] * 12, K, compute=DOWN),
    V("tc.window_min.centered", "WINDOW_MIN(SUM([N]), -1, 1)", window(N, min, -1, 1), K, compute=DOWN),
    V("tc.window_max.centered", "WINDOW_MAX(SUM([N]), -1, 1)", window(N, max, -1, 1), K, compute=DOWN),
    V("tc.window_count.ignores_null", "WINDOW_COUNT(SUM([X]))", [9] * 12, K, compute=DOWN),
    V("tc.window_median.centered", "WINDOW_MEDIAN(SUM([N]), -2, 2)", window(N, st.median, -2, 2), K, compute=DOWN, confirm=True),
    V("tc.window_stdev.whole", "WINDOW_STDEV(SUM([N]))", [st.stdev(N)] * 12, K, compute=DOWN),
    V("tc.window_stdevp.whole", "WINDOW_STDEVP(SUM([N]))", [st.pstdev(N)] * 12, K, compute=DOWN),
    V("tc.window_var.whole", "WINDOW_VAR(SUM([N]))", [st.variance(N)] * 12, K, compute=DOWN),
    V("tc.window_varp.whole", "WINDOW_VARP(SUM([N]))", [st.pvariance(N)] * 12, K, compute=DOWN),
    V("tc.window_percentile.whole", "WINDOW_PERCENTILE(SUM([N]), 0.5)", [pctl(N, 0.5)] * 12, K, compute=DOWN, confirm=True),
    V("tc.window_percentile.max", "WINDOW_PERCENTILE(SUM([N]), 1)", [100] * 12, K, compute=DOWN),
    V("tc.window_corr.whole", "WINDOW_CORR(SUM([N]), SUM([X]))", [_corr(PAIRS)] * 12, K, compute=DOWN, tol=1e-9),
    V("tc.window_covar.whole", "WINDOW_COVAR(SUM([N]), SUM([X]))", [_cov(PAIRS, True)] * 12, K, compute=DOWN, tol=1e-9),
    V("tc.window_covarp.whole", "WINDOW_COVARP(SUM([N]), SUM([X]))", [_cov(PAIRS, False)] * 12, K, compute=DOWN, tol=1e-9),
    V("tc.window_sum.per_partition", "WINDOW_SUM(SUM([N]))", [100] * 4 + [15] * 4 + [121] * 4, ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["K"]}),
    V("tc.window_sum.nulls_ignored", "WINDOW_SUM(SUM([X]))", [sum(x for x in X if x is not None)] * 12, K, compute=DOWN),

    # --- restart every / at the level (Sheet Spec v0.2: Pill.tableCalc.restartEvery)
    V("tc.restart.running_sum_by_group", "RUNNING_SUM(SUM([N]))", per_group_running(N, GRP), ("Grp", "K"),
      compute={"computeUsing": "table_down", "restartEvery": "Grp"}),
    V("tc.restart.index_by_group", "INDEX()", [1, 2, 3, 4] * 3, ("Grp", "K"), compute={"computeUsing": "table_down", "restartEvery": "Grp"}),
    V("tc.restart.rank_by_group", "RANK(SUM([N]))", rank(N[0:4], "competition") + rank(N[4:8], "competition") + rank(N[8:12], "competition"),
      ("Grp", "K"), compute={"computeUsing": "table_down", "restartEvery": "Grp"}),
    V("tc.restart.total_by_group", "TOTAL(SUM([N]))", [100] * 4 + [15] * 4 + [121] * 4, ("Grp", "K"),
      compute={"computeUsing": "table_down", "restartEvery": "Grp"}),
    V("tc.restart.crosstab_across", "RUNNING_SUM(SUM([N]))", xt([40, 100, 5, 15, 14, 21, 121]), compute={"computeUsing": "table_across_then_down", "restartEvery": "Grp"}, **XT_DIMS),

    # --- at the level (Pill.tableCalc.atLevel): finer addressed dimensions share their group's result
    V("tc.atlevel.running_sum_at_group", "RUNNING_SUM(SUM([N]))", [100] * 4 + [115] * 4 + [236] * 4, ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["Grp", "K"], "atLevel": "Grp"}),
    V("tc.atlevel.deepest_is_default", "RUNNING_SUM(SUM([N]))", running(N, sum), ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["Grp", "K"], "atLevel": "deepest"}),
    V("tc.atlevel.window_sum_at_group", "WINDOW_SUM(SUM([N]), FIRST(), 0)", [100] * 4 + [115] * 4 + [236] * 4, ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["Grp", "K"], "atLevel": "Grp"}),

    # --- RANK family (desc is the default; ties share a rank)
    V("tc.rank.desc_default", "RANK(SUM([N]))", rank(N, "competition"), K, "integer", compute=DOWN),
    V("tc.rank.asc", "RANK(SUM([N]), 'asc')", rank(N, "competition", False), K, compute=DOWN),
    V("tc.rank.nulls_are_null", "RANK(SUM([X]))", rank(X, "competition"), K, compute=DOWN, confirm=True),
    V("tc.rank_dense.desc", "RANK_DENSE(SUM([N]))", rank(N, "dense"), K, compute=DOWN),
    V("tc.rank_dense.asc", "RANK_DENSE(SUM([N]), 'asc')", rank(N, "dense", False), K, compute=DOWN),
    V("tc.rank_modified.desc", "RANK_MODIFIED(SUM([N]))", rank(N, "modified"), K, compute=DOWN),
    V("tc.rank_modified.asc", "RANK_MODIFIED(SUM([N]), 'asc')", rank(N, "modified", False), K, compute=DOWN),
    V("tc.rank_unique.desc", "RANK_UNIQUE(SUM([N]))", [6, 4, 3, 2, 10, 5, 11, 12, 7, 8, 9, 1], K, compute=DOWN),
    V("tc.rank_unique.asc", "RANK_UNIQUE(SUM([N]), 'asc')", [7, 9, 10, 11, 3, 8, 2, 1, 4, 5, 6, 12], K, compute=DOWN),
    V("tc.rank_percentile.default_asc", "RANK_PERCENTILE(SUM([N]))",
      [(a - 1) / 11 for a in rank(N, "competition", False)], K, compute=DOWN, confirm=True),
    V("tc.rank_percentile.desc", "RANK_PERCENTILE(SUM([N]), 'desc')",
      [(a - 1) / 11 for a in rank(N, "competition")], K, compute=DOWN, confirm=True),
    V("tc.rank.per_partition", "RANK(SUM([N]))", [4, 3, 2, 1, 1, 2, 3, 4, 1, 1, 1, 1][:0] or [rank(N[i:i + 4], "competition") for i in (0, 4, 8)][0] +
      rank(N[4:8], "competition") + rank(N[8:12], "competition"), ("Grp", "K"), compute={"computeUsing": "fields", "fields": ["K"]}),

    # --- TOTAL re-aggregates the underlying rows (it is not a sum of the displayed values)
    V("tc.total.sum", "TOTAL(SUM([N]))", [sum(N)] * 3, ("Grp",), compute=DOWN),
    V("tc.total.percent_of_total", "SUM([N]) / TOTAL(SUM([N]))", [100 / 236, 15 / 236, 121 / 236], ("Grp",), compute=DOWN),
    V("tc.total.avg_is_row_weighted", "TOTAL(AVG([N]))", [sum(N) / 12] * 3, ("Cat",), compute=DOWN),
    V("tc.total.count", "TOTAL(COUNT([X]))", [9] * 3, ("Grp",), compute=DOWN),
    V("tc.total.max", "TOTAL(MAX([N]))", [100] * 3, ("Grp",), compute=DOWN),
    V("tc.total.per_partition", "TOTAL(SUM([N]))", [100] * 4 + [15] * 4 + [121] * 4, ("Grp", "K"),
      compute={"computeUsing": "fields", "fields": ["K"]}),

    # --- addressing and partitioning on a Grp x Cat crosstab
    V("tc.addr.across", "RUNNING_SUM(SUM([N]))", xt([40, 100, 5, 15, 14, 21, 121]), compute={"computeUsing": "table_across"}, **XT_DIMS),
    V("tc.addr.down", "RUNNING_SUM(SUM([N]))", xt([40, 60, 45, 70, 59, 77, 100]), compute=DOWN, **XT_DIMS),
    V("tc.addr.across_then_down", "RUNNING_SUM(SUM([N]))", xt([40, 100, 105, 115, 129, 136, 236]),
      compute={"computeUsing": "table_across_then_down"}, **XT_DIMS),
    V("tc.addr.cell", "RUNNING_SUM(SUM([N]))", xt([40, 60, 5, 10, 14, 7, 100]), compute={"computeUsing": "cell"}, **XT_DIMS),
    V("tc.addr.field_cat", "RUNNING_SUM(SUM([N]))", xt([40, 100, 5, 15, 14, 21, 121]),
      compute={"computeUsing": "fields", "fields": ["Cat"]}, **XT_DIMS),
    V("tc.addr.field_grp", "RUNNING_SUM(SUM([N]))", xt([40, 60, 45, 70, 59, 77, 100]),
      compute={"computeUsing": "fields", "fields": ["Grp"]}, **XT_DIMS),
    V("tc.addr.field_both", "RUNNING_SUM(SUM([N]))", xt([40, 100, 105, 115, 129, 136, 236]),
      compute={"computeUsing": "fields", "fields": ["Grp", "Cat"]}, **XT_DIMS),
    V("tc.addr.index_across", "INDEX()", xt([1, 2, 1, 2, 1, 2, 3]), compute={"computeUsing": "table_across"}, **XT_DIMS),
    V("tc.addr.index_down", "INDEX()", xt([1, 1, 2, 2, 3, 3, 1]), compute=DOWN, **XT_DIMS),
    V("tc.addr.size_across", "SIZE()", xt([2, 2, 2, 2, 3, 3, 3]), compute={"computeUsing": "table_across"}, **XT_DIMS),
    V("tc.addr.total_down", "TOTAL(SUM([N]))", xt([59, 77, 59, 77, 59, 77, 100]), compute=DOWN, **XT_DIMS),
    V("tc.addr.percent_of_row", "SUM([N]) / TOTAL(SUM([N]))", xt([0.4, 0.6, 1 / 3, 2 / 3, 14 / 121, 7 / 121, 100 / 121]),
      compute={"computeUsing": "table_across"}, **XT_DIMS),
]
