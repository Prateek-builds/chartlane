# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.compiler.sheet import compile_sheet


DS = "ds_test_sales"


def pill(field, agg="NONE", discrete=True, date=None, table_calc=None, alias=None):
    return {
        "field": field,
        "agg": agg,
        "discrete": discrete,
        "date": date,
        "tableCalc": table_calc,
        "alias": alias,
    }


def measure(field="Sales", agg="SUM", table_calc=None):
    return pill(field, agg=agg, discrete=False, table_calc=table_calc)


def workbook(calcs=None, parameters=None):
    return {
        "datasources": [{"id": DS, "name": "Test Sales"}],
        "calcs": list(calcs or []),
        "parameters": list(parameters or []),
    }


def calc(name, formula):
    return {"datasource": DS, "name": name, "formula": formula}


def sheet(
    columns=None,
    rows=None,
    label=None,
    color=None,
    measure_values=None,
    filters=None,
    sort=None,
    totals=None,
):
    total_spec = {"grandRow": False, "grandColumn": False, "subtotals": False}
    total_spec.update(totals or {})
    return {
        "datasource": DS,
        "columns": list(columns or []),
        "rows": list(rows or []),
        "marks": {
            "type": "text",
            "color": color,
            "size": None,
            "shape": None,
            "angle": None,
            "label": list(label or []),
            "detail": [],
            "tooltip": [],
        },
        "measureValues": list(measure_values or []),
        "filters": list(filters or []),
        "sort": list(sort or []),
        "totals": total_spec,
        "dualAxis": False,
        "format": {},
        "title": "Compiler test",
    }


def field_index(result, field, role=None):
    matches = [
        index
        for index, column in enumerate(result["columns"])
        if column.get("field") == field
        and (role is None or column.get("role") == role)
    ]
    assert len(matches) == 1, (field, role, result["columns"])
    return matches[0]


def test_dimension_and_measure_rows(engine):
    result = compile_sheet(
        workbook(),
        sheet(columns=[pill("Region")], rows=[measure("Sales")]),
        engine=engine,
    )
    region = field_index(result, "Region")
    sales = field_index(result, "Sales")
    actual = {row[region]: row[sales] for row in result["rows"]}
    expected = {"East": 600.0, "West": 600.0, "South": 700.0, "North": 310.0}
    assert set(actual) == set(expected)
    for name, value in expected.items():
        assert actual[name] == pytest.approx(value)
    assert result["measureNames"] == ["SUM(Sales)"]
    assert result["totals"] == {"grand": [], "sub": []}
    assert "SELECT" in result["sql"].upper()
    assert result["ms"] >= 0
    assert result["warnings"] == []


def test_sort_by_measure_descending(engine):
    spec = sheet(
        columns=[pill("Region")],
        rows=[measure("Sales"), measure("Profit")],
        sort=[
            {
                "field": "Region",
                "by": "field",
                "pill": measure("Profit"),
                "direction": "desc",
                "order": [],
            }
        ],
    )
    result = compile_sheet(workbook(), spec, engine=engine)
    region = field_index(result, "Region")
    assert [row[region] for row in result["rows"]] == [
        "South",
        "West",
        "East",
        "North",
    ]


def test_date_trunc_month_and_iso_values(engine):
    date_pill = pill(
        "Order Date",
        discrete=False,
        date={"part": "month", "mode": "trunc"},
    )
    result = compile_sheet(
        workbook(),
        sheet(columns=[date_pill], rows=[measure("Sales")]),
        engine=engine,
    )
    date_index = field_index(result, "Order Date")
    sales_index = field_index(result, "Sales")
    actual = {
        row[date_index][:10]: row[sales_index]
        for row in result["rows"]
    }
    assert len(actual) == 8
    expected = {
        "2023-01-01": 100.0,
        "2023-02-01": 500.0,
        "2023-03-01": 550.0,
        "2023-04-01": 50.0,
        "2024-01-01": 580.0,
        "2024-02-01": 120.0,
        "2024-05-01": 60.0,
        "2024-06-01": 250.0,
    }
    for month, value in expected.items():
        assert actual[month] == pytest.approx(value)


def test_date_part_year(engine):
    date_pill = pill(
        "Order Date", date={"part": "year", "mode": "part"}
    )
    result = compile_sheet(
        workbook(),
        sheet(columns=[date_pill], rows=[measure("Sales")]),
        engine=engine,
    )
    year = field_index(result, "Order Date")
    sales = field_index(result, "Sales")
    actual = {row[year]: row[sales] for row in result["rows"]}
    assert actual[2023] == pytest.approx(1200.0)
    assert actual[2024] == pytest.approx(1010.0)


