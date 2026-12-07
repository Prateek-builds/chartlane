# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.pills import build_pill


def _expression(engine, info):
    assert info.sql is not None
    return info.sql.sql(dialect=engine.dialect)


def _one(engine, info, order_id):
    expression = _expression(engine, info)
    _, rows = engine.execute(
        "SELECT {} AS value FROM {} WHERE \"Order ID\" = {}".format(
            expression, engine.relation, order_id
        )
    )
    assert len(rows) == 1
    return rows[0][0]


def _grouped(engine, info):
    expression = _expression(engine, info)
    _, rows = engine.execute(
        'SELECT "Region", {} AS value FROM {} '
        'GROUP BY "Region" ORDER BY 1'.format(expression, engine.relation)
    )
    return {row[0]: row[1] for row in rows}


def _counts(engine, info):
    expression = _expression(engine, info)
    _, rows = engine.execute(
        "SELECT {} AS value, COUNT(*) AS n FROM {} "
        "GROUP BY {} ORDER BY 1".format(
            expression, engine.relation, expression
        )
    )
    return {row[0]: row[1] for row in rows}


def test_string_dimension(engine, sales_ctx):
    pill = {"field": "Region", "agg": "NONE", "discrete": True}
    info = build_pill(pill, "rows", sales_ctx)
    assert info.pill is pill
    assert info.shelf == "rows"
    assert info.name == "Region"
    assert info.field == "Region"
    assert info.type == "string"
    assert info.role == "dimension"
    assert info.kind == "dim"
    assert info.agg == "NONE"
    assert info.discrete is True
    assert info.formula is None
    assert info.date_part is None
    assert _one(engine, info, 1) == "East"


def test_dimension_alias(engine, sales_ctx):
    info = build_pill(
        {"field": "Region", "agg": "NONE", "alias": "Area"},
        "rows",
        sales_ctx,
    )
    assert info.name == "Area"
    assert _one(engine, info, 4) == "West"


def test_date_dimension_defaults(engine, sales_ctx):
    info = build_pill({"field": "Order Date"}, "columns", sales_ctx)
    assert info.name == "Order Date"
    assert info.type == "date"
    assert info.role == "dimension"
    assert info.kind == "dim"
    assert str(_one(engine, info, 1)) == "2023-01-05"


def test_sum_real_is_default_for_numeric_field(engine, sales_ctx):
    info = build_pill({"field": "Sales"}, "rows", sales_ctx)
    assert info.name == "SUM(Sales)"
    assert info.agg == "SUM"
    assert info.type == "real"
    assert info.role == "measure"
    assert info.kind == "measure"
    values = _grouped(engine, info)
    assert values["North"] == 310.0
    assert values["South"] == 700.0


def test_sum_integer(engine, sales_ctx):
    info = build_pill({"field": "Quantity", "agg": "SUM"}, "rows", sales_ctx)
    assert info.name == "SUM(Quantity)"
    assert info.type == "integer"
    assert _grouped(engine, info)["East"] == 6


def test_avg(engine, sales_ctx):
    info = build_pill({"field": "Sales", "agg": "AVG"}, "rows", sales_ctx)
    assert info.name == "AVG(Sales)"
    assert info.type == "real"
    assert _grouped(engine, info)["North"] == 155.0


def test_min(engine, sales_ctx):
    info = build_pill({"field": "Profit", "agg": "MIN"}, "rows", sales_ctx)
    assert info.name == "MIN(Profit)"
    assert info.type == "real"
    assert _grouped(engine, info)["East"] == -20.0


def test_max(engine, sales_ctx):
    info = build_pill({"field": "Profit", "agg": "MAX"}, "rows", sales_ctx)
    assert info.name == "MAX(Profit)"
    assert _grouped(engine, info)["West"] == 120.0


def test_count(engine, sales_ctx):
    info = build_pill({"field": "Sales", "agg": "COUNT"}, "rows", sales_ctx)
    assert info.name == "COUNT(Sales)"
    assert info.type == "integer"
    values = _grouped(engine, info)
    assert values["East"] == 3
    assert values["North"] == 2


