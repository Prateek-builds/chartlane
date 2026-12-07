# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Unit tests for published data source content readers."""

from chartlane.metadata.published_content import (
    description,
    has_extracts,
    table_names,
)


def test_description_selects_nested_dict_and_preserves_flat_content():
    flat = {"kind": "postgres", "table": "public.orders"}
    nested = {"name": "Sales Extract", "kind": "extract"}
    wrapped = {"datasource": nested, "importer": {}}
    invalid_nested = {"datasource": "not-a-dict", "kind": "postgres"}

    assert description(flat) is flat
    assert description(wrapped) is nested
    assert description(invalid_nested) is invalid_nested


def test_description_returns_empty_dict_for_non_dict_content():
    assert description(None) == {}
    assert description([]) == {}
    assert description("garbage") == {}
    assert description(42) == {}


def test_has_extracts_reads_description_kind_and_mode():
    assert has_extracts({"datasource": {"kind": "extract"}}) is True
    assert has_extracts({"kind": "postgres", "mode": "ExTrAcT"}) is True


def test_has_extracts_reads_enabled_extract_flag():
    content = {
        "datasource": {
            "kind": "postgres",
            "extract": {"enabled": True, "mode": "full"},
        }
    }
    assert has_extracts(content) is True
    assert has_extracts({"extract": {"enabled": True}}) is True


def test_has_extracts_reads_importer_connection_kind_and_mode():
    by_kind = {"importer": {"connection": {"kind": "extract"}}}
    by_mode = {
        "datasource": {"kind": "postgres"},
        "importer": {"connection": {"mode": "EXTRACT"}},
    }

    assert has_extracts(by_kind) is True
    assert has_extracts(by_mode) is True


def test_has_extracts_is_false_for_live_and_malformed_content():
    assert has_extracts(
        {"kind": "postgres", "mode": "live", "extract": {"enabled": False}}
    ) is False
    assert has_extracts({"extract": {"enabled": 1}}) is False
    assert has_extracts(
        {"importer": {"connection": {"kind": "postgres", "mode": "live"}}}
    ) is False
    assert has_extracts({"importer": {"connection": "extract"}}) is False
    assert has_extracts(None) is False
    assert has_extracts([]) is False


def test_table_names_uses_flat_table_verbatim():
    content = {
        "kind": "postgres",
        "table": "[public].[orders]",
        "custom_sql": "SELECT * FROM ignored",
        "importer": {"relation": {"type": "table", "table": "ignored"}},
    }

    assert table_names(content) == ["[public].[orders]"]


def test_table_names_parses_custom_sql_with_two_tables():
    content = {
        "kind": "postgres",
        "custom_sql": (
            "SELECT o.id, c.name FROM public.orders AS o "
            "JOIN customers AS c ON c.id = o.customer_id"
        ),
    }

    assert table_names(content) == ["public.orders", "customers"]


def test_table_names_reads_nested_importer_extract_relation():
    content = {
        "datasource": {
            "name": "Sales Extract",
            "kind": "extract",
            "extract": {"parquet": None},
        },
        "importer": {
            "connection": {"kind": "extract", "mode": "extract"},
            "relation": {"type": "table", "table": "[Extract].[Extract]"},
            "extract": {
                "tables": [{"name": "Extract", "rows": 3}],
                "parquet": None,
            },
            "fields": [],
        },
    }

    assert table_names(content) == ["Extract.Extract"]


def test_table_names_deduplicates_join_tables_in_order():
    relation = {
        "type": "join",
        "join": {
            "left": {"type": "table", "table": "orders"},
            "right": {
                "type": "join",
                "join": {
                    "left": {"type": "table", "table": "customers"},
                    "right": {"type": "table", "table": "orders"},
                },
            },
        },
    }

    assert table_names({"importer": {"relation": relation}}) == [
        "orders",
        "customers",
    ]


def test_table_names_prefers_description_custom_sql_over_importer():
    content = {
        "datasource": {
            "kind": "postgres",
            "custom_sql": (
                "SELECT * FROM alpha JOIN beta ON alpha.id = beta.id"
            ),
        },
        "importer": {"relation": {"type": "table", "table": "ignored"}},
    }

    assert table_names(content) == ["alpha", "beta"]


def test_table_names_returns_empty_for_garbage_and_malformed_shapes():
    for garbage in (None, [], "garbage", 42):
        assert table_names(garbage) == []

    assert table_names(
        {
            "datasource": {"table": 123, "custom_sql": None},
            "importer": {"relation": "not-a-relation"},
        }
    ) == []
    assert table_names(
        {
            "datasource": {},
            "importer": {"relation": {"type": "table", "table": None}},
        }
    ) == []
    assert table_names({"table": "", "custom_sql": ""}) == []
