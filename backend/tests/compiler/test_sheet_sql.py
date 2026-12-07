# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""End-to-end tests for the sheet SQL pipeline using the DuckDB fixture."""

from chartlane.compiler.pills import build_pill
from chartlane.compiler.sheet_model import collect
from chartlane.compiler.sheet_sql import build_select


DATASOURCE = "ds_test"


def _workbook(calcs=None, parameters=None):
    return {
        "datasources": [{"id": DATASOURCE, "name": "Sales"}],
        "calcs": list(calcs or []),
        "parameters": list(parameters or []),
    }


def _calc(name, formula):
    return {
        "datasource": DATASOURCE,
        "name": name,
        "formula": formula,
    }


def _dim(field):
    return {"field": field, "agg": "NONE", "discrete": True}


def _measure(field, agg="SUM"):
    return {"field": field, "agg": agg, "discrete": False}


def _sheet(rows=None, columns=None, filters=None, sort=None):
    return {
        "datasource": DATASOURCE,
        "columns": list(columns or []),
        "rows": list(rows or []),
        "marks": {
            "type": "automatic",
            "label": [],
            "detail": [],
            "tooltip": [],
        },
        "measureValues": [],
        "filters": list(filters or []),
        "sort": list(sort or []),
        "totals": {
            "grandRow": False,
            "grandColumn": False,
            "subtotals": False,
        },
        "title": "Test sheet",
    }


def _run(
    engine,
    workbook,
    sheet,
    parameter_values=None,
    selection=None,
    mode="main",
):
    model = collect(workbook, sheet, engine, parameter_values)
    sql, sort_after = build_select(
        model,
        sheet,
        engine,
        parameter_values=parameter_values,
        selection=selection,
        mode=mode,
    )
    columns, rows = engine.execute(sql)
    return model, sql, columns, rows, sort_after


def test_dimension_and_sum(engine):
    sheet = _sheet(rows=[_dim("Region"), _measure("Sales")])
    _, _, columns, rows, sort_after = _run(
        engine, _workbook(), sheet
    )

    assert list(columns) == ["c0", "c1"]
    assert dict(rows) == {
        "East": 600.0,
        "West": 600.0,
        "South": 700.0,
        "North": 310.0,
    }
    assert sort_after == []


def test_two_dimensions(engine):
    sheet = _sheet(
        rows=[_dim("Region"), _dim("Category"), _measure("Sales")]
    )
    _, _, columns, rows, _ = _run(engine, _workbook(), sheet)

    assert list(columns) == ["c0", "c1", "c2"]
    actual = {(row[0], row[1]): row[2] for row in rows}
    assert actual == {
        ("East", "Furniture"): 300.0,
        ("East", "Technology"): 300.0,
        ("West", "Furniture"): 150.0,
        ("West", "Technology"): 400.0,
        ("West", "Office"): 50.0,
        ("South", "Office"): 80.0,
        ("South", "Technology"): 500.0,
        ("South", "Furniture"): 120.0,
        ("North", "Office"): 60.0,
        ("North", "Technology"): 250.0,
        ("North", "Furniture"): None,
    }


def test_date_trunc(engine):
    month = _dim("Order Date")
    month["date"] = {"part": "month", "mode": "trunc"}
    sheet = _sheet(
        rows=[month, _measure("Sales")],
        sort=[
            {
                "field": "Order Date",
                "by": "alpha",
                "pill": None,
                "direction": "asc",
                "order": [],
            }
        ],
    )
    _, _, _, rows, _ = _run(engine, _workbook(), sheet)

    actual = [(row[0].isoformat(), row[1]) for row in rows]
    assert actual == [
        ("2023-01-01", 100.0),
        ("2023-02-01", 500.0),
        ("2023-03-01", 550.0),
        ("2023-04-01", 50.0),
        ("2024-01-01", 580.0),
        ("2024-02-01", 120.0),
        ("2024-05-01", 60.0),
        ("2024-06-01", 250.0),
    ]


