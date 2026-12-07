# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pandas as pd
import pytest

from chartlane.data.infer import infer_fields, infer_from_dataframe, type_of


@pytest.mark.parametrize(
    "duckdb_type,expected",
    [
        ("DECIMAL", "real"),
        ("decimal(10, 2)", "real"),
        ("DOUBLE", "real"),
        ("FLOAT", "real"),
        ("BIGINT", "integer"),
        ("INTEGER", "integer"),
        ("HUGEINT", "integer"),
        ("TIMESTAMP", "datetime"),
        ("TIMESTAMP WITH TIME ZONE", "datetime"),
        ("TIMESTAMP_NS", "datetime"),
        (" timestamp_ms ", "datetime"),
        ("DATE", "date"),
        ("BOOLEAN", "boolean"),
        ("VARCHAR", "string"),
        ("BLOB", "string"),
        ("UNKNOWN", "string"),
        ("", "string"),
    ],
)
def test_type_of(duckdb_type, expected):
    assert type_of(duckdb_type) == expected


@pytest.mark.parametrize(
    "name,expected_role",
    [
        ("Sales", "measure"),
        ("Quantity", "measure"),
        ("Order ID", "dimension"),
        ("customer_key", "dimension"),
        ("product-code", "dimension"),
        ("ZIP", "dimension"),
        ("Postal Code", "dimension"),
        ("Fiscal Year", "dimension"),
        ("Customer Number", "dimension"),
        ("Order.Number", "dimension"),
        ("id", "dimension"),
        ("rank", "dimension"),
        ("Sales Rank", "measure"),
        ("Yearly Revenue", "measure"),
    ],
)
def test_numeric_roles(name, expected_role):
    field = infer_fields([(name, "DOUBLE")])[0]
    assert field["type"] == "real"
    assert field["role"] == expected_role


@pytest.mark.parametrize(
    "name,expected_geo",
    [
        ("Country", "country"),
        ("Billing Country", "country"),
        ("State", "state"),
        ("Province", "state"),
        ("State/Province", "state"),
        ("City", "city"),
        ("County", "county"),
        ("ZIP", "zip"),
        ("Postal Code", "zip"),
        ("Latitude", "latitude"),
        ("lat", "latitude"),
        ("Longitude", "longitude"),
        ("lon", "longitude"),
        ("lng", "longitude"),
        ("Sales", None),
        ("Profit", None),
    ],
)
def test_geo_hints(name, expected_geo):
    assert infer_fields([(name, "VARCHAR")])[0]["geo"] == expected_geo


@pytest.mark.parametrize(
    "duckdb_type,expected_type",
    [
        ("VARCHAR", "string"),
        ("DATE", "date"),
        ("TIMESTAMP", "datetime"),
        ("BOOLEAN", "boolean"),
    ],
)
def test_non_numeric_fields_are_dimensions(duckdb_type, expected_type):
    field = infer_fields([("Value", duckdb_type)])[0]
    assert field["type"] == expected_type
    assert field["role"] == "dimension"


def test_infer_fields_output_keys_values_and_order():
    fields = infer_fields(
        [
            ("Sales", "DOUBLE"),
            ("Order ID", "BIGINT"),
            ("Country", "VARCHAR"),
            ("Created At", "TIMESTAMP"),
        ]
    )

    assert fields == [
        {"name": "Sales", "type": "real", "role": "measure", "geo": None},
        {
            "name": "Order ID",
            "type": "integer",
            "role": "dimension",
            "geo": None,
        },
        {
            "name": "Country",
            "type": "string",
            "role": "dimension",
            "geo": "country",
        },
        {
            "name": "Created At",
            "type": "datetime",
            "role": "dimension",
            "geo": None,
        },
    ]
    assert all(list(field) == ["name", "type", "role", "geo"] for field in fields)


def test_numeric_latitude_is_a_measure_with_a_geo_hint():
    field = infer_fields([("Latitude", "DOUBLE")])[0]
    assert field == {
        "name": "Latitude",
        "type": "real",
        "role": "measure",
        "geo": "latitude",
    }


