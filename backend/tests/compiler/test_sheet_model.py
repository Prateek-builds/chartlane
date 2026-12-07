# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.sheet_model import collect, column_dicts, make_ctx


def _workbook(calcs=None, parameters=None):
    return {
        "datasources": [{"id": "ds_test", "name": "Test sales"}],
        "calcs": calcs or [],
        "parameters": parameters or [],
    }


def _sheet(columns=None, rows=None, marks=None, measure_values=None):
    return {
        "datasource": "ds_test",
        "columns": columns or [],
        "rows": rows or [],
        "marks": marks or {},
        "measureValues": measure_values or [],
    }


def _pill(field, agg="NONE", **extra):
    pill = {"field": field, "agg": agg}
    pill.update(extra)
    return pill


def _assert_sales_total(engine):
    _, rows = engine.execute('SELECT SUM("Sales") FROM "sales"')
    assert rows[0][0] == 2210.0


def test_column_order_keys_and_classification(engine):
    sheet = _sheet(
        columns=[_pill("Region", discrete=True)],
        rows=[
            _pill("Category", discrete=True),
            _pill("Sales", "SUM"),
        ],
        marks={
            "color": _pill("Segment", discrete=True),
            "label": [_pill("Profit", "SUM")],
            "tooltip": [
                _pill(
                    "Order Date",
                    discrete=True,
                    date={"part": "year", "mode": "part"},
                )
            ],
        },
    )

    model = collect(_workbook(), sheet, engine)

    assert [key for key, _ in model.cols] == [
        "c0",
        "c1",
        "c2",
        "c3",
        "c4",
        "c5",
    ]
    assert [info.field for _, info in model.cols] == [
        "Region",
        "Category",
        "Sales",
        "Segment",
        "Profit",
        "Order Date",
    ]
    assert [info.shelf for _, info in model.cols] == [
        "columns",
        "rows",
        "rows",
        "color",
        "label",
        "tooltip",
    ]
    assert model.dim_keys == ["c0", "c1", "c3", "c5"]
    assert model.measure_keys == ["c2", "c4"]
    assert model.tc_keys == []
    assert model.col_dim_keys == ["c0"]
    assert model.row_dim_keys == ["c1"]
    assert model.field_keys == {
        "Region": "c0",
        "Category": "c1",
        "Segment": "c3",
        "Order Date": "c5",
    }

    dictionaries = column_dicts(model)
    assert dictionaries[2] == {
        "key": "c2",
        "name": "SUM(Sales)",
        "field": "Sales",
        "shelf": "rows",
        "type": "real",
        "role": "measure",
        "discrete": False,
        "agg": "SUM",
    }
    assert dictionaries[0]["role"] == "dimension"
    assert dictionaries[0]["discrete"] is True
    _assert_sales_total(engine)


def test_duplicate_pills_keep_the_first_shelf_occurrence(engine):
    sheet = _sheet(
        columns=[_pill("Region", alias="Primary Region")],
        rows=[
            _pill("Region", alias="Duplicate Region"),
            _pill("Sales", "SUM"),
        ],
        marks={
            "color": _pill("Region"),
            "size": _pill("Sales", "SUM"),
            "label": [_pill("Sales", "AVG")],
            "detail": [None, {}],
        },
    )

    model = collect(_workbook(), sheet, engine)

    assert len(model.cols) == 3
    assert [info.field for _, info in model.cols] == [
        "Region",
        "Sales",
        "Sales",
    ]
    assert [info.shelf for _, info in model.cols] == [
        "columns",
        "rows",
        "label",
    ]
    assert model.cols[0][1].name == "Primary Region"
    assert model.cols[1][1].agg == "SUM"
    assert model.cols[2][1].agg == "AVG"
    _assert_sales_total(engine)


