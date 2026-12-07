# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.tc_plan import plan_table_calc, run_table_calcs


def _assert_close(actual, expected):
    assert len(actual) == len(expected)
    for value, wanted in zip(actual, expected):
        if wanted is None:
            assert value is None
        else:
            assert value is not None
            assert abs(value - wanted) < 1e-9


def _run_single(sales_ctx, formula, values):
    plan = plan_table_calc(
        formula,
        sales_ctx,
        "tc0",
        "table_across",
        [],
        ["c1"],
        [],
        {"Category": "c1"},
    )
    assert len(plan.hidden) <= 1

    columns = ["c1"]
    if plan.hidden:
        columns.append(plan.hidden[0][0])

    rows = []
    for index, value in enumerate(values):
        row = [chr(ord("A") + index)]
        if plan.hidden:
            row.append(value)
        rows.append(row)

    result = run_table_calcs([plan], columns, rows)
    return plan, [row[0] for row in result]


def test_running_sum(sales_ctx):
    plan, values = _run_single(
        sales_ctx,
        "RUNNING_SUM(SUM([Sales]))",
        [100.0, 200.0, 300.0],
    )

    assert values == [100.0, 300.0, 600.0]
    assert plan.type == "real"
    assert len(plan.hidden) == 1
    assert plan.hidden[0][0] == "__tc0_0"


def test_difference(sales_ctx):
    _, values = _run_single(
        sales_ctx,
        "SUM([Sales]) - LOOKUP(SUM([Sales]), -1)",
        [100.0, 200.0, 400.0],
    )

    assert values == [None, 100.0, 200.0]


def test_percent_of_total(sales_ctx):
    _, values = _run_single(
        sales_ctx,
        "SUM([Sales]) / TOTAL(SUM([Sales]))",
        [100.0, 200.0, 300.0],
    )

    _assert_close(values, [1.0 / 6.0, 1.0 / 3.0, 1.0 / 2.0])


def test_rank(sales_ctx):
    _, values = _run_single(
        sales_ctx,
        "RANK(SUM([Sales]))",
        [100.0, 300.0, 200.0],
    )

    assert values == [3, 1, 2]


def test_moving_average(sales_ctx):
    _, values = _run_single(
        sales_ctx,
        "WINDOW_AVG(SUM([Sales]), -1, 0)",
        [100.0, 200.0, 300.0, 400.0],
    )

    _assert_close(values, [100.0, 150.0, 250.0, 350.0])


def test_index(sales_ctx):
    plan, values = _run_single(
        sales_ctx, "INDEX()", [None, None, None]
    )

    assert plan.hidden == []
    assert plan.type == "integer"
    assert values == [1, 2, 3]


def test_total(sales_ctx):
    _, values = _run_single(
        sales_ctx,
        "TOTAL(SUM([Sales]))",
        [100.0, 200.0, 300.0],
    )

    assert values == [600.0, 600.0, 600.0]


def test_two_dimensions_across_vs_down(sales_ctx):
    dim_keys = {"Region": "c1", "Category": "c2"}
    across = plan_table_calc(
        "RUNNING_SUM(SUM([Sales]))",
        sales_ctx,
        "tc0",
        "table_across",
        [],
        ["c1"],
        ["c2"],
        dim_keys,
    )
    down = plan_table_calc(
        "RUNNING_SUM(SUM([Sales]))",
        sales_ctx,
        "tc1",
        "table_down",
        [],
        ["c1"],
        ["c2"],
        dim_keys,
    )

    base_rows = [
        ("East", "Furniture", 100.0),
        ("West", "Furniture", 200.0),
        ("East", "Technology", 300.0),
        ("West", "Technology", 400.0),
    ]
    columns = [
        "c1",
        "c2",
        across.hidden[0][0],
        down.hidden[0][0],
    ]
    rows = [
        [region, category, value, value]
        for region, category, value in base_rows
    ]

    assert run_table_calcs([across, down], columns, rows) == [
        [100.0, 100.0],
        [300.0, 200.0],
        [300.0, 400.0],
        [700.0, 600.0],
    ]


def test_compute_using_fields(sales_ctx):
    plan = plan_table_calc(
        "RUNNING_SUM(SUM([Sales]))",
        sales_ctx,
        "tc_fields",
        "fields",
        ["Category"],
        ["c1"],
        ["c2"],
        {"Region": "c1", "Category": "c2"},
    )
    base_rows = [
        ("East", "Furniture", 100.0),
        ("West", "Furniture", 200.0),
        ("East", "Technology", 300.0),
        ("West", "Technology", 400.0),
    ]
    columns = ["c1", "c2", plan.hidden[0][0]]
    rows = [
        [region, category, value]
        for region, category, value in base_rows
    ]

    result = run_table_calcs([plan], columns, rows)
    assert [row[0] for row in result] == [
        100.0,
        200.0,
        400.0,
        600.0,
    ]


def test_identical_aggregates_reuse_hidden_column(sales_ctx):
    plan, values = _run_single(
        sales_ctx,
        "RUNNING_SUM(SUM([Sales])) + TOTAL(SUM([Sales]))",
        [100.0, 200.0, 300.0],
    )

    assert len(plan.hidden) == 1
    hidden_name = plan.hidden[0][0]
    assert (
        plan.window_expr.sql(dialect="duckdb").count(hidden_name) >= 2
    )
    assert values == [700.0, 900.0, 1200.0]


def test_hidden_aggregate_sql_runs_over_base_rows(engine, sales_ctx):
    plan = plan_table_calc(
        "TOTAL(SUM([Sales]))",
        sales_ctx,
        "tc0",
        "table_across",
        [],
        ["c1"],
        [],
        {"Category": "c1"},
    )
    aggregate = plan.hidden[0][1]

    _, rows = engine.execute(
        "SELECT {} FROM {}".format(
            aggregate.sql(dialect="duckdb"), engine.relation
        )
    )
    assert rows[0][0] == 2210.0