def test_grand_total(engine):
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Region")],
            rows=[measure("Sales")],
            totals={"grandRow": True},
        ),
        engine=engine,
    )
    assert result["totals"]["sub"] == []
    assert len(result["totals"]["grand"]) == 1
    assert result["totals"]["grand"][0] == [None, pytest.approx(2210.0)]      # same layout as a detail row


def test_subtotals_contain_prefix_dimensions_and_null_remainder(engine):
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Region"), pill("Category")],
            rows=[measure("Sales")],
            totals={"subtotals": True},
        ),
        engine=engine,
    )
    sub = result["totals"]["sub"]
    assert len(sub) == 4
    assert all(len(row) == 3 and row[1] is None for row in sub)
    actual = {row[0]: row[2] for row in sub}
    expected = {"East": 600.0, "West": 600.0, "South": 700.0, "North": 310.0}
    for region, value in expected.items():
        assert actual[region] == pytest.approx(value)


def test_measure_names_values_long_form(engine):
    spec = sheet(
        columns=[pill(":Measure Names")],
        rows=[pill("Category")],
        label=[pill(":Measure Values", discrete=False)],
        measure_values=[measure("Sales"), measure("Profit")],
    )
    result = compile_sheet(workbook(), spec, engine=engine)
    assert [column["field"] for column in result["columns"]] == [
        "Category",
        ":Measure Names",
        ":Measure Values",
    ]
    assert result["measureNames"] == ["SUM(Sales)", "SUM(Profit)"]
    assert len(result["rows"]) == 6

    category = field_index(result, "Category")
    names = field_index(result, ":Measure Names")
    values = field_index(result, ":Measure Values")
    actual = {
        (row[category], row[names]): row[values]
        for row in result["rows"]
    }
    expected = {
        ("Furniture", "SUM(Sales)"): 570.0,
        ("Furniture", "SUM(Profit)"): -7.0,
        ("Office", "SUM(Sales)"): 190.0,
        ("Office", "SUM(Profit)"): 19.0,
        ("Technology", "SUM(Sales)"): 1450.0,
        ("Technology", "SUM(Profit)"): 410.0,
    }
    for key, value in expected.items():
        assert actual[key] == pytest.approx(value)

    name_column = result["columns"][names]
    value_column = result["columns"][values]
    assert name_column["shelf"] == "columns"
    assert name_column["role"] == "dimension"
    assert name_column["type"] == "string"
    assert value_column["shelf"] == "label"
    assert value_column["role"] == "measure"
    assert value_column["type"] == "real"


def test_measure_values_include_calculated_measure(engine):
    wb = workbook(
        calcs=[calc("Profit Ratio", "SUM([Profit]) / SUM([Sales])")]
    )
    spec = sheet(
        columns=[pill(":Measure Names")],
        rows=[pill("Region")],
        label=[pill(":Measure Values", discrete=False)],
        measure_values=[measure("Sales"), measure("Profit Ratio", agg="NONE")],
    )
    result = compile_sheet(wb, spec, engine=engine)
    assert result["measureNames"] == ["SUM(Sales)", "Profit Ratio"]
    assert len(result["rows"]) == 8
    region = field_index(result, "Region")
    names = field_index(result, ":Measure Names")
    values = field_index(result, ":Measure Values")
    actual = {
        (row[region], row[names]): row[values]
        for row in result["rows"]
    }
    expected = {
        "East": 80.0 / 600.0,
        "West": 140.0 / 600.0,
        "South": 146.0 / 700.0,
        "North": 56.0 / 310.0,
    }
    for region_name, value in expected.items():
        assert actual[(region_name, "Profit Ratio")] == pytest.approx(value)


def test_running_total_table_across(engine):
    table_calc = {"type": "running_total", "computeUsing": "table_across"}
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Category")],
            rows=[measure("Sales", table_calc=table_calc)],
        ),
        engine=engine,
    )
    category = field_index(result, "Category")
    value = field_index(result, "Sales")
    actual = {row[category]: row[value] for row in result["rows"]}
    assert actual["Furniture"] == pytest.approx(570.0)
    assert actual["Office"] == pytest.approx(760.0)
    assert actual["Technology"] == pytest.approx(2210.0)


def test_percent_of_total_table_calc(engine):
    table_calc = {"type": "percent_of_total", "computeUsing": "table_across"}
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Category")],
            rows=[measure("Sales", table_calc=table_calc)],
        ),
        engine=engine,
    )
    category = field_index(result, "Category")
    value = field_index(result, "Sales")
    actual = {row[category]: row[value] for row in result["rows"]}
    assert actual["Furniture"] == pytest.approx(570.0 / 2210.0)
    assert actual["Office"] == pytest.approx(190.0 / 2210.0)
    assert actual["Technology"] == pytest.approx(1450.0 / 2210.0)