def test_measure_names_and_measure_values(engine):
    sheet = _sheet(
        columns=[_pill(":Measure Names")],
        rows=[_pill("Region"), _pill(":Measure Values")],
        measure_values=[
            _pill("Sales", "SUM", alias="Revenue"),
            _pill("Profit", "SUM"),
        ],
    )

    model = collect(_workbook(), sheet, engine)

    assert [key for key, _ in model.cols] == ["c0", "c1", "c2"]
    assert [info.field for _, info in model.cols] == [
        "Region",
        "Sales",
        "Profit",
    ]
    assert model.mv == {
        "names_shelf": "columns",
        "names_alias": ":Measure Names",
        "value_keys": ["c1", "c2"],
        "names": ["Revenue", "SUM(Profit)"],
    }
    assert model.measure_keys == ["c1", "c2"]
    assert [column["shelf"] for column in column_dicts(model)] == [
        "rows",
        "measure_values",
        "measure_values",
    ]

    without_values = collect(
        _workbook(),
        _sheet(
            columns=[_pill(":Measure Names")],
            rows=[_pill("Region")],
        ),
        engine,
    )
    assert without_values.mv is not None
    assert without_values.mv["value_keys"] == []
    assert without_values.mv["names"] == []
    assert len(without_values.cols) == 1
    _assert_sales_total(engine)


def test_quick_table_calc_pill_is_separate_from_measures(engine):
    table_calc = {
        "type": "running_total",
        "agg": "SUM",
        "computeUsing": "table_across",
    }
    sheet = _sheet(
        columns=[_pill("Sales", "SUM", tableCalc=table_calc)],
        rows=[_pill("Region")],
    )

    model = collect(_workbook(), sheet, engine)

    assert model.tc_keys == ["c0"]
    assert model.measure_keys == []
    assert model.dim_keys == ["c1"]
    assert model.cols[0][1].kind == "tablecalc"
    assert model.cols[0][1].sql is None
    assert model.cols[0][1].formula
    _assert_sales_total(engine)


def test_parameter_override_is_used_by_calculated_pills(engine):
    workbook = _workbook(
        calcs=[
            {
                "datasource": "ds_test",
                "name": "Param Double",
                "formula": "[Parameters].[Top N] * 2",
            }
        ],
        parameters=[
            {"name": "Top N", "type": "integer", "value": 10}
        ],
    )
    sheet = _sheet(columns=[_pill("Param Double")])

    default_ctx = make_ctx(workbook, sheet, engine)
    assert default_ctx.params["Top N"] == ("integer", 10)

    model = collect(
        workbook,
        sheet,
        engine,
        parameter_values={"Top N": 3},
    )
    assert model.ctx.params["Top N"] == ("integer", 3)

    measure_sql = model.cols[0][1].sql.sql()
    _, rows = engine.execute(
        'SELECT {} FROM "sales"'.format(measure_sql)
    )
    assert rows[0][0] == 72


def test_fixed_lod_is_registered_with_viz_dimensions(engine):
    workbook = _workbook(
        calcs=[
            {
                "datasource": "ds_test",
                "name": "Sales by Category",
                "formula": "{FIXED [Category] : SUM([Sales])}",
            }
        ]
    )
    sheet = _sheet(
        columns=[_pill("Sales by Category")],
        rows=[_pill("Region")],
    )

    model = collect(workbook, sheet, engine)

    assert model.ctx.lod_hook is not None
    fixed = model.lod.fixed_ctes("ctxf")
    assert len(fixed) == 1
    assert fixed[0][0] == "__lod0"

    _, rows = engine.execute(
        'WITH ctxf AS (SELECT * FROM "sales") {}'.format(
            fixed[0][1].sql()
        )
    )
    category_sales = {row[0]: row[1] for row in rows}
    assert category_sales["Furniture"] == 570.0
    assert category_sales["Technology"] == 1450.0
    assert category_sales["Office"] == 190.0


def test_include_lod_column_outside_aggregate_is_max_wrapped(engine):
    workbook = _workbook(
        calcs=[
            {
                "datasource": "ds_test",
                "name": "Include Customer Sales",
                "formula": "{INCLUDE [Customer] : SUM([Sales])}",
            }
        ]
    )
    sheet = _sheet(
        columns=[_pill("Include Customer Sales")],
        rows=[_pill("Region")],
    )

    model = collect(workbook, sheet, engine)

    measure = next(
        info for _, info in model.cols if info.kind == "measure"
    )
    compact_sql = measure.sql.sql().replace('"', "").replace(" ", "")
    assert compact_sql == "MAX(__lod0_v)"

    ctes = model.lod.inex_ctes("dimf")
    assert len(ctes) == 1
    _, rows = engine.execute(
        'WITH dimf AS (SELECT * FROM "sales") {}'.format(
            ctes[0][1].sql()
        )
    )
    assert len(rows) == 4
    assert {row[0] for row in rows} == {"East", "West", "South", "North"}
