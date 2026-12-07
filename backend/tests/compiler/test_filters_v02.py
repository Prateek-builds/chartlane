# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Filter extras of Sheet Spec v0.2: relative date next-N and to-date, include/exclude null, special values."""
from chartlane.compiler.sheet import compile_sheet

from .test_sheet import field_index, measure, pill, sheet, workbook


def _ids(engine, flt):
    spec = sheet(columns=[pill("Order ID")], rows=[measure("Quantity")], filters=[flt])
    result = compile_sheet(workbook(), spec, engine=engine)
    return sorted(row[field_index(result, "Order ID")] for row in result["rows"])


def _flt(field, kind, **extra):
    base = {"field": pill(field), "kind": kind, "context": False, "show": False}
    base.update(extra)
    return base


def test_relative_next_n_months(engine):
    flt = _flt("Order Date", "relative_date", relative={"unit": "month", "next": 1, "anchor": "2024-05-10"})
    assert _ids(engine, flt) == [11, 12]                  # June 2024 only: the month after the anchor's month


def test_relative_next_n_includes_current_period_when_asked(engine):
    flt = _flt("Order Date", "relative_date", relative={"unit": "month", "next": 1, "anchor": "2024-05-10", "includeCurrent": True})
    assert _ids(engine, flt) == [10, 11, 12]              # May 30 and the June orders


def test_relative_to_date(engine):
    flt = _flt("Order Date", "relative_date", relative={"unit": "year", "toDate": True, "anchor": "2024-02-01"})
    assert _ids(engine, flt) == [7, 8]                    # 1 Jan 2024 .. 1 Feb 2024 inclusive


def test_relative_last_still_works(engine):
    flt = _flt("Order Date", "relative_date", relative={"unit": "month", "last": 1, "anchor": "2024-02-10"})
    assert _ids(engine, flt) == [7, 8]                    # January 2024


def test_range_include_null(engine):
    base = {"min": 100, "max": 300}
    assert 12 not in _ids(engine, _flt("Sales", "range", **base))
    assert 12 in _ids(engine, _flt("Sales", "range", includeNull=True, **base))


def test_range_special_values(engine):
    assert _ids(engine, _flt("Sales", "range", special="null")) == [12]
    assert 12 not in _ids(engine, _flt("Sales", "range", special="non_null"))
    assert len(_ids(engine, _flt("Sales", "range", special="non_null"))) == 11


def test_relative_date_filter_on_a_date_part_pill(engine):
    field = pill("Order Date")
    field["date"] = {"part": "month", "mode": "part"}
    flt = {"field": field, "kind": "relative_date", "context": False, "show": False,
           "relative": {"unit": "month", "last": 1, "anchor": "2024-02-10"}}
    assert _ids(engine, flt) == [7, 8]


def _running_sheet(flt):
    tc = {"type": "running_total", "agg": "SUM", "computeUsing": "table_down"}
    running = measure("Sales", table_calc=tc)
    return sheet(rows=[pill("Region"), running], filters=[flt]), running


def test_filter_on_a_table_calc_runs_after_the_calculation(engine):
    tc = {"type": "running_total", "agg": "SUM", "computeUsing": "table_down"}
    flt = _flt("Sales", "range", min=1000)
    flt["field"] = measure("Sales", table_calc=tc)
    spec, _ = _running_sheet(flt)
    result = compile_sheet(workbook(), spec, engine=engine)
    got = {row[field_index(result, "Region")]: row[1] for row in result["rows"]}
    # running totals (regions sorted): East 600, North 910, South 1610, West 2210; the calc saw every row, then rows < 1000 are hidden
    assert got == {"South": 1610.0, "West": 2210.0}


def test_ytd_total_restarts_every_year(engine):
    year = pill("Order Date")
    year["date"] = {"part": "year", "mode": "part"}
    month = pill("Order Date")
    month["date"] = {"part": "month", "mode": "part"}
    tc = {"type": "ytd_total", "agg": "SUM", "computeUsing": "table_down"}
    spec = sheet(rows=[year, month, measure("Sales", table_calc=tc)])
    result = compile_sheet(workbook(), spec, engine=engine)
    values = [row[-1] for row in result["rows"]]
    assert values == [100.0, 600.0, 1150.0, 1200.0, 580.0, 700.0, 760.0, 1010.0]


