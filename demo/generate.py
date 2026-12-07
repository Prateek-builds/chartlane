# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Deterministic synthetic sales data for the ChartLane demo datasource."""

from pathlib import Path

import numpy as np
import pandas as pd


_START_DATE = pd.Timestamp("2022-01-01")
_END_DATE = pd.Timestamp("2024-12-31")

# A region_id identifies one state/city geography row.  This keeps the
# orders-to-regions join one-to-one while region remains a four-value attribute.
_GEOGRAPHY = (
    (
        "East",
        (
            ("New York", ("New York", "Buffalo")),
            ("Pennsylvania", ("Philadelphia", "Pittsburgh")),
            ("Massachusetts", ("Boston", "Cambridge")),
            ("New Jersey", ("Newark", "Jersey City")),
            ("Maryland", ("Baltimore", "Annapolis")),
        ),
    ),
    (
        "West",
        (
            ("California", ("Los Angeles", "San Francisco")),
            ("Washington", ("Seattle", "Spokane")),
            ("Oregon", ("Portland", "Eugene")),
            ("Colorado", ("Denver", "Boulder")),
            ("Arizona", ("Phoenix", "Tucson")),
        ),
    ),
    (
        "Central",
        (
            ("Illinois", ("Chicago", "Springfield")),
            ("Ohio", ("Columbus", "Cleveland")),
            ("Michigan", ("Detroit", "Ann Arbor")),
            ("Minnesota", ("Minneapolis", "Saint Paul")),
            ("Wisconsin", ("Milwaukee", "Madison")),
        ),
    ),
    (
        "South",
        (
            ("Texas", ("Dallas", "Houston")),
            ("Florida", ("Miami", "Orlando")),
            ("Georgia", ("Atlanta", "Savannah")),
            ("North Carolina", ("Charlotte", "Raleigh")),
            ("Tennessee", ("Nashville", "Memphis")),
        ),
    ),
)

# The cost ratio is deliberately different by sub-category.  In combination
# with the order-level discount this produces both profitable and unprofitable
# orders without introducing any non-deterministic data source.
_PRODUCT_SPECS = (
    (
        "Furniture",
        (
            ("Bookcases", 220.0, 0.72),
            ("Chairs", 160.0, 0.68),
            ("Furnishings", 55.0, 0.60),
            ("Tables", 340.0, 0.78),
            ("Desks", 275.0, 0.74),
        ),
    ),
    (
        "Office Supplies",
        (
            ("Appliances", 115.0, 0.82),
            ("Binders", 24.0, 0.70),
            ("Envelopes", 10.0, 0.62),
            ("Paper", 18.0, 0.58),
            ("Pens", 8.0, 0.55),
            ("Storage", 45.0, 0.76),
        ),
    ),
    (
        "Technology",
        (
            ("Accessories", 52.0, 0.60),
            ("Copiers", 850.0, 0.86),
            ("Machines", 625.0, 0.84),
            ("Phones", 290.0, 0.72),
            ("Computers", 775.0, 0.80),
        ),
    ),
)


