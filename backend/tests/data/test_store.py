# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Integration tests for the datasource registry and extract store."""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb
import pandas as pd
import pytest
import sqlalchemy as sa

from chartlane.data import store


@pytest.fixture(autouse=True)
def isolated_chartlane_home(tmp_path, monkeypatch):
    """Give every test an empty registry, extract database, and small demo."""
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    store.reset()
    yield tmp_path
    store.reset()


def _count(engine) -> int:
    columns, rows = engine.execute(
        "SELECT COUNT(*) AS n FROM %s" % engine.relation
    )
    assert columns == ["n"]
    assert len(rows) == 1
    return int(rows[0][0])


def _create_sqlite_sales(url: str, rows) -> None:
    engine = sa.create_engine(url)
    try:
        metadata = sa.MetaData()
        sales = sa.Table(
            "sales",
            metadata,
            sa.Column("category", sa.String(length=40), nullable=False),
            sa.Column("amount", sa.Float, nullable=False),
        )
        metadata.create_all(engine)
        with engine.begin() as connection:
            connection.execute(sales.insert(), rows)
    finally:
        engine.dispose()


def _append_sqlite_sales(url: str, rows) -> None:
    engine = sa.create_engine(url)
    try:
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    "INSERT INTO sales (category, amount) "
                    "VALUES (:category, :amount)"
                ),
                rows,
            )
    finally:
        engine.dispose()


def test_csv_upload_list_fields_execute_and_refresh():
    csv_data = (
        b"category,amount\n"
        b"A,10.5\n"
        b"B,20.25\n"
        b"A,5.25\n"
    )
    datasource = store.add_upload(
        "sales.csv", csv_data, name="Sales Upload"
    )

    assert set(datasource) == {"id", "name", "kind", "rows"}
    assert datasource["name"] == "Sales Upload"
    assert datasource["kind"] == "extract"
    assert datasource["rows"] == 3

    record = store.get_datasource(datasource["id"])
    assert record["table"].startswith("ds_")
    assert record["source"]["type"] == "upload"
    assert record["source"]["filename"] == "sales.csv"

    upload_path = Path(record["source"]["path"])
    assert upload_path.is_file()
    assert upload_path.read_bytes() == csv_data

    engine = store.get_engine(datasource["id"])
    assert engine.dialect == "duckdb"
    assert engine.relation == '"%s"' % record["table"]

    columns, rows = engine.execute(
        "SELECT category, ROUND(SUM(amount), 2) AS total "
        "FROM %s GROUP BY category ORDER BY category" % engine.relation
    )
    assert columns == ["category", "total"]
    assert [row[0] for row in rows] == ["A", "B"]
    assert float(rows[0][1]) == pytest.approx(15.75)
    assert float(rows[1][1]) == pytest.approx(20.25)

    fields = {field["name"]: field for field in engine.fields()}
    assert fields["category"]["type"] == "string"
    assert fields["category"]["role"] == "dimension"
    assert fields["category"]["geo"] is None
    assert fields["amount"]["type"] == "real"
    assert fields["amount"]["role"] == "measure"

    listed = {item["id"]: item for item in store.list_datasources()}
    assert listed[datasource["id"]]["rows"] == 3
    assert set(listed[datasource["id"]]) == {"id", "name", "kind", "rows"}
    assert listed["ds_sample_sales"]["rows"] == 1500

    replacement = b"category,amount\nC,7.5\nD,2.5\n"
    upload_path.write_bytes(replacement)
    refreshed = store.refresh(datasource["id"])

    assert refreshed["id"] == datasource["id"]
    assert refreshed["rows"] == 2
    assert store.get_datasource(datasource["id"])["rows"] == 2
    assert upload_path.read_bytes() == replacement
    assert _count(engine) == 2

    columns, rows = engine.execute(
        "SELECT category, amount FROM %s ORDER BY category"
        % engine.relation
    )
    assert columns == ["category", "amount"]
    assert [row[0] for row in rows] == ["C", "D"]
    assert sum(float(row[1]) for row in rows) == pytest.approx(10.0)


def test_json_upload():
    payload = json.dumps(
        [
            {"city": "Paris", "value": 2},
            {"city": "London", "value": 3},
        ]
    ).encode("utf-8")
    datasource = store.add_upload("cities.json", payload)

    assert datasource["kind"] == "extract"
    assert datasource["rows"] == 2

    engine = store.get_engine(datasource["id"])
    assert _count(engine) == 2
    columns, rows = engine.execute(
        "SELECT city, value FROM %s ORDER BY city" % engine.relation
    )
    assert columns == ["city", "value"]
    assert rows == [["London", 3], ["Paris", 2]]


