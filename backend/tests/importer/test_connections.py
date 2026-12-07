# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.connections import parse_connection
from .conftest import codes, corpus_root, ds_el, new_report

PARAMS = {"Parameter 1": "Region Filter"}


def run(file, internal, caption, params=None):
    rep = new_report(file)
    out = parse_connection(ds_el(corpus_root(file), internal), rep, caption, params or {})
    return out, rep


def test_exasol_table_with_initial_sql():
    out, rep = run("retail_exasol.twb", "federated.0r8n4e1", "Orders (SALES)")
    c = out["connection"]
    assert (c["kind"], c["class"], c["server"], c["port"], c["schema"], c["mode"]) == \
        ("exasol", "exasol", "exasol-prod.example.internal", "8563", "SALES", "live")
    assert out["relation"] == {"type": "table", "table": "[SALES].[ORDERS]", "sql": None, "parameters": [], "join": None}
    assert out["initialSql"] == {
        "text": "EXECUTE SCRIPT SECURITY.REGISTER_SESSION('[TableauServerUser]', '[TableauServerUserFull]')",
        "placeholders": ["TableauServerUser", "TableauServerUserFull"]}
    assert out["published"] is None and out["extract"] is None
    assert "initial_sql_placeholders" in codes(rep, "green")
    assert not codes(rep, "amber") and not codes(rep, "red")


def test_trino_custom_sql_with_parameter_and_initial_sql():
    out, rep = run("trino_customsql.twb", "federated.1t9x3k", "Revenue (custom SQL)", PARAMS)
    assert out["connection"]["kind"] == "trino" and out["connection"]["catalog"] == "hive"
    rel = out["relation"]
    assert rel["type"] == "custom_sql" and rel["parameters"] == ["Region Filter"]
    assert rel["sql"].startswith("WITH base AS (\n  SELECT region, product, order_date, revenue")
    assert "WHERE region = <[Parameters].[Region Filter]>" in rel["sql"] and "Parameter 1" not in rel["sql"]
    assert out["initialSql"]["placeholders"] == ["TableauServerUser"]
    assert {"custom_sql_parameters", "initial_sql_placeholders"} <= set(codes(rep, "green"))


def test_mysql_plain():
    out, rep = run("mysql_orders.twb", "mysql.0z1y2x", "orders (shop)")
    assert out["connection"]["kind"] == "mysql" and out["connection"]["dbname"] == "shop"
    assert out["relation"]["table"] == "[orders]" and out["initialSql"] is None
    assert not codes(rep, "amber") and not codes(rep, "red")


def test_postgres_join_inside_one_connection_is_amber_sql_join():
    out, rep = run("postgres_join.twb", "federated.2p4q6r", "events + users")
    assert out["connection"]["kind"] == "postgres"
    rel = out["relation"]
    assert rel["type"] == "join" and rel["join"]["type"] == "inner"
    assert rel["join"]["left"]["table"] == "[public].[events]" and rel["join"]["right"]["table"] == "[public].[users]"
    assert rel["join"]["on"] == [["[events].[user_id]", "[users].[id]"]]
    assert "join_as_sql" in codes(rep, "amber")


def test_published_source_reference():
    out, rep = run("published_consumer.twb", "sqlproxy.0m0m0m", "Shared Sales")
    assert out["connection"]["kind"] == "published"
    assert out["published"] == {"name": "SharedSales", "path": "/t/analytics/datasources", "site": "analytics",
                                "server": "tableau.example.internal", "revision": "1.3"}
    assert "published_source_reference" in codes(rep, "amber")


def test_extract_connection():
    out, rep = run("extract_sales.twb", "federated.8e8e8e", "Sales Extract")
    assert out["connection"]["kind"] == "extract" and out["connection"]["mode"] == "extract"
    assert out["extract"]["hyper"] == "Data/Extracts/sales_extract.hyper"
    assert not codes(rep, "red")


def test_tds_root_element_works():
    out, rep = run("shared_source.tds", "federated.4d4d4d", "shared_source")
    assert out["connection"]["kind"] == "exasol" and out["relation"]["type"] == "custom_sql"
    assert out["relation"]["sql"] == "SELECT o.region, o.amount, o.order_date FROM SALES.ORDERS o WHERE o.amount > 0"
    assert out["initialSql"]["placeholders"] == ["TableauServerUser"]


def test_unsupported_connection_is_red_union_and_cross_connection_join_are_not():
    out, rep = run("unsupported_features.twb", "sqlserver.0a0a0a", "Warehouse (SQL Server)")
    assert out["connection"]["kind"] == "other" and out["connection"]["class"] == "sqlserver"
    assert "connection_unsupported" in codes(rep, "red")
    out, rep = run("unsupported_features.twb", "federated.7u7u7u", "Union of years")
    assert out["relation"]["type"] == "union" and "union_not_supported" not in codes(rep) and not codes(rep, "red")
    out, rep = run("unsupported_features.twb", "federated.6x6x6x", "Cross-database join")
    assert "cross_connection_join" in codes(rep, "amber") and not codes(rep, "red")      # runs through federation (M13h)


def test_relationships_object_graph_is_not_a_connection_problem():
    out, rep = run("relationships_blend.twb", "federated.5r1s2t", "Orders + Returns")
    assert out["connection"]["kind"] == "exasol"  # relationships are reported at workbook level by convert.py


# ---- real public files (demo/synthetic-tableau/real) ---------------------------------------------------------
def test_real_empty_initial_sql_is_none_and_cross_connection_join_not_double_reported():
    out, rep = run("multiple_connections.twb", "federated.1bw8gel1hkm5ms1c8jgrm0zixmde", "xy+ (Multiple Connections)")
    assert out["initialSql"] is None
    assert "cross_connection_join" in codes(rep, "amber") and "join_as_sql" not in codes(rep)


def test_real_object_model_uses_the_legacy_single_table_relation():
    out, rep = run("shapes_test.twb", "Sample - Superstore", "Sample - Superstore")
    assert out["relation"]["type"] == "table" and out["relation"]["table"] == "[Orders$]"
    assert out["connection"]["class"] == "excel-direct" and "connection_unsupported" in codes(rep, "red")


def test_real_tde_extract_datasource_is_extract_with_amber_tde():
    out, rep = run("Cache.twbx", "dataengine.42019.622799629629", "Sales Target")
    assert out["connection"]["kind"] == "extract" and out["connection"]["mode"] == "extract"
    assert out["extract"]["hyper"] == "Data/en_US-US/Sales Target.tde"
    assert "tde_not_supported" in codes(rep, "amber") and not codes(rep, "red")
    out, rep = run("TABLEAU_10_TWBX.twbx", "federated.0bbjp8g02k4ss51anjdyj1s0vmrj", "xy (TestV1)")
    assert out["connection"]["kind"] == "extract" and out["extract"]["hyper"].endswith(".tde") and "tde_not_supported" in codes(rep, "amber")
