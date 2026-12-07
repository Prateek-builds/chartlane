# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Mapping from driver and DB-API type names to ChartLane's result types."""

from typing import Any


CHARTLANE_TYPES = ("integer", "real", "string", "date", "datetime", "boolean")

_INTEGER_TYPES = {
    "byte",
    "tinyint",
    "smallint",
    "integer",
    "int",
    "int1",
    "int2",
    "int4",
    "int8",
    "bigint",
    "short",
    "long",
}
_REAL_TYPES = {
    "real",
    "double",
    "double precision",
    "float",
    "float4",
    "float8",
    "decimal",
    "dec",
    "numeric",
    "number",
}
_BOOLEAN_TYPES = {"bool", "boolean", "bit"}


def map_type(type_name: Any) -> str:
    """Return the ChartLane type for a driver type, defaulting to ``string``.

    Trino describes parameterized types as strings such as ``decimal(10, 2)``
    and ``timestamp(3) with time zone``. Non-string DB-API type codes are
    handled through their class name when available.
    """

    if type_name is None:
        return "string"

    if isinstance(type_name, str):
        text = type_name
    else:
        class_name = getattr(type_name, "__name__", None)
        text = class_name if class_name else str(type_name)

    value = " ".join(text.strip().lower().split())
    if not value or value in {"none", "null", "unknown"}:
        return "string"

    base = value.split("(", 1)[0].strip()
    if base in _BOOLEAN_TYPES:
        return "boolean"
    if base.startswith("timestamp") or base in {
        "datetime",
        "datetime2",
        "smalldatetime",
    }:
        return "datetime"
    if base == "date":
        return "date"
    if base in _INTEGER_TYPES:
        return "integer"
    if base in _REAL_TYPES:
        return "real"
    return "string"


def map_type_name(type_name: Any) -> str:
    """Compatibility spelling for :func:`map_type`."""

    return map_type(type_name)


def map_driver_type(type_name: Any) -> str:
    """Compatibility spelling for :func:`map_type`."""

    return map_type(type_name)


__all__ = ["CHARTLANE_TYPES", "map_type", "map_type_name", "map_driver_type"]
