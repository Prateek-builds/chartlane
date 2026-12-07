# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Aggregate functions over the 12-row reference table, without and with a dimension in the view."""
import datetime as dt
import math
import statistics as st

from .case import E, V

D, T = dt.date, dt.datetime
ROWS = [  # Grp, Cat, N, X
    ("A", "x", 10, 1.5), ("A", "y", 20, 2.5), ("A", "x", 30, None), ("A", "y", 40, 4.0),
    ("B", "x", 5, -1.5), ("B", "y", 15, 2.5), ("B", "x", 0, 2.5), ("B", "y", -5, None),
    ("C", "x", 7, 10.0), ("C", "y", 7, 20.0), ("C", "x", 7, 30.0), ("C", None, 100, None),
]
N = [r[2] for r in ROWS]
XS = [r[3] for r in ROWS if r[3] is not None]
PAIRS = [(r[2], r[3]) for r in ROWS if r[3] is not None]


def by_grp(fn, col=2):
    return {g: fn([r[col] for r in ROWS if r[0] == g and r[col] is not None]) for g in "ABC"}


def pct(values, p):
    v = sorted(values)
    pos = p * (len(v) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(v) - 1)
    return v[lo] + (pos - lo) * (v[hi] - v[lo])


def cov(pairs, sample):
    mx, my = st.mean(p[0] for p in pairs), st.mean(p[1] for p in pairs)
    return sum((a - mx) * (b - my) for a, b in pairs) / (len(pairs) - (1 if sample else 0))


def corr(pairs):
    return cov(pairs, False) / (st.pstdev([p[0] for p in pairs]) * st.pstdev([p[1] for p in pairs]))


G = ("Grp",)