def test_infer_from_dataframe_pandas_dtypes_and_object_dates():
    df = pd.DataFrame(
        {
            "Sales": pd.Series([10.5, 20.0], dtype="float64"),
            "Quantity": pd.Series([1, 2], dtype="int64"),
            "Active": pd.Series([True, False], dtype="bool"),
            "Created At": pd.to_datetime(
                ["2024-01-01 10:00:00", "2024-01-02 11:30:00"]
            ),
            "Order Date": pd.Series(
                ["2024-01-01", "2024-01-02"], dtype="object"
            ),
            "Customer": pd.Series(["A", "B"], dtype="object"),
        }
    )

    fields = {field["name"]: field for field in infer_from_dataframe(df)}

    assert fields["Sales"]["type"] == "real"
    assert fields["Sales"]["role"] == "measure"
    assert fields["Quantity"]["type"] == "integer"
    assert fields["Quantity"]["role"] == "measure"
    assert fields["Active"] == {
        "name": "Active",
        "type": "boolean",
        "role": "dimension",
        "geo": None,
    }
    assert fields["Created At"]["type"] == "datetime"
    assert fields["Order Date"] == {
        "name": "Order Date",
        "type": "date",
        "role": "dimension",
        "geo": None,
    }
    assert fields["Customer"]["type"] == "string"


def test_infer_from_dataframe_nullable_pandas_dtypes():
    df = pd.DataFrame(
        {
            "Quantity": pd.Series([1, pd.NA], dtype="Int64"),
            "Ratio": pd.Series([1.5, pd.NA], dtype="Float64"),
            "Flag": pd.Series([True, pd.NA], dtype="boolean"),
        }
    )

    fields = {field["name"]: field for field in infer_from_dataframe(df)}
    assert fields["Quantity"]["type"] == "integer"
    assert fields["Ratio"]["type"] == "real"
    assert fields["Flag"]["type"] == "boolean"


def test_object_dates_ignore_null_values():
    df = pd.DataFrame(
        {
            "Order Date": pd.Series(
                [None, "2024-01-01", "2024-02-29", None], dtype="object"
            )
        }
    )
    assert infer_from_dataframe(df)[0]["type"] == "date"


def test_mixed_object_dates_and_text_remain_strings():
    df = pd.DataFrame(
        {"Value": pd.Series(["2024-01-01", "not a date"], dtype="object")}
    )
    assert infer_from_dataframe(df)[0]["type"] == "string"


def test_invalid_calendar_dates_remain_strings():
    df = pd.DataFrame({"Value": pd.Series(["2024-02-30"], dtype="object")})
    assert infer_from_dataframe(df)[0]["type"] == "string"


def test_all_null_object_column_remains_string():
    df = pd.DataFrame({"Value": pd.Series([None, None], dtype="object")})
    assert infer_from_dataframe(df)[0]["type"] == "string"


def test_object_date_detection_uses_only_first_20_non_null_values():
    values = [
        value
        for _ in range(20)
        for value in (None, "2024-01-01")
    ] + ["not a date"]
    df = pd.DataFrame({"Value": pd.Series(values, dtype="object")})
    assert infer_from_dataframe(df)[0]["type"] == "date"


def test_dataframe_inference_reuses_role_and_geo_rules():
    df = pd.DataFrame(
        {
            "Order ID": pd.Series([1, 2], dtype="int64"),
            "Latitude": pd.Series([40.0, 41.5], dtype="float64"),
            "Year": pd.Series([2023, 2024], dtype="int64"),
        }
    )

    fields = infer_from_dataframe(df)
    assert [field["name"] for field in fields] == [
        "Order ID",
        "Latitude",
        "Year",
    ]
    assert fields[0]["role"] == "dimension"
    assert fields[1]["role"] == "measure"
    assert fields[1]["geo"] == "latitude"
    assert fields[2]["role"] == "dimension"
    assert all(set(field) == {"name", "type", "role", "geo"} for field in fields)


def test_empty_dataframe_has_no_fields():
    assert infer_from_dataframe(pd.DataFrame()) == []