def generate(con, seed=42, n_orders=50000):
    """Populate *con* with the demo star schema and ``sample_sales``.

    All random values come from one ``numpy.random.RandomState`` instance.  The
    DataFrames are registered as temporary DuckDB views and materialized with
    CTAS statements so that the resulting tables have explicit, stable types.
    """
    n_orders = int(n_orders)
    if n_orders < 0:
        raise ValueError("n_orders must be non-negative")

    rng = np.random.RandomState(seed)

    region_rows = []
    next_region_id = 1
    for region, states in _GEOGRAPHY:
        for state, cities in states:
            for city in cities:
                region_rows.append(
                    (next_region_id, region, "United States", state, city)
                )
                next_region_id += 1
    regions_df = pd.DataFrame(
        region_rows,
        columns=["region_id", "region", "country", "state", "city"],
    )

    region_ids = regions_df["region_id"].to_numpy(dtype=np.int32)
    customer_count = 800
    customer_ids = np.arange(1, customer_count + 1, dtype=np.int32)
    customer_region_ids = rng.choice(
        region_ids, size=customer_count, replace=True
    ).astype(np.int32)
    segment_values = np.array(
        ["Consumer", "Corporate", "Home Office"], dtype=object
    )
    segment_indices = rng.choice(
        len(segment_values),
        size=customer_count,
        p=np.array([0.52, 0.30, 0.18], dtype=np.float64),
    )
    customers_df = pd.DataFrame(
        {
            "customer_id": customer_ids,
            "customer_name": [
                "Customer {:04d}".format(i) for i in range(1, customer_count + 1)
            ],
            "segment": segment_values[segment_indices],
            "region_id": customer_region_ids,
        }
    )

    product_rows = []
    product_id = 1
    for category, subcategory_specs in _PRODUCT_SPECS:
        for i in range(100):
            sub_category, base_price, cost_ratio = subcategory_specs[
                i % len(subcategory_specs)
            ]
            unit_price = round(
                float(base_price) * float(rng.uniform(0.85, 1.25)), 2
            )
            unit_cost = round(
                unit_price
                * float(cost_ratio)
                * float(rng.uniform(0.92, 1.08)),
                2,
            )
            product_rows.append(
                (
                    product_id,
                    "{} {} {:03d}".format(category, sub_category, i + 1),
                    category,
                    sub_category,
                    unit_price,
                    unit_cost,
                )
            )
            product_id += 1
    products_df = pd.DataFrame(
        product_rows,
        columns=[
            "product_id",
            "product_name",
            "category",
            "sub_category",
            "unit_price",
            "unit_cost",
        ],
    )

    date_index = pd.date_range(_START_DATE, _END_DATE, freq="D")
    dates_df = pd.DataFrame(
        {
            "date": date_index,
            "year": date_index.year.to_numpy(dtype=np.int32),
            "quarter": date_index.quarter.to_numpy(dtype=np.int32),
            "month": date_index.month.to_numpy(dtype=np.int32),
            "month_name": date_index.strftime("%B").to_numpy(),
            "week": date_index.isocalendar().week.to_numpy(dtype=np.int32),
            # Monday is zero, matching pandas/Python's weekday convention.
            "weekday": date_index.dayofweek.to_numpy(dtype=np.int32),
        }
    )

    # November and December receive substantially more weight, and each later
    # year receives more weight than the preceding one.
    month_seasonality = np.array(
        [0.85, 0.82, 0.95, 0.90, 0.95, 1.00, 1.00, 1.05, 1.10, 1.15, 1.55, 1.75],
        dtype=np.float64,
    )
    year_growth = {2022: 1.00, 2023: 1.15, 2024: 1.32}
    day_weights = np.array(
        [
            year_growth[int(timestamp.year)]
            * month_seasonality[int(timestamp.month) - 1]
            for timestamp in date_index
        ],
        dtype=np.float64,
    )
    day_weights /= day_weights.sum()
    day_indices = rng.choice(
        len(date_index), size=n_orders, replace=True, p=day_weights
    )
    order_dates = date_index[day_indices].sort_values()

    ship_mode_values = np.array(
        ["Standard Class", "Second Class", "First Class", "Same Day"],
        dtype=object,
    )
    ship_mode_indices = rng.choice(
        len(ship_mode_values),
        size=n_orders,
        p=np.array([0.58, 0.20, 0.15, 0.07], dtype=np.float64),
    )
    ship_modes = ship_mode_values[ship_mode_indices]
    ship_lag = np.zeros(n_orders, dtype=np.int32)
    for mode, minimum_lag, maximum_lag in (
        ("Standard Class", 3, 7),
        ("Second Class", 2, 5),
        ("First Class", 1, 3),
        ("Same Day", 0, 0),
    ):
        mask = ship_modes == mode
        count = int(mask.sum())
        if count:
            ship_lag[mask] = rng.randint(
                minimum_lag, maximum_lag + 1, size=count
            )
    ship_dates = order_dates + pd.to_timedelta(ship_lag, unit="D")
    if n_orders:
        # Keep the demo's ship dates in the same three-year calendar as its
        # order dates, including for orders placed at the very end of 2024.
        ship_dates = pd.DatetimeIndex(
            [min(timestamp, _END_DATE) for timestamp in ship_dates]
        )
    else:
        ship_dates = pd.DatetimeIndex([])

    customer_indices = rng.randint(
        0, customer_count, size=n_orders
    )
    product_indices = rng.randint(
        0, len(products_df), size=n_orders
    )
    quantities = rng.randint(1, 11, size=n_orders).astype(np.int32)
    discount_values = np.array(
        [0.00, 0.10, 0.15, 0.20, 0.30, 0.40, 0.50, 0.60],
        dtype=np.float64,
    )
    discounts = rng.choice(
        discount_values,
        size=n_orders,
        p=np.array(
            [0.30, 0.15, 0.10, 0.15, 0.10, 0.08, 0.07, 0.05],
            dtype=np.float64,
        ),
    )

    product_ids = products_df["product_id"].to_numpy(dtype=np.int32)
    product_prices = products_df["unit_price"].to_numpy(dtype=np.float64)
    product_costs = products_df["unit_cost"].to_numpy(dtype=np.float64)
    sales = np.round(
        product_prices[product_indices] * quantities * (1.0 - discounts), 2
    )
    profits = np.round(
        sales - product_costs[product_indices] * quantities, 2
    )

    # Make the negative-profit guarantee independent of a particularly lucky
    # random draw when a caller uses a very small custom order count.
    if n_orders and not np.any(profits < 0.0):
        discounts[0] = 0.60
        sales[0] = round(
            float(
                product_prices[product_indices[0]]
                * quantities[0]
                * (1.0 - discounts[0])
            ),
            2,
        )
        profits[0] = round(
            float(sales[0] - product_costs[product_indices[0]] * quantities[0]),
            2,
        )

    orders_df = pd.DataFrame(
        {
            "order_id": np.arange(1, n_orders + 1, dtype=np.int32),
            "order_date": order_dates,
            "ship_date": ship_dates,
            "ship_mode": ship_modes,
            "customer_id": customer_ids[customer_indices],
            "product_id": product_ids[product_indices],
            "region_id": customer_region_ids[customer_indices],
            "quantity": quantities,
            "discount": discounts,
            "sales": sales,
            "profit": profits,
        }
    )

    frames = (
        ("_demo_regions_df", regions_df),
        ("_demo_customers_df", customers_df),
        ("_demo_products_df", products_df),
        ("_demo_dates_df", dates_df),
        ("_demo_orders_df", orders_df),
    )
    registered = []
    try:
        for view_name, frame in frames:
            # This also makes repeated calls on the same connection reliable.
            try:
                con.unregister(view_name)
            except Exception:
                pass
            con.register(view_name, frame)
            registered.append(view_name)

        con.execute(
            """
            CREATE OR REPLACE TABLE regions AS
            SELECT
                CAST(region_id AS INTEGER) AS region_id,
                CAST(region AS VARCHAR) AS region,
                CAST(country AS VARCHAR) AS country,
                CAST(state AS VARCHAR) AS state,
                CAST(city AS VARCHAR) AS city
            FROM _demo_regions_df
            """
        )
        con.execute(
            """
            CREATE OR REPLACE TABLE customers AS
            SELECT
                CAST(customer_id AS INTEGER) AS customer_id,
                CAST(customer_name AS VARCHAR) AS customer_name,
                CAST(segment AS VARCHAR) AS segment,
                CAST(region_id AS INTEGER) AS region_id
            FROM _demo_customers_df
            """
        )
        con.execute(
            """
            CREATE OR REPLACE TABLE products AS
            SELECT
                CAST(product_id AS INTEGER) AS product_id,
                CAST(product_name AS VARCHAR) AS product_name,
                CAST(category AS VARCHAR) AS category,
                CAST(sub_category AS VARCHAR) AS sub_category,
                CAST(unit_price AS DOUBLE) AS unit_price,
                CAST(unit_cost AS DOUBLE) AS unit_cost
            FROM _demo_products_df
            """
        )
        con.execute(
            """
            CREATE OR REPLACE TABLE dates AS
            SELECT
                CAST("date" AS DATE) AS "date",
                CAST(year AS INTEGER) AS year,
                CAST(quarter AS INTEGER) AS quarter,
                CAST(month AS INTEGER) AS month,
                CAST(month_name AS VARCHAR) AS month_name,
                CAST(week AS INTEGER) AS week,
                CAST(weekday AS INTEGER) AS weekday
            FROM _demo_dates_df
            """
        )
        con.execute(
            """
            CREATE OR REPLACE TABLE orders AS
            SELECT
                CAST(order_id AS INTEGER) AS order_id,
                CAST(order_date AS DATE) AS order_date,
                CAST(ship_date AS DATE) AS ship_date,
                CAST(ship_mode AS VARCHAR) AS ship_mode,
                CAST(customer_id AS INTEGER) AS customer_id,
                CAST(product_id AS INTEGER) AS product_id,
                CAST(region_id AS INTEGER) AS region_id,
                CAST(quantity AS INTEGER) AS quantity,
                CAST(discount AS DOUBLE) AS discount,
                CAST(sales AS DOUBLE) AS sales,
                CAST(profit AS DOUBLE) AS profit
            FROM _demo_orders_df
            """
        )
        con.execute(
            """
            CREATE OR REPLACE TABLE sample_sales AS
            SELECT
                CAST(o.order_id AS INTEGER) AS "Order ID",
                CAST(o.order_date AS DATE) AS "Order Date",
                CAST(o.ship_date AS DATE) AS "Ship Date",
                CAST(o.ship_mode AS VARCHAR) AS "Ship Mode",
                CAST(o.customer_id AS INTEGER) AS "Customer ID",
                CAST(c.customer_name AS VARCHAR) AS "Customer Name",
                CAST(c.segment AS VARCHAR) AS "Segment",
                CAST(r.country AS VARCHAR) AS "Country",
                CAST(r.region AS VARCHAR) AS "Region",
                CAST(r.state AS VARCHAR) AS "State",
                CAST(r.city AS VARCHAR) AS "City",
                CAST(p.category AS VARCHAR) AS "Category",
                CAST(p.sub_category AS VARCHAR) AS "Sub-Category",
                CAST(p.product_name AS VARCHAR) AS "Product Name",
                CAST(o.sales AS DOUBLE) AS "Sales",
                CAST(o.quantity AS INTEGER) AS "Quantity",
                CAST(o.discount AS DOUBLE) AS "Discount",
                CAST(o.profit AS DOUBLE) AS "Profit"
            FROM orders AS o
            INNER JOIN customers AS c ON c.customer_id = o.customer_id
            INNER JOIN regions AS r ON r.region_id = o.region_id
            INNER JOIN products AS p ON p.product_id = o.product_id
            ORDER BY o.order_id
            """
        )
    finally:
        for view_name in registered:
            try:
                con.unregister(view_name)
            except Exception:
                pass


if __name__ == "__main__":
    import duckdb

    database_path = Path(__file__).resolve().parent / "sample_sales.duckdb"
    database_path.parent.mkdir(parents=True, exist_ok=True)
    connection = duckdb.connect(str(database_path))
    try:
        generate(connection)
    finally:
        connection.close()
