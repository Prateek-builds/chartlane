# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import datetime as dt
import os

os.environ.setdefault("CHARTLANE_DEV", "1")   # module/session-scoped fixtures run before the function-scoped dev-mode fixture: dev mode for the whole run

import duckdb
import pytest

from chartlane.compiler.funcdef import Ctx
from chartlane.data.engine import DuckDBEngine

D = dt.date
# order_id, region, category, segment, order_date, sales, profit, quantity, customer
SALES = [
    (1, "East", "Furniture", "Consumer", D(2023, 1, 5), 100.0, 10.0, 1, "Ann"),
    (2, "East", "Furniture", "Corporate", D(2023, 2, 11), 200.0, -20.0, 2, "Bob"),
    (3, "East", "Technology", "Consumer", D(2023, 2, 20), 300.0, 90.0, 3, "Ann"),
    (4, "West", "Furniture", "Consumer", D(2023, 3, 1), 150.0, 15.0, 1, "Cy"),
    (5, "West", "Technology", "Corporate", D(2023, 3, 15), 400.0, 120.0, 4, "Di"),
    (6, "West", "Office", "Consumer", D(2023, 4, 2), 50.0, 5.0, 5, "Cy"),
    (7, "South", "Office", "Corporate", D(2024, 1, 9), 80.0, 8.0, 2, "Ed"),
    (8, "South", "Technology", "Consumer", D(2024, 1, 20), 500.0, 150.0, 5, "Fay"),
    (9, "South", "Furniture", "Consumer", D(2024, 2, 14), 120.0, -12.0, 1, "Ed"),
    (10, "North", "Office", "Consumer", D(2024, 5, 30), 60.0, 6.0, 3, "Gus"),
    (11, "North", "Technology", "Corporate", D(2024, 6, 1), 250.0, 50.0, 2, "Gus"),
    (12, "North", "Furniture", "Consumer", D(2024, 6, 18), None, None, 1, "Hal"),
]
FIELD_TYPES = {"order_id": "integer", "region": "string", "category": "string", "segment": "string",
               "order_date": "date", "sales": "real", "profit": "real", "quantity": "integer", "customer": "string"}
# Tableau-style field names used in formulas: Region, Category, Segment, Order Date, Sales, Profit, Quantity, Customer, Order ID
TITLE = {"order_id": "Order ID", "order_date": "Order Date"}


@pytest.fixture
def engine():
    """DuckDBEngine over table `sales` with Tableau-style column names (Region, Sales, Order Date ...)."""
    con = duckdb.connect()
    con.execute('CREATE TABLE sales("Order ID" INTEGER, Region VARCHAR, Category VARCHAR, Segment VARCHAR, '
                '"Order Date" DATE, Sales DOUBLE, Profit DOUBLE, Quantity INTEGER, Customer VARCHAR)')
    con.executemany("INSERT INTO sales VALUES (?,?,?,?,?,?,?,?,?)", SALES)
    return DuckDBEngine(con, '"sales"')


@pytest.fixture
def sales_ctx():
    """Ctx whose fields match the `sales` table."""
    return Ctx(fields={TITLE.get(k, k.title()): v for k, v in FIELD_TYPES.items()})


@pytest.fixture(autouse=True)
def _chartlane_dev_mode(monkeypatch):
    """The existing (pre-server) API tests call routers without signing in: dev mode lets anonymous callers through
    (see chartlane.api.server_guard). Server tests that check the guard switch it off again."""
    monkeypatch.setenv("CHARTLANE_DEV", "1")


@pytest.fixture(autouse=True)
def _chartlane_render_skip_preflight(monkeypatch):
    """Keep subprocess/render_view unit tests independent of the local runtime.

    Tests exercising the fail-fast preflight explicitly remove this variable.
    """
    monkeypatch.setenv("CHARTLANE_RENDER_SKIP_PREFLIGHT", "1")


@pytest.fixture(autouse=True)
def _reset_data_layer_caches():
    """Cached DuckDB readers of chartlane.data.store must not leak from one test (and its CHARTLANE_HOME) into the next (random order runs)."""
    try:
        from chartlane.data import store
        store.reset()
        yield
        store.reset()
    except ImportError:                                               # pragma: no cover
        yield
