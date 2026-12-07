# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test: the pill aggregation menu in Tableau also offers Std. Dev, Std. Dev (Pop.), Variance and
Variance (Pop.). Sample versions are NULL for a single value, population versions are 0. NULLs are ignored. Uses the `engine` fixture of tests/conftest.py."""
import statistics as st

import pytest

from tests.compiler.test_sheet import compile_sheet, field_index, measure, pill, sheet, workbook

SALES_BY_REGION = {"East": [100, 200, 300], "West": [150, 400, 50], "South": [80, 500, 120], "North": [60, 250]}
SALES_BY_CUSTOMER_SINGLE = {"Bob": [200.0]}


def _run(engine, dim, agg):
    spec = sheet(columns=[pill(dim)], rows=[measure("Sales", agg)])
    result = compile_sheet(workbook(), spec, engine=engine)
    d = field_index(result, dim)
    m = [i for i, c in enumerate(result["columns"]) if c.get("agg") == agg]
    assert len(m) == 1, result["columns"]
    return {row[d]: row[m[0]] for row in result["rows"]}, result["columns"][m[0]]


@pytest.mark.parametrize("agg,fn", [
    ("STDEV", st.stdev), ("STDEVP", st.pstdev), ("VAR", st.variance), ("VARP", st.pvariance),
])
def test_dispersion_aggs_per_region(engine, agg, fn):
    actual, col = _run(engine, "Region", agg)
    assert set(actual) == set(SALES_BY_REGION)
    for region, values in SALES_BY_REGION.items():
        assert actual[region] == pytest.approx(fn(values), rel=1e-9), (agg, region)
    assert col["role"] == "measure" and col["type"] == "real"
    assert col["name"] == "{}(Sales)".format(agg)


@pytest.mark.parametrize("agg,expected", [("STDEV", None), ("VAR", None), ("STDEVP", 0.0), ("VARP", 0.0)])
def test_single_value_group(engine, agg, expected):
    actual, _ = _run(engine, "Customer", agg)
    assert actual["Bob"] == expected or (expected is not None and actual["Bob"] == pytest.approx(expected))
    if expected is None:
        assert actual["Bob"] is None


def test_all_null_group_is_null(engine):
    # Hal's only order has NULL sales
    for agg in ("STDEV", "STDEVP", "VAR", "VARP"):
        actual, _ = _run(engine, "Customer", agg)
        assert actual["Hal"] is None, agg
