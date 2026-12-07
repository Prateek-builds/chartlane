# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from sqlglot import exp

from chartlane.compiler.lod import LODManager


def _sum_sales():
    return exp.Sum(this=exp.column("Sales"))


def _value_sql(value):
    return value.sql(dialect="duckdb")


def _run_lod(engine, manager, select_list, group_by=None, order_by=None):
    """Build the WITH chain and final joins explicitly, as the sheet caller does."""
    ctes = manager.fixed_ctes("base") + manager.inex_ctes("base")
    with_parts = ["base AS (SELECT * FROM {})".format(engine.relation)]
    with_parts.extend(
        "{} AS ({})".format(name, statement.sql(dialect="duckdb"))
        for name, statement in ctes
    )

    join_parts = []
    joins = manager.fixed_joins() + manager.inex_joins()
    for cte_name, keys in joins:
        if not keys:
            join_parts.append("LEFT JOIN {} ON TRUE".format(cte_name))
            continue

        conditions = [
            "{} IS NOT DISTINCT FROM {}.{}".format(
                dim.sql(dialect="duckdb"), cte_name, cte_column
            )
            for dim, cte_column in keys
        ]
        join_parts.append(
            "LEFT JOIN {} ON {}".format(cte_name, " AND ".join(conditions))
        )

    sql = "WITH {} SELECT {} FROM base {}".format(
        ", ".join(with_parts), select_list, " ".join(join_parts)
    )
    if group_by:
        sql += " GROUP BY " + group_by
    if order_by:
        sql += " ORDER BY " + order_by
    return engine.execute(sql)[1]


def _assert_rows(actual, expected):
    assert len(actual) == len(expected)
    for actual_row, expected_row in zip(actual, expected):
        assert len(actual_row) == len(expected_row)
        for actual_value, expected_value in zip(actual_row, expected_row):
            if isinstance(expected_value, float):
                assert actual_value is not None
                tolerance = 1e-9 * max(1.0, abs(expected_value))
                assert abs(actual_value - expected_value) <= tolerance
            else:
                assert actual_value == expected_value


def test_fixed_by_region_sum(engine):
    manager = LODManager()
    value = manager.register(
        "FIXED", [exp.column("Region")], _sum_sales()
    )

    assert value.sql() == "__lod0_v"
    actual = _run_lod(
        engine,
        manager,
        "Region, MAX({}) AS region_total".format(_value_sql(value)),
        group_by="Region",
        order_by="Region",
    )
    expected = engine.execute(
        "SELECT Region, SUM(Sales) AS region_total FROM {} "
        "GROUP BY Region ORDER BY Region".format(engine.relation)
    )[1]
    _assert_rows(actual, expected)


def test_fixed_without_dims_is_grand_total(engine):
    manager = LODManager()
    value = manager.register("FIXED", [], _sum_sales())

    actual = _run_lod(
        engine,
        manager,
        "MAX({}) AS grand_total".format(_value_sql(value)),
    )
    expected = engine.execute(
        "SELECT SUM(Sales) AS grand_total FROM {}".format(engine.relation)
    )[1]
    _assert_rows(actual, expected)


def test_fixed_with_two_dimensions(engine):
    manager = LODManager()
    value = manager.register(
        "FIXED",
        [exp.column("Region"), exp.column("Category")],
        _sum_sales(),
    )

    actual = _run_lod(
        engine,
        manager,
        "Region, Category, MAX({}) AS lod_value".format(_value_sql(value)),
        group_by="Region, Category",
        order_by="Region, Category",
    )
    expected = engine.execute(
        "SELECT Region, Category, SUM(Sales) AS lod_value FROM {} "
        "GROUP BY Region, Category ORDER BY Region, Category".format(
            engine.relation
        )
    )[1]
    _assert_rows(actual, expected)