def test_categorical_filter(engine):
    sheet = _sheet(
        rows=[_dim("Region"), _measure("Sales")],
        filters=[
            {
                "field": _dim("Category"),
                "kind": "categorical",
                "context": False,
                "values": ["Furniture", "Office"],
                "exclude": False,
            }
        ],
    )
    _, _, _, rows, _ = _run(engine, _workbook(), sheet)

    assert dict(rows) == {
        "East": 300.0,
        "West": 200.0,
        "South": 200.0,
        "North": 60.0,
    }


def test_range_filter(engine):
    sheet = _sheet(
        rows=[_measure("Sales")],
        filters=[
            {
                "field": _dim("Order Date"),
                "kind": "range",
                "context": False,
                "min": "2024-01-01",
                "max": "2024-06-01",
            }
        ],
    )
    _, _, _, rows, _ = _run(engine, _workbook(), sheet)

    assert len(rows) == 1
    assert rows[0][0] == 1010.0


def test_relative_date_filter(engine):
    sheet = _sheet(
        rows=[_measure("Sales")],
        filters=[
            {
                "field": _dim("Order Date"),
                "kind": "relative_date",
                "context": False,
                "relative": {
                    "unit": "year",
                    "last": 1,
                    "anchor": "2024-06-30",
                    "includeCurrent": False,
                },
            }
        ],
    )
    _, _, _, rows, _ = _run(engine, _workbook(), sheet)

    assert len(rows) == 1
    assert rows[0][0] == 1200.0


def test_context_filter_precedes_fixed_lod(engine):
    workbook = _workbook(
        calcs=[
            _calc(
                "Context Region Sales",
                "{FIXED [Region] : SUM([Sales])}",
            )
        ]
    )
    sheet = _sheet(
        rows=[
            _dim("Region"),
            _measure("Context Region Sales", "AVG"),
        ],
        filters=[
            {
                "field": _dim("Category"),
                "kind": "categorical",
                "context": True,
                "values": ["Technology"],
                "exclude": False,
            }
        ],
    )
    _, sql, _, rows, _ = _run(engine, workbook, sheet)

    assert dict(rows) == {
        "East": 300.0,
        "West": 400.0,
        "South": 500.0,
        "North": 250.0,
    }
    assert "__lod0" in sql
    assert "IS NOT DISTINCT FROM" in sql.upper()


def test_dimension_filter_precedes_include_lod(engine):
    workbook = _workbook(
        calcs=[
            _calc(
                "Included Customer Sales",
                "{INCLUDE [Customer] : SUM([Sales])}",
            )
        ]
    )
    sheet = _sheet(
        rows=[_dim("Region"), _measure("Included Customer Sales", "NONE")],
        filters=[
            {
                "field": _dim("Category"),
                "kind": "categorical",
                "context": False,
                "values": ["Technology"],
                "exclude": False,
            }
        ],
    )
    _, sql, _, rows, _ = _run(engine, workbook, sheet)

    # The INCLUDE CTE must see only Technology rows. Computing it before the
    # dimension filter would instead produce West=300, South=350, North=310.
    assert dict(rows) == {
        "East": 300.0,
        "West": 400.0,
        "South": 500.0,
        "North": 250.0,
    }
    assert "__lod0_inner" in sql


def test_calc_ratio(engine):
    workbook = _workbook(
        calcs=[
            _calc(
                "Profit Ratio",
                "SUM([Profit]) / SUM([Sales])",
            )
        ]
    )
    sheet = _sheet(
        rows=[_dim("Region"), _measure("Profit Ratio", "NONE")]
    )
    _, _, _, rows, _ = _run(engine, workbook, sheet)

    actual = dict(rows)
    expected = {
        "East": 80.0 / 600.0,
        "West": 140.0 / 600.0,
        "South": 146.0 / 700.0,
        "North": 56.0 / 310.0,
    }
    assert set(actual) == set(expected)
    for region, value in expected.items():
        assert abs(actual[region] - value) < 1e-12


