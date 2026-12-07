# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.sheet_build import build_sql
from chartlane.compiler.tc_plan import run_table_calcs


def _workbook(calcs=None):
    return {
        "chartlane": "0.1",
        "name": "Compiler tests",
        "datasources": [{"id": "ds_test", "name": "Sales"}],
        "calcs": calcs or [],
        "parameters": [],
    }


def _sheet(columns=None, rows=None, label=None, measure_values=None, totals=None):
    return {
        "datasource": "ds_test",
        "columns": columns or [],
        "rows": rows or [],
        "marks": {
            "type": "automatic",
            "color": None,
            "size": None,
            "shape": None,
            "angle": None,
            "label": label or [],
            "detail": [],
            "tooltip": [],
        },
        "measureValues": measure_values or [],
        "filters": [],
        "sort": [],
        "totals": totals
        or {"grandRow": False, "grandColumn": False, "subtotals": False},
        "dualAxis": False,
        "format": {},
        "title": "Test sheet",
    }


def _close(actual, expected):
    assert actual is not None
    assert abs(float(actual) - float(expected)) < 1e-9


def test_running_total_selects_hidden_aggregate_and_executes(engine):
    sheet = _sheet(
        rows=[{"field": "Region", "agg": "NONE", "discrete": True}],
        label=[
            {
                "field": "Sales",
                "agg": "SUM",
                "tableCalc": {
                    "type": "running_total",
                    "agg": "SUM",
                    "computeUsing": "table_down",
                },
            }
        ],
    )

    compiled = build_sql(_workbook(), sheet, engine)

    assert compiled.keys == ["c0", "c1"]
    assert compiled.tc_keys == ["c1"]
    assert compiled.dim_keys == ["c0"]
    assert compiled.measure_keys == []
    assert len(compiled.tc_plans) == 1

    plan = compiled.tc_plans[0]
    assert plan.out_key == "c1"
    assert len(plan.hidden) == 1
    hidden_alias = plan.hidden[0][0]
    assert compiled.select_keys == ["c0", hidden_alias]
    assert hidden_alias in compiled.sql

    columns, rows = engine.execute(compiled.sql)
    assert columns == compiled.select_keys
    assert len(rows) == 4

    calculated = run_table_calcs(compiled.tc_plans, columns, rows)
    actual = {row[0]: calculated[index][0] for index, row in enumerate(rows)}

    expected = {}
    running = 0.0
    for region, value in sorted((row[0], row[1]) for row in rows):
        running += value
        expected[region] = running

    assert set(actual) == {"East", "North", "South", "West"}
    for region, value in expected.items():
        _close(actual[region], value)
    _close(actual["East"], 600.0)
    _close(actual["North"], 910.0)
    _close(actual["South"], 1610.0)
    _close(actual["West"], 2210.0)


def test_percent_of_total_reuses_one_hidden_aggregate(engine):
    sheet = _sheet(
        rows=[{"field": "Category", "agg": "NONE", "discrete": True}],
        label=[
            {
                "field": "Sales",
                "agg": "SUM",
                "tableCalc": {
                    "type": "percent_of_total",
                    "computeUsing": "table_down",
                },
            }
        ],
    )

    compiled = build_sql(_workbook(), sheet, engine)
    plan = compiled.tc_plans[0]

    # SUM([Sales]) occurs on both sides of TOTAL(...), but is selected once.
    assert len(plan.hidden) == 1
    assert compiled.select_keys == ["c0", plan.hidden[0][0]]

    columns, rows = engine.execute(compiled.sql)
    assert columns == compiled.select_keys
    calculated = run_table_calcs(compiled.tc_plans, columns, rows)
    actual = {row[0]: calculated[index][0] for index, row in enumerate(rows)}

    _close(actual["Furniture"], 570.0 / 2210.0)
    _close(actual["Technology"], 1450.0 / 2210.0)
    _close(actual["Office"], 190.0 / 2210.0)
    _close(sum(actual.values()), 1.0)