def test_fixed_value_can_be_used_in_row_level_ratio(engine):
    manager = LODManager()
    value = manager.register(
        "FIXED", [exp.column("Region")], _sum_sales()
    )

    actual = _run_lod(
        engine,
        manager,
        '"Order ID", Sales / {} AS ratio'.format(_value_sql(value)),
        order_by='"Order ID"',
    )
    expected_sql = (
        'SELECT "Order ID", '
        "Sales / SUM(Sales) OVER (PARTITION BY Region) AS ratio "
        "FROM {} "
        'ORDER BY "Order ID"'
    ).format(engine.relation)
    expected = engine.execute(expected_sql)[1]

    assert len(actual) == 12
    _assert_rows(actual, expected)


def test_include_customer_averages_customer_sums_per_region(engine):
    manager = LODManager()
    value = manager.register(
        "INCLUDE",
        [exp.column("Customer")],
        _sum_sales(),
        viz_dims=[exp.column("Region")],
        outer_agg="AVG",
    )

    actual = _run_lod(
        engine,
        manager,
        "Region, MAX({}) AS include_value".format(_value_sql(value)),
        group_by="Region",
        order_by="Region",
    )
    expected_sql = (
        "WITH per_customer AS ("
        "SELECT Region, Customer, SUM(Sales) AS customer_sales FROM {} "
        "GROUP BY Region, Customer"
        ") "
        "SELECT Region, AVG(customer_sales) AS include_value "
        "FROM per_customer GROUP BY Region ORDER BY Region"
    ).format(engine.relation)
    expected = engine.execute(expected_sql)[1]
    _assert_rows(actual, expected)


def test_exclude_category_removes_it_from_group_and_join(engine):
    manager = LODManager()
    value = manager.register(
        "EXCLUDE",
        [exp.column("Category")],
        _sum_sales(),
        viz_dims=[exp.column("Region"), exp.column("Category")],
    )

    actual = _run_lod(
        engine,
        manager,
        "Region, Category, MAX({}) AS exclude_value".format(
            _value_sql(value)
        ),
        group_by="Region, Category",
        order_by="Region, Category",
    )
    expected_sql = (
        "WITH region_totals AS ("
        "SELECT Region, SUM(Sales) AS region_total FROM {} GROUP BY Region"
        ") "
        "SELECT s.Region, s.Category, rt.region_total AS exclude_value "
        "FROM {} AS s "
        "JOIN region_totals AS rt ON s.Region = rt.Region "
        "GROUP BY s.Region, s.Category, rt.region_total "
        "ORDER BY s.Region, s.Category"
    ).format(engine.relation, engine.relation)
    expected = engine.execute(expected_sql)[1]
    _assert_rows(actual, expected)


def test_fixed_and_include_lods_at_once(engine):
    manager = LODManager()
    fixed_value = manager.register(
        "FIXED", [exp.column("Region")], _sum_sales()
    )
    include_value = manager.register(
        "INCLUDE",
        [exp.column("Customer")],
        _sum_sales(),
        viz_dims=[exp.column("Region")],
    )

    assert fixed_value.sql() == "__lod0_v"
    assert include_value.sql() == "__lod1_v"

    actual = _run_lod(
        engine,
        manager,
        "Region, MAX({}) AS region_total, MAX({}) AS customer_average".format(
            _value_sql(fixed_value), _value_sql(include_value)
        ),
        group_by="Region",
        order_by="Region",
    )
    expected_sql = (
        "WITH region_totals AS ("
        "SELECT Region, SUM(Sales) AS region_total FROM {} GROUP BY Region"
        "), per_customer AS ("
        "SELECT Region, Customer, SUM(Sales) AS customer_sales FROM {} "
        "GROUP BY Region, Customer"
        "), customer_averages AS ("
        "SELECT Region, AVG(customer_sales) AS customer_average "
        "FROM per_customer GROUP BY Region"
        ") "
        "SELECT r.Region, r.region_total, c.customer_average "
        "FROM region_totals AS r "
        "JOIN customer_averages AS c ON r.Region = c.Region "
        "ORDER BY r.Region"
    ).format(engine.relation, engine.relation)
    expected = engine.execute(expected_sql)[1]
    _assert_rows(actual, expected)