def test_top_n_with_parameter(engine):
    workbook = _workbook(
        parameters=[
            {
                "name": "Top N",
                "type": "integer",
                "value": 1,
                "allowed": {
                    "kind": "range",
                    "min": 1,
                    "max": 10,
                    "step": 1,
                },
            }
        ]
    )
    sheet = _sheet(
        rows=[_dim("Category"), _measure("Sales")],
        filters=[
            {
                "field": _dim("Category"),
                "kind": "top",
                "context": False,
                "top": {
                    "nParam": "Top N",
                    "by": _measure("Sales"),
                    "direction": "top",
                },
            }
        ],
        sort=[
            {
                "field": "Category",
                "by": "field",
                "pill": _measure("Sales"),
                "direction": "desc",
                "order": [],
            }
        ],
    )
    _, _, _, rows, _ = _run(
        engine,
        workbook,
        sheet,
        parameter_values={"Top N": 2},
    )

    # Engine rows are lists; compare their values without requiring a
    # particular row container type.
    assert [tuple(row) for row in rows] == [
        ("Technology", 1450.0),
        ("Furniture", 570.0),
    ]


def test_measure_filter_uses_having(engine):
    sheet = _sheet(
        rows=[_dim("Region"), _measure("Sales")],
        filters=[
            {
                "field": _measure("Sales"),
                "kind": "range",
                "context": False,
                "min": 600,
                "max": None,
            }
        ],
    )
    _, sql, _, rows, _ = _run(engine, _workbook(), sheet)

    assert "HAVING" in sql.upper()
    assert dict(rows) == {
        "East": 600.0,
        "West": 600.0,
        "South": 700.0,
    }


def test_sort_descending_by_measure(engine):
    sheet = _sheet(
        rows=[_dim("Category"), _measure("Sales")],
        sort=[
            {
                "field": "Category",
                "by": "field",
                "pill": _measure("Sales"),
                "direction": "desc",
                "order": [],
            }
        ],
    )
    _, sql, _, rows, _ = _run(engine, _workbook(), sheet)

    assert [row[0] for row in rows] == [
        "Technology",
        "Furniture",
        "Office",
    ]
    assert [row[1] for row in rows] == [1450.0, 570.0, 190.0]
    assert "ORDER BY" in sql.upper()


def test_manual_sort(engine):
    sheet = _sheet(
        rows=[_dim("Region"), _measure("Sales")],
        sort=[
            {
                "field": "Region",
                "by": "manual",
                "pill": None,
                "direction": "asc",
                "order": ["South", "East", "North"],
            }
        ],
    )
    _, sql, _, rows, _ = _run(engine, _workbook(), sheet)

    assert [row[0] for row in rows] == [
        "South",
        "East",
        "North",
        "West",
    ]
    assert [row[1] for row in rows] == [700.0, 600.0, 310.0, 600.0]
    assert "CASE WHEN" in sql.upper()


def test_grand_mode(engine):
    sheet = _sheet(
        rows=[
            _dim("Region"),
            _measure("Sales"),
            _measure("Profit"),
        ],
        sort=[
            {
                "field": "Region",
                "by": "field",
                "pill": _measure("Sales"),
                "direction": "desc",
                "order": [],
            }
        ],
    )
    _, sql, columns, rows, sort_after = _run(
        engine, _workbook(), sheet, mode="grand"
    )

    assert list(columns) == ["c1", "c2"]
    assert len(rows) == 1
    assert tuple(rows[0]) == (2210.0, 422.0)
    assert "GROUP BY" not in sql.upper()
    assert "ORDER BY" not in sql.upper()
    assert sort_after == []