def test_rank_table_calc(engine):
    table_calc = {"type": "rank", "computeUsing": "table_across"}
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Category")],
            rows=[measure("Sales", table_calc=table_calc)],
        ),
        engine=engine,
    )
    category = field_index(result, "Category")
    value = field_index(result, "Sales")
    actual = {row[category]: row[value] for row in result["rows"]}
    assert actual == {"Technology": 1, "Furniture": 2, "Office": 3}


def test_fixed_lod_ratio(engine):
    wb = workbook(
        calcs=[
            calc(
                "Region Share",
                # A FIXED LOD value is repeated at row level. AVG collapses
                # the repeated grand total; SUM would multiply it by each
                # region's source-row count.
                "SUM([Sales]) / AVG({FIXED : SUM([Sales])})",
            )
        ]
    )
    result = compile_sheet(
        wb,
        sheet(
            columns=[pill("Region")],
            rows=[pill("Region Share", discrete=False)],
        ),
        engine=engine,
    )
    region = field_index(result, "Region")
    share = field_index(result, "Region Share")
    actual = {row[region]: row[share] for row in result["rows"]}
    expected = {"East": 600.0, "West": 600.0, "South": 700.0, "North": 310.0}
    for region_name, sales in expected.items():
        assert actual[region_name] == pytest.approx(sales / 2210.0)


def test_top_n_filter_uses_parameter_override(engine):
    parameters = [
        {
            "name": "Top N",
            "type": "integer",
            "value": 10,
            "allowed": {"kind": "range", "min": 1, "max": 50, "step": 1},
        }
    ]
    top_filter = {
        "field": pill("Customer"),
        "kind": "top",
        "context": False,
        "top": {
            "n": 10,
            "nParam": "Top N",
            "by": measure("Profit"),
            "direction": "top",
        },
        "show": False,
    }
    result = compile_sheet(
        workbook(parameters=parameters),
        sheet(
            columns=[pill("Customer")],
            rows=[measure("Sales")],
            filters=[top_filter],
        ),
        parameter_values={"Top N": 2},
        engine=engine,
    )
    customer = field_index(result, "Customer")
    assert {row[customer] for row in result["rows"]} == {"Fay", "Di"}


def test_dashboard_selection_filter(engine):
    result = compile_sheet(
        workbook(),
        sheet(columns=[pill("Region")], rows=[measure("Sales")]),
        selection={"Region": ["East", "South"]},
        engine=engine,
    )
    region = field_index(result, "Region")
    sales = field_index(result, "Sales")
    actual = {row[region]: row[sales] for row in result["rows"]}
    assert set(actual) == {"East", "South"}
    assert actual["East"] == pytest.approx(600.0)
    assert actual["South"] == pytest.approx(700.0)


def test_categorical_dimension_filter(engine):
    categorical = {
        "field": pill("Category"),
        "kind": "categorical",
        "context": False,
        "values": ["Technology", "Office"],
        "exclude": False,
        "show": True,
    }
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Category")],
            rows=[measure("Sales")],
            filters=[categorical],
        ),
        engine=engine,
    )
    category = field_index(result, "Category")
    sales = field_index(result, "Sales")
    actual = {row[category]: row[sales] for row in result["rows"]}
    assert set(actual) == {"Technology", "Office"}
    assert actual["Technology"] == pytest.approx(1450.0)
    assert actual["Office"] == pytest.approx(190.0)


def test_null_aggregate_is_json_null(engine):
    result = compile_sheet(
        workbook(),
        sheet(columns=[pill("Customer")], rows=[measure("Sales")]),
        engine=engine,
    )
    customer = field_index(result, "Customer")
    sales = field_index(result, "Sales")
    actual = {row[customer]: row[sales] for row in result["rows"]}
    assert actual["Hal"] is None
    assert actual["Fay"] == pytest.approx(500.0)


def test_measure_names_without_unpivot_list_all_measure_columns(engine):
    result = compile_sheet(
        workbook(),
        sheet(
            columns=[pill("Region")],
            rows=[measure("Sales"), measure("Profit")],
        ),
        engine=engine,
    )
    assert result["measureNames"] == ["SUM(Sales)", "SUM(Profit)"]
    region = field_index(result, "Region")
    sales = field_index(result, "Sales")
    profit = field_index(result, "Profit")
    actual = {
        row[region]: (row[sales], row[profit])
        for row in result["rows"]
    }
    assert actual["East"][0] == pytest.approx(600.0)
    assert actual["East"][1] == pytest.approx(80.0)
    assert actual["North"][0] == pytest.approx(310.0)
    assert actual["North"][1] == pytest.approx(56.0)