def test_count_distinct(engine, sales_ctx):
    info = build_pill({"field": "Customer", "agg": "COUNTD"}, "rows", sales_ctx)
    assert info.name == "COUNTD(Customer)"
    assert info.type == "integer"
    assert "DISTINCT" in _expression(engine, info).upper()
    values = _grouped(engine, info)
    assert values["East"] == 2
    assert values["West"] == 2


def test_median(engine, sales_ctx):
    info = build_pill({"field": "Sales", "agg": "MEDIAN"}, "rows", sales_ctx)
    assert info.name == "MEDIAN(Sales)"
    assert info.type == "real"
    values = _grouped(engine, info)
    assert values["East"] == 200.0
    assert values["North"] == 155.0


def test_attr(engine, sales_ctx):
    info = build_pill({"field": "Region", "agg": "ATTR"}, "label", sales_ctx)
    assert info.name == "ATTR(Region)"
    assert info.type == "string"
    assert info.role == "measure"
    values = _grouped(engine, info)
    assert values["East"] == "East"
    assert values["South"] == "South"


def test_min_date_preserves_date_type(engine, sales_ctx):
    info = build_pill({"field": "Order Date", "agg": "MIN"}, "rows", sales_ctx)
    assert info.type == "date"
    assert str(_grouped(engine, info)["East"]) == "2023-01-05"


def test_measure_alias(engine, sales_ctx):
    info = build_pill(
        {"field": "Sales", "agg": "SUM", "alias": "Revenue"},
        "rows",
        sales_ctx,
    )
    assert info.name == "Revenue"
    assert _grouped(engine, info)["West"] == 600.0


def test_year_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "year", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "YEAR(Order Date)"
    assert info.type == "integer"
    assert info.role == "dimension"
    assert info.date_part == "year"
    assert _counts(engine, info) == {2023: 6, 2024: 6}


def test_quarter_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "quarter", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "QUARTER(Order Date)"
    assert _counts(engine, info) == {1: 8, 2: 4}


def test_month_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "month", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "MONTH(Order Date)"
    assert info.date_part == "month"
    assert _counts(engine, info)[2] == 3


def test_day_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "day", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "DAY(Order Date)"
    assert _one(engine, info, 2) == 11


def test_week_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "week", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.type == "integer"
    assert _one(engine, info, 1) == 1


def test_weekday_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "weekday", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "WEEKDAY(Order Date)"
    assert _one(engine, info, 1) == 5   # 2023-01-05 is a Thursday: Tableau numbers Sunday = 1


def test_dayofyear_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "dayofyear", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "DAYOFYEAR(Order Date)"
    assert _one(engine, info, 2) == 42


def test_hour_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "hour", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.type == "integer"
    assert _one(engine, info, 1) == 0


def test_minute_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "minute", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "MINUTE(Order Date)"
    assert _one(engine, info, 1) == 0


def test_second_date_part(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "second", "mode": "part"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "SECOND(Order Date)"
    assert _one(engine, info, 1) == 0


def test_month_date_trunc(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "month", "mode": "trunc"}},
        "columns",
        sales_ctx,
    )
    assert info.name == "MONTH(Order Date)"
    assert info.type == "date"
    assert info.role == "dimension"
    assert info.date_part == "month"
    counts = {str(key)[:10]: value for key, value in _counts(engine, info).items()}
    assert counts["2023-02-01"] == 2
    assert counts["2024-01-01"] == 2
    assert counts["2024-06-01"] == 2


def test_year_date_trunc(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "year", "mode": "trunc"}},
        "columns",
        sales_ctx,
    )
    assert info.type == "date"
    counts = {str(key)[:10]: value for key, value in _counts(engine, info).items()}
    assert counts == {"2023-01-01": 6, "2024-01-01": 6}


def test_hour_date_trunc_returns_datetime(engine, sales_ctx):
    info = build_pill(
        {"field": "Order Date", "date": {"part": "hour", "mode": "trunc"}},
        "columns",
        sales_ctx,
    )
    assert info.type == "datetime"
    assert str(_one(engine, info, 1)).startswith("2023-01-05 00:00")