CASES = [
    # --- SUM COUNT COUNTD AVG MIN MAX
    V("agg.sum.all", "SUM([N])", sum(N), (), "integer"),
    V("agg.sum.real_ignores_null", "SUM([X])", sum(XS), (), "real"),
    V("agg.sum.by_group", "SUM([N])", by_grp(sum), G),
    V("agg.sum.expression", "SUM([N] * 2)", 2 * sum(N)),
    V("agg.sum.conditional", "SUM(IF [Grp] = 'A' THEN [N] END)", 100),
    V("agg.sum.no_rows_is_null", "SUM(IF [N] > 1000 THEN [N] END)", None),
    V("agg.sum.zn_expression", "SUM(ZN([X]))", sum(XS)),
    V("agg.count.excludes_null", "COUNT([X])", len(XS), (), "integer"),
    V("agg.count.all_rows", "COUNT([N])", 12),
    V("agg.count.string_with_null", "COUNT([Cat])", 11),
    V("agg.count.by_group", "COUNT([X])", by_grp(len, 3), G),
    V("agg.count.no_rows_is_zero", "COUNT(IF [N] > 1000 THEN [N] END)", 0),
    V("agg.count.conditional", "COUNT(IF [N] > 10 THEN [ID] END)", len([n for n in N if n > 10])),
    V("agg.countd.numbers", "COUNTD([N])", len(set(N)), (), "integer"),
    V("agg.countd.excludes_null", "COUNTD([Cat])", 2),
    V("agg.countd.strings", "COUNTD([Grp])", 3),
    V("agg.countd.by_group", "COUNTD([Cat])", {"A": 2, "B": 2, "C": 2}, G),
    V("agg.avg.all", "AVG([N])", sum(N) / 12, (), "real"),
    V("agg.avg.ignores_null", "AVG([X])", st.mean(XS)),
    V("agg.avg.by_group", "AVG([N])", by_grp(st.mean), G),
    V("agg.avg.zn_counts_nulls", "AVG(ZN([X]))", sum(XS) / 12),
    V("agg.avg.no_rows_is_null", "AVG(IF [N] > 1000 THEN [N] END)", None),
    V("agg.min.number", "MIN([N])", min(N), (), "integer"),
    V("agg.max.number", "MAX([N])", max(N), (), "integer"),
    V("agg.min.string", "MIN([Cat])", "x"),
    V("agg.max.string", "MAX([Cat])", "y"),
    V("agg.min.date", "MIN([D])", D(1999, 12, 31), (), "date"),
    V("agg.max.date", "MAX([D])", D(2024, 12, 30), (), "date"),
    V("agg.max.datetime", "MAX([TS])", T(2024, 12, 30, 6, 30, 0), (), "datetime"),
    V("agg.max.by_group", "MAX([N])", by_grp(max), G),
    V("agg.min.ignores_null", "MIN([X])", min(XS)),

    # --- ATTR: the value if all rows agree, otherwise '*'
    V("agg.attr.single_value", "ATTR([Grp])", {"A": "A", "B": "B", "C": "C"}, G, "string"),
    V("agg.attr.mixed_is_star", "ATTR([Grp])", "*"),
    V("agg.attr.mixed_by_dim", "ATTR([Grp])", {"x": "*", "y": "*", None: "C"}, ("Cat",)),
    V("agg.attr.number_mixed_is_null", "ATTR([N])", {"A": None, "B": None, "C": None}, G, confirm=True,
      note="Tableau shows '*' (its CSV export prints '*'); ChartLane returns NULL for numbers and dates and the view layer renders '*'"),
    V("agg.attr.number_single", "ATTR([N])", {"x": None, "y": None, None: 100}, ("Cat",), confirm=True),
    V("agg.attr.ignores_null", "ATTR([Cat])", {"A": "*", "B": "*", "C": "*"}, G, confirm=True),

    # --- statistics
    V("agg.median.even_count", "MEDIAN([N])", st.median(N), (), confirm=True),
    V("agg.median.odd_count", "MEDIAN([X])", st.median(XS)),
    V("agg.median.by_group", "MEDIAN([N])", by_grp(st.median), G, confirm=True),
    V("agg.percentile.min", "PERCENTILE([N], 0)", min(N)),
    V("agg.percentile.max", "PERCENTILE([N], 1)", max(N)),
    V("agg.percentile.median", "PERCENTILE([N], 0.5)", pct(N, 0.5), confirm=True),
    V("agg.percentile.quartile", "PERCENTILE([N], 0.25)", pct(N, 0.25), confirm=True),
    V("agg.percentile.p90", "PERCENTILE([N], 0.9)", pct(N, 0.9), confirm=True),
    V("agg.stdev.sample", "STDEV([N])", st.stdev(N), tol=1e-9),
    V("agg.stdevp.population", "STDEVP([N])", st.pstdev(N)),
    V("agg.stdev.ignores_null", "STDEV([X])", st.stdev(XS)),
    V("agg.var.sample", "VAR([N])", st.variance(N)),
    V("agg.varp.population", "VARP([N])", st.pvariance(N)),
    V("agg.stdev.single_value_is_null", "STDEV(IF [N] = 100 THEN [N] END)", None),
    V("agg.stdevp.single_value_is_zero", "STDEVP(IF [N] = 100 THEN [N] END)", 0.0),
    V("agg.var.by_group", "VAR([N])", by_grp(st.variance), G),
    V("agg.corr.pairs", "CORR([N], [X])", corr(PAIRS), tol=1e-9),
    V("agg.covar.sample", "COVAR([N], [X])", cov(PAIRS, True), tol=1e-9, confirm=True),
    V("agg.covarp.population", "COVARP([N], [X])", cov(PAIRS, False), tol=1e-9),

    # --- aggregate arithmetic and nesting rules
    V("agg.arith.ratio", "SUM([N]) / COUNT([N])", sum(N) / 12),
    V("agg.arith.ratio_by_group", "SUM([N]) / SUM([X])", {g: sum(r[2] for r in ROWS if r[0] == g) / sum(r[3] for r in ROWS if r[0] == g and r[3] is not None) for g in "ABC"}, G),
    V("agg.arith.range", "MAX([N]) - MIN([N])", max(N) - min(N)),
    V("agg.arith.plus_literal", "SUM([N]) + 1", sum(N) + 1),
    V("agg.arith.div_zero_is_null", "SUM([N]) / 0", None),
    V("agg.arith.if_on_aggregate", "IF SUM([N]) > 100 THEN 'big' ELSE 'small' END", {"A": "small", "B": "small", "C": "big"}, G),
    V("agg.arith.round_aggregate", "ROUND(AVG([N]), 1)", {g: round(v + 1e-12, 1) for g, v in by_grp(st.mean).items()}, G),
    V("agg.arith.zn_aggregate", "ZN(SUM(IF [N] > 1000 THEN [N] END))", 0),
    E("agg.err.mix_aggregate_row", "SUM([N]) + [N]", "aggregate"),
    E("agg.err.nested", "SUM(SUM([N]))"),
    E("agg.err.no_args", "SUM()"),
    E("agg.err.sum_string", "SUM([Cat])"),
]