def test_parquet_upload(isolated_chartlane_home):
    parquet_path = isolated_chartlane_home / "source.parquet"
    connection = duckdb.connect(":memory:")
    try:
        connection.execute(
            "CREATE TABLE source AS "
            "SELECT * FROM (VALUES ('A', 1.5), ('B', 2.5)) "
            "AS input(category, amount)"
        )
        escaped_path = str(parquet_path).replace("'", "''")
        connection.execute(
            "COPY source TO '%s' (FORMAT PARQUET)" % escaped_path
        )
    finally:
        connection.close()

    parquet_data = parquet_path.read_bytes()
    assert parquet_data[:4] == b"PAR1"

    datasource = store.add_upload("source.parquet", parquet_data)
    assert datasource["rows"] == 2

    engine = store.get_engine(datasource["id"])
    assert _count(engine) == 2
    columns, rows = engine.execute(
        "SELECT SUM(amount) AS total FROM %s" % engine.relation
    )
    assert columns == ["total"]
    assert float(rows[0][0]) == pytest.approx(4.0)


def test_xlsx_upload_reads_first_sheet(isolated_chartlane_home):
    workbook_path = isolated_chartlane_home / "input.xlsx"
    with pd.ExcelWriter(workbook_path, engine="openpyxl") as writer:
        pd.DataFrame(
            {"category": ["A", "B"], "amount": [4, 8]}
        ).to_excel(writer, sheet_name="Data", index=False)
        pd.DataFrame({"ignored": [100]}).to_excel(
            writer, sheet_name="Ignored", index=False
        )

    datasource = store.add_upload(
        "workbook.xlsx", workbook_path.read_bytes(), name="Excel Data"
    )
    assert datasource["name"] == "Excel Data"
    assert datasource["rows"] == 2

    engine = store.get_engine(datasource["id"])
    columns, rows = engine.execute(
        "SELECT * FROM %s ORDER BY category" % engine.relation
    )
    assert columns == ["category", "amount"]
    assert [row[0] for row in rows] == ["A", "B"]
    assert [float(row[1]) for row in rows] == [4.0, 8.0]
    assert _count(engine) == 2


def test_upload_identities_unsupported_extensions_and_delete():
    with pytest.raises(ValueError, match="unsupported upload extension"):
        store.add_upload("unsupported.pdf", b"not a supported upload")

    first = store.add_upload(
        "My Sales.csv", b"category,amount\nA,1\n"
    )
    second = store.add_upload(
        "My Sales.csv", b"category,amount\nB,2\n"
    )

    assert first["id"] != second["id"]
    assert first["name"] == "My Sales"
    assert second["name"] == "My Sales"
    assert first["rows"] == 1
    assert second["rows"] == 1

    first_record = store.get_datasource(first["id"])
    second_record = store.get_datasource(second["id"])
    assert first_record["table"] != second_record["table"]
    assert first_record["table"].startswith("ds_my_sales")
    assert second_record["table"].startswith("ds_my_sales")

    first_engine = store.get_engine(first["id"])
    second_engine = store.get_engine(second["id"])
    assert _count(first_engine) == 1
    assert _count(second_engine) == 1

    first_path = Path(first_record["source"]["path"])
    second_path = Path(second_record["source"]["path"])
    assert first_path.is_file()
    assert second_path.is_file()

    store.delete_datasource(first["id"])
    assert not first_path.exists()
    assert second_path.is_file()
    assert _count(second_engine) == 1
    with pytest.raises(KeyError):
        store.get_datasource(first["id"])
    with pytest.raises(KeyError):
        store.get_engine(first["id"])

    store.delete_datasource(second["id"])
    assert not second_path.exists()
    with pytest.raises(KeyError):
        store.get_datasource(second["id"])

    assert {item["id"] for item in store.list_datasources()} == {
        "ds_sample_sales"
    }
    with pytest.raises(KeyError):
        store.delete_datasource("missing")