def test_show_missing_dates_fills_gaps_with_zero_or_null(engine):
    month = pill("Order Date")
    month["date"] = {"part": "month", "mode": "trunc"}
    spec = dict(sheet(rows=[month, measure("Sales")]), showEmpty={"missingValues": "zero"})
    result = compile_sheet(workbook(), spec, engine=engine)
    assert len(result["rows"]) == 18                      # 2023-01 .. 2024-06
    added = [row for row in result["rows"] if str(row[0]).startswith("2023-05")]
    assert added and added[0][1] == 0
    gaps = compile_sheet(workbook(), dict(sheet(rows=[month, measure("Sales")]), showEmpty={"missingValues": "gaps"}), engine=engine)
    assert [row for row in gaps["rows"] if str(row[0]).startswith("2023-05")][0][1] is None


def _dates(engine, spec_date):
    field = pill("Order Date")
    field["date"] = spec_date
    result = compile_sheet(workbook(), sheet(rows=[field, measure("Quantity")]), engine=engine)
    return sorted(str(row[0]) for row in result["rows"])


def test_date_pill_parts_follow_tableau(engine):
    assert _dates(engine, {"part": "iso-year", "mode": "part"}) == ["2023", "2024"]
    weeks = _dates(engine, {"part": "week", "mode": "part"})
    assert "1" in weeks and all(1 <= int(w) <= 53 for w in weeks)
    assert _dates(engine, {"part": "monthyear", "mode": "trunc"})[0].startswith("2023-01-01")
    assert set(_dates(engine, {"part": "dayofyear", "mode": "part"})) >= {"5", "42"}


def test_week_trunc_pill_starts_on_sunday(engine):
    import datetime as dt

    for value in _dates(engine, {"part": "week", "mode": "trunc"}):
        assert dt.date.fromisoformat(value[:10]).weekday() == 6        # Sunday, not DuckDB's Monday


def test_table_calcs_see_the_densified_rows(engine):
    month = pill("Order Date")
    month["date"] = {"part": "month", "mode": "trunc"}
    tc = {"type": "running_total", "agg": "SUM", "computeUsing": "table_down"}
    spec = dict(sheet(rows=[month, measure("Sales", table_calc=tc)]), showEmpty={"missingValues": "zero"})
    result = compile_sheet(workbook(), spec, engine=engine)
    values = [row[1] for row in result["rows"]]
    assert len(values) == 18                              # gaps filled, and the running total carries over them
    assert values == sorted(values) and values[-1] == 2210.0
    assert values[4] == values[3] == 1200.0               # 2023-05 .. is a gap after April 2023: the total does not move


def test_field_metadata_default_aggregation_and_type_override(engine):
    ds_fields = {"Sales": {"defaultAgg": "AVG"}, "Quantity": {"type": "string"}}
    wb = workbook()
    wb["datasources"][0]["fields"] = ds_fields
    result = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[dict(measure("Sales"), agg="NONE")]), engine=engine)
    col = [c for c in result["columns"] if c["field"] == "Sales"][0]
    assert col["agg"] == "AVG"
    typed = compile_sheet(wb, sheet(columns=[pill("Quantity", discrete=True)], rows=[measure("Sales")]), engine=engine)
    assert any(c["field"] == "Quantity" and c["type"] == "string" for c in typed["columns"])
    assert sorted(row[0] for row in typed["rows"]) == ["1", "2", "3", "4", "5"]


def test_role_override_makes_a_number_a_dimension(engine):
    wb = workbook()
    wb["datasources"][0]["fields"] = {"Quantity": {"role": "dimension"}}
    spec = sheet(columns=[dict(pill("Quantity"), discrete=None)], rows=[measure("Sales")])
    spec["columns"][0].pop("discrete")
    result = compile_sheet(wb, spec, engine=engine)
    col = [c for c in result["columns"] if c["field"] == "Quantity"][0]
    assert col["role"] == "dimension"


def test_bins_are_densified(engine):
    wb = workbook()
    wb["datasources"][0]["bins"] = [{"name": "Sales (bin)", "field": "Sales", "size": 50, "sizeParam": None}]
    base = sheet(columns=[pill("Sales (bin)")], rows=[measure("Quantity")])
    plain = compile_sheet(wb, base, engine=engine)
    dense = compile_sheet(wb, dict(base, showEmpty={"missingValues": "zero"}), engine=engine)
    have = sorted(row[0] for row in plain["rows"] if row[0] is not None)
    filled = sorted(row[0] for row in dense["rows"] if row[0] is not None)
    assert 350 not in have and 450 not in have
    assert filled == list(range(50, 501, 50))                    # every bin start between the smallest and largest bin
    assert dict((row[0], row[1]) for row in dense["rows"])[350] == 0