def test_sub_mode(engine):
    sheet = _sheet(
        rows=[
            _dim("Region"),
            _dim("Category"),
            _measure("Sales"),
        ],
        sort=[
            {
                "field": "Region",
                "by": "field",
                "pill": _measure("Sales"),
                "direction": "desc",
                "order": [],
            }
        ],
    )
    _, sql, columns, rows, sort_after = _run(
        engine, _workbook(), sheet, mode=("sub", 1)
    )

    assert list(columns) == ["c0", "c2"]
    assert dict(rows) == {
        "East": 600.0,
        "West": 600.0,
        "South": 700.0,
        "North": 310.0,
    }
    assert "GROUP BY" in sql.upper()
    assert "ORDER BY" not in sql.upper()
    assert sort_after == []


def test_hidden_columns(engine):
    workbook = _workbook()
    sheet = _sheet(rows=[_dim("Region"), _measure("Sales")])
    model = collect(workbook, sheet, engine)
    hidden_info = build_pill(_measure("Profit"), "sort", model.ctx)
    sql, sort_after = build_select(
        model,
        sheet,
        engine,
        hidden=[("__tc0", hidden_info.sql)],
    )
    columns, rows = engine.execute(sql)

    assert list(columns) == ["c0", "c1", "__tc0"]
    actual = {
        row[0]: (row[1], row[2])
        for row in rows
    }
    assert actual == {
        "East": (600.0, 80.0),
        "West": (600.0, 140.0),
        "South": (700.0, 146.0),
        "North": (310.0, 56.0),
    }
    assert sort_after == []


def test_no_dimension_sheet(engine):
    sheet = _sheet(rows=[_measure("Sales"), _measure("Profit")])
    _, sql, columns, rows, _ = _run(engine, _workbook(), sheet)

    assert list(columns) == ["c0", "c1"]
    assert len(rows) == 1
    assert tuple(rows[0]) == (2210.0, 422.0)
    assert "GROUP BY" not in sql.upper()


def test_dimension_only_sheet(engine):
    sheet = _sheet(rows=[_dim("Region"), _dim("Category")])
    _, sql, columns, rows, _ = _run(engine, _workbook(), sheet)

    assert list(columns) == ["c0", "c1"]
    assert len(rows) == 11
    assert {tuple(row) for row in rows} == {
        ("East", "Furniture"),
        ("East", "Technology"),
        ("West", "Furniture"),
        ("West", "Technology"),
        ("West", "Office"),
        ("South", "Office"),
        ("South", "Technology"),
        ("South", "Furniture"),
        ("North", "Office"),
        ("North", "Technology"),
        ("North", "Furniture"),
    }
    assert "GROUP BY" in sql.upper()


def test_tablecalc_sort_is_deferred(engine):
    running = _measure("Sales")
    running["tableCalc"] = {
        "type": "running_total",
        "agg": "SUM",
        "computeUsing": "table_down",
        "fields": [],
        "relativeTo": "previous",
        "window": {"prev": 0, "next": 0},
        "rankType": "competition",
        "direction": "desc",
    }
    sheet = _sheet(
        rows=[_dim("Region"), running],
        sort=[
            {
                "field": "Sales",
                "by": "field",
                "pill": None,
                "direction": "desc",
                "order": [],
            }
        ],
    )
    model, sql, columns, rows, sort_after = _run(
        engine, _workbook(), sheet
    )

    assert model.tc_keys == ["c1"]
    assert list(columns) == ["c0"]
    assert {row[0] for row in rows} == {
        "East",
        "West",
        "South",
        "North",
    }
    assert sort_after == [("c1", True)]
    assert "ORDER BY" not in sql.upper()


def test_selection_filter(engine):
    sheet = _sheet(rows=[_dim("Category"), _measure("Sales")])
    _, _, _, rows, _ = _run(
        engine,
        _workbook(),
        sheet,
        selection={"Region": ["North"]},
    )

    assert dict(rows) == {
        "Office": 60.0,
        "Technology": 250.0,
        "Furniture": None,
    }