def test_scalar_calc_string_dimension(engine, sales_ctx):
    sales_ctx.calcs["Region Label"] = "[Region] + '!'"
    info = build_pill({"field": "Region Label", "agg": "NONE"}, "rows", sales_ctx)
    assert info.name == "Region Label"
    assert info.type == "string"
    assert info.kind == "dim"
    assert info.formula is None
    assert _one(engine, info, 1) == "East!"


def test_scalar_calc_boolean_dimension(engine, sales_ctx):
    sales_ctx.calcs["Is Big"] = "[Sales] > 200"
    info = build_pill({"field": "Is Big"}, "rows", sales_ctx)
    assert info.type == "boolean"
    assert info.role == "dimension"
    assert _one(engine, info, 3) is True
    assert _one(engine, info, 4) is False


def test_scalar_numeric_calc_defaults_to_sum(engine, sales_ctx):
    sales_ctx.calcs["Unit Sales"] = "[Sales] / [Quantity]"
    info = build_pill({"field": "Unit Sales"}, "rows", sales_ctx)
    assert info.name == "SUM(Unit Sales)"
    assert info.agg == "SUM"
    assert info.type == "real"
    assert info.kind == "measure"
    assert abs(_grouped(engine, info)["East"] - 300.0) < 1e-9


def test_aggregate_calc_keeps_none_agg(engine, sales_ctx):
    sales_ctx.calcs["Profit Ratio"] = "SUM([Profit]) / SUM([Sales])"
    info = build_pill(
        {"field": "Profit Ratio", "agg": "NONE"}, "rows", sales_ctx
    )
    assert info.name == "Profit Ratio"
    assert info.agg == "NONE"
    assert info.type == "real"
    assert info.role == "measure"
    assert info.kind == "measure"
    assert info.formula is None
    assert abs(_grouped(engine, info)["East"] - (80.0 / 600.0)) < 1e-9


def test_aggregate_count_calc(engine, sales_ctx):
    sales_ctx.calcs["Non Null Sales"] = "COUNT([Sales])"
    info = build_pill({"field": "Non Null Sales"}, "rows", sales_ctx)
    assert info.name == "Non Null Sales"
    assert info.type == "integer"
    assert info.agg == "NONE"
    assert _grouped(engine, info)["North"] == 2


def test_measure_names(sales_ctx):
    info = build_pill({"field": ":Measure Names"}, "rows", sales_ctx)
    assert info.name == "Measure Names"
    assert info.field == ":Measure Names"
    assert info.type == "string"
    assert info.role == "dimension"
    assert info.discrete is True
    assert info.agg == "NONE"
    assert info.kind == "measure_names"
    assert info.sql is None
    assert info.formula is None


def test_measure_values(sales_ctx):
    info = build_pill({"field": ":Measure Values"}, "columns", sales_ctx)
    assert info.name == "Measure Values"
    assert info.field == ":Measure Values"
    assert info.type == "real"
    assert info.role == "measure"
    assert info.discrete is False
    assert info.kind == "measure_values"
    assert info.sql is None


def test_tablecalc_formula_in_calc(sales_ctx):
    formula = "SUM([Sales]) / TOTAL(SUM([Sales]))"
    sales_ctx.calcs["Share of Sales"] = formula
    info = build_pill(
        {"field": "Share of Sales", "agg": "NONE"}, "rows", sales_ctx
    )
    assert info.name == "Share of Sales"
    assert info.kind == "tablecalc"
    assert info.role == "measure"
    assert info.type == "real"
    assert info.agg == "NONE"
    assert info.sql is None
    assert info.formula == formula
    assert info.date_part is None


def test_tablecalc_formula_alias_and_running_total(sales_ctx):
    formula = "RUNNING_SUM(SUM([Sales]))"
    sales_ctx.calcs["Running Sales"] = formula
    info = build_pill(
        {"field": "Running Sales", "alias": "Running revenue"},
        "rows",
        sales_ctx,
    )
    assert info.name == "Running revenue"
    assert info.kind == "tablecalc"
    assert info.type == "real"
    assert info.sql is None
    assert info.formula == formula


def test_unknown_field_is_reported(sales_ctx):
    try:
        build_pill({"field": "Does Not Exist"}, "rows", sales_ctx)
    except FormulaError as exc:
        assert "Unknown field" in str(exc)
    else:
        raise AssertionError("An unknown field must raise FormulaError")