def test_demo_is_idempotent_concurrent_and_refreshable(isolated_chartlane_home):
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = [executor.submit(store.ensure_demo) for _ in range(8)]
        for future in futures:
            assert future.result() is None

    assert store.list_datasources() == [
        {
            "id": "ds_sample_sales",
            "name": "Sample Sales",
            "kind": "extract",
            "rows": 1500,
        }
    ]

    record = store.get_datasource("ds_sample_sales")
    assert record["table"] == "sample_sales"
    assert record["source"] == {"type": "demo"}

    engine = store.get_engine("ds_sample_sales")
    assert engine.relation == '"sample_sales"'
    assert _count(engine) == 1500

    columns, rows = engine.execute(
        'SELECT COUNT(*) AS n, SUM("Sales") AS sales, '
        'SUM(CASE WHEN "Profit" < 0 THEN 1 ELSE 0 END) AS losses '
        "FROM %s" % engine.relation
    )
    assert columns == ["n", "sales", "losses"]
    assert rows[0][0] == 1500
    assert float(rows[0][1]) > 0.0
    assert rows[0][2] > 0

    fields = {field["name"]: field for field in engine.fields()}
    assert fields["Order Date"]["type"] == "date"
    assert fields["Sales"]["type"] == "real"
    assert fields["Sales"]["role"] == "measure"
    assert fields["Region"]["role"] == "dimension"

    store.ensure_demo()
    refreshed = store.refresh("ds_sample_sales")
    assert refreshed["rows"] == 1500
    assert _count(engine) == 1500
    assert len(store.list_datasources()) == 1

    assert store.home() == isolated_chartlane_home
    assert (isolated_chartlane_home / "tables" / "sample_sales.parquet").is_file()
    assert (isolated_chartlane_home / "datasources.json").is_file()


def test_sqlite_live_and_extract_connections_refresh(isolated_chartlane_home):
    sqlite_path = isolated_chartlane_home / "external.sqlite"
    url = "sqlite:///" + sqlite_path.as_posix()
    _create_sqlite_sales(
        url,
        [
            {"category": "Alpha", "amount": 10.0},
            {"category": "Beta", "amount": 20.0},
            {"category": "Gamma", "amount": 30.0},
        ],
    )
    assert sqlite_path.is_file()

    live = store.add_connection(
        "sqlite",
        url,
        table="sales",
        mode="live",
        name="Live Sales",
    )
    assert live["kind"] == "live"
    assert live["rows"] == 3

    live_record = store.get_datasource(live["id"])
    assert live_record["table"] == "sales"
    assert live_record["source"]["type"] == "connection"
    assert live_record["source"]["kind"] == "sqlite"
    assert live_record["source"]["url"] == url
    assert live_record["source"]["mode"] == "live"

    live_engine = store.get_engine(live["id"])
    try:
        assert live_engine.dialect == "sqlite"
        assert live_engine.relation == '"sales"'
        columns, rows = live_engine.execute(
            "SELECT category, amount FROM %s ORDER BY category"
            % live_engine.relation
        )
        assert columns == ["category", "amount"]
        assert [row[0] for row in rows] == ["Alpha", "Beta", "Gamma"]
        assert [float(row[1]) for row in rows] == [10.0, 20.0, 30.0]

        extracted = store.add_connection(
            "sqlite",
            url,
            table="sales",
            mode="extract",
            name="Extract Sales",
        )
        assert extracted["kind"] == "extract"
        assert extracted["rows"] == 3

        extract_record = store.get_datasource(extracted["id"])
        assert extract_record["source"]["mode"] == "extract"
        assert extract_record["source"]["url"] == url
        assert extract_record["table"].startswith("ds_")

        extract_engine = store.get_engine(extracted["id"])
        assert extract_engine.dialect == "duckdb"
        assert extract_engine.relation == '"%s"' % extract_record["table"]
        assert _count(extract_engine) == 3

        _append_sqlite_sales(
            url, [{"category": "Delta", "amount": 40.0}]
        )

        # A live engine sees the new row immediately, while the extract remains
        # a snapshot until its explicit refresh.
        assert _count(live_engine) == 4
        assert store.get_datasource(live["id"])["rows"] == 3
        assert _count(extract_engine) == 3

        refreshed_live = store.refresh(live["id"])
        assert refreshed_live["rows"] == 4
        assert store.get_datasource(live["id"])["rows"] == 4

        refreshed_extract = store.refresh(extracted["id"])
        assert refreshed_extract["rows"] == 4
        assert store.get_datasource(extracted["id"])["rows"] == 4
        assert _count(extract_engine) == 4

        for engine in (live_engine, extract_engine):
            columns, rows = engine.execute(
                "SELECT SUM(amount) AS total FROM %s" % engine.relation
            )
            assert columns == ["total"]
            assert float(rows[0][0]) == pytest.approx(100.0)
    finally:
        live_engine.sa_engine.dispose()
