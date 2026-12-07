# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Infer ChartLane field types, analytical roles, and geographic hints."""

import re
from datetime import date, datetime
from typing import List, Tuple

import pandas as pd


_DIMENSION_SUFFIXES = (
    "id",
    "key",
    "code",
    "zip",
    "postalcode",
    "year",
    "number",
)
_ISO_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def type_of(duckdb_type: str) -> str:
    """Convert a DuckDB type name to a ChartLane field type."""
    normalized = duckdb_type.strip().upper()
    base_type = normalized.split("(", 1)[0].strip()

    if base_type in ("DECIMAL", "DOUBLE", "FLOAT"):
        return "real"
    if base_type in ("BIGINT", "INTEGER", "HUGEINT"):
        return "integer"
    if normalized.startswith("TIMESTAMP"):
        return "datetime"
    if normalized == "DATE":
        return "date"
    if normalized == "BOOLEAN":
        return "boolean"
    return "string"


def _normalize_name(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", name.lower())


def _role_of(normalized_name: str, field_type: str) -> str:
    if field_type not in ("integer", "real"):
        return "dimension"
    if normalized_name in ("id", "rank"):
        return "dimension"
    if normalized_name.endswith(_DIMENSION_SUFFIXES):
        return "dimension"
    return "measure"


def _geo_of(normalized_name: str):
    if "country" in normalized_name:
        return "country"
    if "state" in normalized_name or "province" in normalized_name:
        return "state"
    if "city" in normalized_name:
        return "city"
    if "county" in normalized_name:
        return "county"
    if "zip" in normalized_name or "postal" in normalized_name:
        return "zip"
    if "latitude" in normalized_name or "lat" in normalized_name:
        return "latitude"
    if (
        "longitude" in normalized_name
        or "lon" in normalized_name
        or "lng" in normalized_name
    ):
        return "longitude"
    return None


def infer_fields(columns: List[Tuple[str, str]]) -> List[dict]:
    """Infer API field metadata from ``(name, DuckDB type)`` pairs."""
    fields = []
    for name, duckdb_type in columns:
        field_name = str(name)
        normalized_name = _normalize_name(field_name)
        field_type = type_of(duckdb_type)
        fields.append(
            {
                "name": field_name,
                "type": field_type,
                "role": _role_of(normalized_name, field_type),
                "geo": _geo_of(normalized_name),
            }
        )
    return fields


def _looks_like_iso_date(value) -> bool:
    if isinstance(value, datetime):
        return False
    if isinstance(value, date):
        text = value.isoformat()
    elif isinstance(value, str):
        text = value.strip()
    else:
        return False

    if _ISO_DATE_PATTERN.fullmatch(text) is None:
        return False
    try:
        date.fromisoformat(text)
    except ValueError:
        return False
    return True


def _object_column_looks_like_dates(series: pd.Series) -> bool:
    sample = series.dropna().head(20)
    if sample.empty:
        return False
    return all(_looks_like_iso_date(value) for value in sample.tolist())


def _duckdb_type_for_series(series: pd.Series) -> str:
    dtype = series.dtype
    if pd.api.types.is_bool_dtype(dtype):
        return "BOOLEAN"
    if pd.api.types.is_integer_dtype(dtype):
        return "BIGINT"
    if pd.api.types.is_float_dtype(dtype):
        return "DOUBLE"
    if pd.api.types.is_datetime64_any_dtype(dtype):
        return "TIMESTAMP"
    if pd.api.types.is_object_dtype(dtype) and _object_column_looks_like_dates(
        series
    ):
        return "DATE"
    return "VARCHAR"


def infer_from_dataframe(df: pd.DataFrame) -> List[dict]:
    """Infer field metadata from pandas dtypes and object-column samples."""
    columns = []
    for index in range(len(df.columns)):
        series = df.iloc[:, index]
        columns.append((str(df.columns[index]), _duckdb_type_for_series(series)))
    return infer_fields(columns)


__all__ = ["infer_fields", "infer_from_dataframe", "type_of"]
