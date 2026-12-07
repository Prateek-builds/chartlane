# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for the deterministic synthetic demo dataset."""

import importlib.util
from datetime import date
from pathlib import Path

import duckdb


_GENERATOR_PATH = (
    Path(__file__).resolve().parents[3] / "demo" / "generate.py"
)
_SPEC = importlib.util.spec_from_file_location(
    "chartlane_demo_generate", str(_GENERATOR_PATH)
)
if _SPEC is None or _SPEC.loader is None:
    raise ImportError("Unable to load demo/generate.py")
_GENERATOR_MODULE = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_GENERATOR_MODULE)
generate = _GENERATOR_MODULE.generate


_EXPECTED_SAMPLE_COLUMNS = [
    "Order ID",
    "Order Date",
    "Ship Date",
    "Ship Mode",
    "Customer ID",
    "Customer Name",
    "Segment",
    "Country",
    "Region",
    "State",
    "City",
    "Category",
    "Sub-Category",
    "Product Name",
    "Sales",
    "Quantity",
    "Discount",
    "Profit",
]


def test_row_counts_and_sample_sales_schema():
    con = duckdb.connect(":memory:")
    try:
        generate(con, seed=42, n_orders=2000)

        expected_counts = {
            "regions": 40,
            "customers": 800,
            "products": 300,
            "dates": 1096,
            "orders": 2000,
            "sample_sales": 2000,
        }
        for table, expected in expected_counts.items():
            actual = con.execute(
                "SELECT COUNT(*) FROM {}".format(table)
            ).fetchone()[0]
            assert actual == expected, table

        info = con.execute("PRAGMA table_info('sample_sales')").fetchall()
        assert [row[1] for row in info] == _EXPECTED_SAMPLE_COLUMNS
        types = {row[1]: row[2].upper() for row in info}
        assert types["Order Date"] == "DATE"
        assert types["Ship Date"] == "DATE"
        assert types["Sales"] == "DOUBLE"
        assert types["Discount"] == "DOUBLE"
        assert types["Profit"] == "DOUBLE"
        assert types["Quantity"] == "INTEGER"
        for name in (
            "Ship Mode",
            "Customer Name",
            "Segment",
            "Country",
            "Region",
            "State",
            "City",
            "Category",
            "Sub-Category",
            "Product Name",
        ):
            assert types[name] == "VARCHAR"

        assert con.execute(
            "SELECT MIN(profit) < 0 AND MAX(profit) > 0 FROM orders"
        ).fetchone()[0]
    finally:
        con.close()


def test_same_seed_produces_identical_tables():
    first = duckdb.connect(":memory:")
    second = duckdb.connect(":memory:")
    try:
        generate(first, seed=123, n_orders=2000)
        generate(second, seed=123, n_orders=2000)

        queries = (
            "SELECT * FROM regions ORDER BY region_id",
            "SELECT * FROM customers ORDER BY customer_id",
            "SELECT * FROM products ORDER BY product_id",
            "SELECT * FROM dates ORDER BY date",
            "SELECT * FROM orders ORDER BY order_id",
            'SELECT * FROM sample_sales ORDER BY "Order ID"',
        )
        for query in queries:
            assert first.execute(query).fetchall() == second.execute(query).fetchall()
    finally:
        first.close()
        second.close()


def test_keys_and_foreign_keys_are_not_null():
    con = duckdb.connect(":memory:")
    try:
        generate(con, seed=42, n_orders=2000)

        assert con.execute(
            """
            SELECT COUNT(*)
            FROM orders
            WHERE order_id IS NULL
               OR order_date IS NULL
               OR ship_date IS NULL
               OR customer_id IS NULL
               OR product_id IS NULL
               OR region_id IS NULL
            """
        ).fetchone()[0] == 0
        assert con.execute(
            """
            SELECT COUNT(*)
            FROM customers
            WHERE customer_id IS NULL OR region_id IS NULL
            """
        ).fetchone()[0] == 0
        assert con.execute(
            "SELECT COUNT(*) FROM products WHERE product_id IS NULL"
        ).fetchone()[0] == 0
        assert con.execute(
            "SELECT COUNT(*) FROM regions WHERE region_id IS NULL"
        ).fetchone()[0] == 0
        assert con.execute(
            """
            SELECT COUNT(*)
            FROM sample_sales
            WHERE "Order ID" IS NULL
               OR "Order Date" IS NULL
               OR "Ship Date" IS NULL
               OR "Customer ID" IS NULL
               OR "Customer Name" IS NULL
               OR "Product Name" IS NULL
               OR "Region" IS NULL
               OR "State" IS NULL
               OR "City" IS NULL
            """
        ).fetchone()[0] == 0

        assert con.execute(
            """
            SELECT COUNT(*)
            FROM orders AS o
            LEFT JOIN customers AS c ON c.customer_id = o.customer_id
            LEFT JOIN products AS p ON p.product_id = o.product_id
            LEFT JOIN regions AS r ON r.region_id = o.region_id
            WHERE c.customer_id IS NULL
               OR p.product_id IS NULL
               OR r.region_id IS NULL
            """
        ).fetchone()[0] == 0
    finally:
        con.close()


def test_date_range_and_ship_dates():
    con = duckdb.connect(":memory:")
    try:
        generate(con, seed=42, n_orders=2000)
        start = date(2022, 1, 1)
        end = date(2024, 12, 31)

        assert con.execute(
            "SELECT MIN(date), MAX(date) FROM dates"
        ).fetchone() == (start, end)
        order_min, order_max = con.execute(
            "SELECT MIN(order_date), MAX(order_date) FROM orders"
        ).fetchone()
        assert start <= order_min <= order_max <= end
        ship_min, ship_max = con.execute(
            "SELECT MIN(ship_date), MAX(ship_date) FROM orders"
        ).fetchone()
        assert start <= ship_min <= ship_max <= end
        assert con.execute(
            "SELECT COUNT(*) FROM orders WHERE ship_date < order_date"
        ).fetchone()[0] == 0
    finally:
        con.close()


def test_region_names_and_geography():
    con = duckdb.connect(":memory:")
    try:
        generate(con, seed=42, n_orders=2000)
        expected_regions = {"East", "West", "Central", "South"}

        geography = con.execute(
            """
            SELECT region, COUNT(DISTINCT state), COUNT(DISTINCT city)
            FROM regions
            GROUP BY region
            """
        ).fetchall()
        assert {row[0] for row in geography} == expected_regions
        for _, state_count, city_count in geography:
            assert 4 <= state_count <= 6
            assert city_count >= 2

        sample_regions = {
            row[0]
            for row in con.execute(
                'SELECT DISTINCT "Region" FROM sample_sales'
            ).fetchall()
        }
        assert sample_regions == expected_regions
    finally:
        con.close()
