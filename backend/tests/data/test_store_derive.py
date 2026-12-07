# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""A data source made from a query over a stored one (Custom SQL on the Data Source page, Pivot): what it may read."""
import pytest

from chartlane.data import store
from chartlane.data.store_derive import check_query


@pytest.fixture(autouse=True)
def isolated_chartlane_home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "100")
    monkeypatch.setenv("CHARTLANE_SECRET", "do-not-leak")
    store.reset()
    yield
    store.reset()


def rel():
    return store.relation_of("ds_sample_sales")


def test_the_relation_is_the_name_to_read_in_the_query():
    cols, rows = store.get_engine("ds_sample_sales").execute("SELECT COUNT(*) FROM %s" % rel())
    assert rows[0][0] == 100


def test_preview_returns_columns_and_rows_without_saving():
    before = len(store.list_datasources())
    result = store.preview_query("ds_sample_sales", "SELECT Region, SUM(Sales) AS total FROM %s GROUP BY 1" % rel())
    assert [c["name"] for c in result["columns"]] == ["Region", "total"]
    assert result["rows"] and result["truncated"] is False
    assert len(store.list_datasources()) == before


def test_ctes_subqueries_and_joins_of_the_parent_with_itself_are_allowed():
    sql = "WITH a AS (SELECT Region, Sales FROM %s) SELECT x.Region, y.Sales FROM a x JOIN (SELECT * FROM a) y ON x.Region = y.Region LIMIT 3" % rel()
    assert store.preview_query("ds_sample_sales", sql)["rows"]


def test_a_query_becomes_a_new_extract_source_that_refreshes():
    made = store.add_derived("ds_sample_sales", "SELECT Region, Sales FROM %s WHERE Sales > 0;" % rel(), "Region sales")
    assert made["name"] == "Region sales" and made["kind"] == "extract" and made["rows"] > 0
    cols, rows = store.get_engine(made["id"]).execute("SELECT * FROM %s" % store.relation_of(made["id"]))
    assert cols == ["Region", "Sales"] and len(rows) == made["rows"]
    assert store.refresh(made["id"])["rows"] == made["rows"]


BAD = [
    "",
    "DROP TABLE sample_sales",
    "SELECT 1; SELECT 2",
    "CREATE TABLE x AS SELECT 1",
    "SELEC",
    "SELECT * FROM read_csv('/etc/passwd')",
    "SELECT * FROM read_text('/etc/passwd')",
    "SELECT read_text('/etc/passwd')",
    "SELECT getenv('CHARTLANE_SECRET')",
    "SELECT current_setting('home_directory')",
    "SELECT * FROM duckdb_tables()",
    "SELECT * FROM pragma_database_list()",
    "SELECT * FROM glob('/*')",
    "SELECT * FROM '/etc/passwd'",
    "SELECT * FROM 'data.csv'",
    "SELECT * FROM main.sample_sales",
    "SELECT * FROM other_source_table",
    "SELECT * FROM %REL% a JOIN other_source_table b ON 1 = 1",
    "SELECT (SELECT COUNT(*) FROM other_source_table)",
    "WITH t AS (SELECT * FROM read_csv('/etc/passwd')) SELECT * FROM t",
]


@pytest.mark.parametrize("sql", BAD)
def test_only_a_plain_query_over_the_parents_table_is_accepted(sql):
    sql = sql.replace("%REL%", rel())
    with pytest.raises(ValueError):
        store.preview_query("ds_sample_sales", sql)
    before = len(store.list_datasources())
    with pytest.raises(ValueError):
        store.add_derived("ds_sample_sales", sql, "x")
    assert len(store.list_datasources()) == before          # nothing was created


def test_the_sandbox_alone_stops_files_and_other_tables_even_if_the_static_check_were_bypassed(monkeypatch):
    import chartlane.data.store_derive as derive

    # another source's table exists in the store ...
    other = store.add_derived("ds_sample_sales", "SELECT Region FROM %s" % rel(), "Other")
    # ... and the static check is switched off: the query still runs on a database that holds only the parent's table
    monkeypatch.setattr(derive, "check_query", lambda sql, relation="": sql)
    for sql in ("SELECT * FROM read_csv('/etc/passwd')", "SELECT * FROM %s" % store.relation_of(other["id"])):
        with pytest.raises(Exception):
            store.preview_query("ds_sample_sales", sql)


def test_an_unknown_parent_is_a_key_error():
    with pytest.raises(KeyError):
        store.preview_query("nope", "SELECT 1")


def test_check_query_ignores_a_trailing_semicolon_and_keeps_the_text():
    assert check_query("SELECT 1;", "") == "SELECT 1"