def test_calc_field_with_rank_becomes_table_calc_plan(engine):
    workbook = _workbook(
        calcs=[
            {
                "datasource": "ds_test",
                "name": "Sales Rank",
                "formula": "RANK(SUM([Sales]), 'desc')",
            }
        ]
    )
    sheet = _sheet(
        columns=[{"field": "Region", "agg": "NONE", "discrete": True}],
        label=[{"field": "Sales Rank", "agg": "NONE"}],
    )

    compiled = build_sql(workbook, sheet, engine)

    assert compiled.tc_keys == ["c1"]
    assert len(compiled.tc_plans) == 1
    assert len(compiled.tc_plans[0].hidden) == 1

    columns, rows = engine.execute(compiled.sql)
    assert columns == compiled.select_keys
    calculated = run_table_calcs(compiled.tc_plans, columns, rows)
    ranks = {row[0]: calculated[index][0] for index, row in enumerate(rows)}

    assert ranks["South"] == 1
    assert ranks["East"] == 2
    assert ranks["West"] == 2
    assert ranks["North"] == 4


def test_grand_and_subtotal_queries_execute(engine):
    sheet = _sheet(
        rows=[
            {"field": "Region", "agg": "NONE", "discrete": True},
            {"field": "Category", "agg": "NONE", "discrete": True},
        ],
        label=[{"field": "Sales", "agg": "SUM"}],
        totals={"grandRow": True, "grandColumn": False, "subtotals": True},
    )

    compiled = build_sql(_workbook(), sheet, engine)

    assert compiled.dim_keys == ["c0", "c1"]
    assert compiled.measure_keys == ["c2"]
    assert compiled.measure_names == ["SUM(Sales)"]
    assert compiled.grand_sql is not None
    assert len(compiled.sub_sqls) == 1

    _, grand_rows = engine.execute(compiled.grand_sql)
    assert len(grand_rows) == 1
    _close(grand_rows[0][-1], 2210.0)

    _, sub_rows = engine.execute(compiled.sub_sqls[0])
    assert len(sub_rows) == 4
    subtotals = {row[0]: row[-1] for row in sub_rows}
    _close(subtotals["East"], 600.0)
    _close(subtotals["West"], 600.0)
    _close(subtotals["South"], 700.0)
    _close(subtotals["North"], 310.0)


def test_measure_names_and_values_use_display_names(engine):
    sheet = _sheet(
        columns=[
            {"field": ":Measure Names", "agg": "NONE", "discrete": True}
        ],
        rows=[{"field": "Region", "agg": "NONE", "discrete": True}],
        label=[{"field": ":Measure Values", "agg": "NONE"}],
        measure_values=[
            {"field": "Sales", "agg": "SUM", "alias": "Revenue"},
            {"field": "Profit", "agg": "SUM", "alias": "Earnings"},
        ],
    )

    compiled = build_sql(_workbook(), sheet, engine)

    assert compiled.keys == ["c0", "c1", "c2"]
    assert compiled.select_keys == compiled.keys
    assert compiled.measure_keys == ["c1", "c2"]
    assert compiled.measure_names == ["Revenue", "Earnings"]
    assert compiled.mv is not None
    assert compiled.mv["names_shelf"] == "columns"
    assert compiled.mv["names"] == ["Revenue", "Earnings"]
    assert compiled.mv["value_keys"] == ["c1", "c2"]
    assert [column["name"] for column in compiled.columns] == [
        "Region",
        "Revenue",
        "Earnings",
    ]

    columns, rows = engine.execute(compiled.sql)
    assert columns == compiled.select_keys
    assert len(rows) == 4
    values = {row[0]: row for row in rows}
    _close(values["East"][1], 600.0)
    _close(values["East"][2], 80.0)
    _close(values["North"][1], 310.0)
    _close(values["North"][2], 56.0)
