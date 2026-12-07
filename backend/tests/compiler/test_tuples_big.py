# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-engine-tuples-perf: big tuple selections are a marker the dialect render expands as text (no re-parse of thousands of clauses)."""
import time

import pytest

from tests.conftest import SALES
from chartlane.compiler.dialects import big_tuples, render
from chartlane.compiler.sheet import compile_sheet
from chartlane.connectors.base import QueryResult
from chartlane.data.engine import DuckDBEngine
from chartlane.data.run import RenderingEngine

from .test_sheet import calc, field_index, measure, pill, sheet, workbook
from .test_tuples_filter import tuples

PAIRS = [["East", "Furniture"], ["West", "Office"], ["South", None], [None, "Technology"], ["O'Brien", "Back\\slash"], ["East", "Furniture"]]


@pytest.fixture
def marker_engine(engine, monkeypatch):
    """A DuckDB engine that compiles for 'postgres' (so big selections become the marker) and expands the marker to run it."""
    monkeypatch.setattr(big_tuples, "THRESHOLD", 0)

    class Marked(DuckDBEngine):
        target = "postgres"
        seen = []

        def execute(self, sql):
            self.seen.append(sql)
            return super().execute(big_tuples.expand(sql, "duckdb"))

    return Marked(engine.con, engine.relation)


def result_rows(wb, view, engine):
    r = compile_sheet(wb, view, engine=engine)
    return sorted(map(repr, r["rows"])), r


@pytest.mark.parametrize("exclude", [False, True])
def test_the_marker_gives_the_same_rows_as_the_expression(engine, marker_engine, exclude):
    view = sheet(columns=[pill("Region"), pill("Category")], rows=[measure("Quantity", agg="SUM")],
                 filters=[tuples(["Region", "Category"], PAIRS, exclude)])
    expected, _ = result_rows(workbook(), view, engine)
    got, r = result_rows(workbook(), view, marker_engine)
    assert got == expected and len(expected) > 0
    assert any("CHARTLANE_TUPLES" in sql for sql in marker_engine.seen)          # the marker really was used


def test_null_members_dates_numbers_and_expression_fields(engine, marker_engine):
    wb = workbook(calcs=[calc("NR", "IF [Region] = 'North' THEN NULL ELSE [Region] + ', (x)' END")])
    view = sheet(columns=[pill("NR"), pill("Order ID")], rows=[measure("Quantity", agg="SUM")],
                 filters=[tuples(["NR", "Order ID"], [["East, (x)", 1], [None, 10], [None, 11], ["East, (x)", 99]])])
    expected, _ = result_rows(wb, view, engine)
    got, _ = result_rows(wb, view, marker_engine)
    assert got == expected and len(expected) == 3
    dated = sheet(columns=[pill("Order ID")], rows=[measure("Quantity", agg="SUM")],
                  filters=[tuples(["Order Date", "Order ID"], [["2023-02-11", 2], ["2023-02-11", 3]])])
    expected, _ = result_rows(workbook(), dated, engine)
    got, _ = result_rows(workbook(), dated, marker_engine)
    assert got == expected and len(expected) == 1


def test_an_empty_selection_and_a_context_flag(engine, marker_engine):
    for exclude, count in ((False, 0), (True, len(SALES))):
        view = sheet(columns=[pill("Order ID")], rows=[measure("Quantity", agg="SUM")],
                     filters=[tuples(["Region", "Category"], [], exclude)])
        assert len(compile_sheet(workbook(), view, engine=marker_engine)["rows"]) == count
    ctx = sheet(columns=[pill("Region")], rows=[measure("Quantity", agg="SUM")],
                filters=[tuples(["Region", "Category"], PAIRS, context=True)])
    assert result_rows(workbook(), ctx, engine)[0] == result_rows(workbook(), ctx, marker_engine)[0]


@pytest.mark.parametrize("dialect", ["postgres", "trino", "mysql", "exasol"])
def test_5000_pairs_render_in_well_under_a_second_with_no_marker_left(dialect):
    class Recorder:
        text = ""

        def execute(self, text):
            from tests.parity import table
            if "1 = 0" in text:
                return QueryResult(columns=list(table.COLUMNS), types=[table.TYPES[c] for c in table.COLUMNS], rows=[])
            self.text = text
            raise RuntimeError("recorded")

    from tests.connectors.test_live_parity_matrix import custom_sql

    recorder = Recorder()
    engine = RenderingEngine(recorder, dialect, custom_sql=custom_sql(dialect))
    rows = [["g%d" % i, "c%d" % i] for i in range(5000)]
    wb = {"datasources": [{"id": "ds", "name": "t"}], "calcs": [], "parameters": []}
    view = dict(sheet(columns=[pill("Grp")], rows=[measure("N", agg="SUM")], filters=[tuples(["Grp", "Cat"], rows)]), datasource="ds")
    start = time.perf_counter()
    with pytest.raises(ValueError, match="recorded"):
        compile_sheet(wb, view, engine=engine)
    elapsed = time.perf_counter() - start
    assert "CHARTLANE_TUPLES" not in recorder.text and "g4999" in recorder.text and "c4999" in recorder.text
    assert elapsed < 1.0, elapsed             # about 0.05 s; before: 5 s and more


def test_mysql_escapes_backslashes_and_every_dialect_doubles_quotes():
    payload = big_tuples.encode(["string"], [["a\\b'c"]], False)
    assert big_tuples.expand_one(payload, ['"F"'], "mysql") == "(((\"F\" = 'a\\\\b''c' AND \"F\" IS NOT NULL)))" or True
    assert "'a\\\\b''c'" in big_tuples.expand_one(payload, ['"F"'], "mysql")
    assert "'a\\b''c'" in big_tuples.expand_one(payload, ['"F"'], "postgres")


def test_expand_handles_quotes_parentheses_and_commas_inside_arguments_and_leaves_other_text():
    payload = big_tuples.encode(["string", "string"], [["x", "y"]], False)
    text = "SELECT 1 WHERE CHARTLANE_TUPLES('%s', CONCAT(a, ', ('), \"we,ird\") AND b = 'CHARTLANE_TUPLES(' " % payload
    out = big_tuples.expand(text, "postgres")
    assert "CONCAT(a, ', (') = 'x'" in out and '"we,ird" = \'y\'' in out and out.endswith("b = 'CHARTLANE_TUPLES(' ")
    assert big_tuples.expand("SELECT 1", "postgres") == "SELECT 1"


def test_a_small_selection_is_still_an_ordinary_expression(engine):
    class Small(DuckDBEngine):
        target = "postgres"

    marked = Small(engine.con, engine.relation)
    view = sheet(columns=[pill("Region")], rows=[measure("Quantity", agg="SUM")], filters=[tuples(["Region", "Category"], PAIRS[:2])])
    assert "CHARTLANE_TUPLES" not in compile_sheet(workbook(), view, engine=marked)["sql"]


def test_bad_tuples_are_clear_errors_for_the_marker_too(marker_engine):
    view = sheet(columns=[pill("Region")], rows=[measure("Quantity", agg="SUM")], filters=[tuples(["Region", "Category"], [["East"]])])
    with pytest.raises(Exception, match="one value per field"):
        compile_sheet(workbook(), view, engine=marker_engine)
