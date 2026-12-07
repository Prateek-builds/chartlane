# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Type mapping between SQLAlchemy/DBAPI/Python types and ChartLane types."""
import datetime
from decimal import Decimal
from typing import Any, Optional

import sqlalchemy as sa


def _map_sqlalchemy_type(column_type: Any) -> Optional[str]:
    if column_type is None:
        return None
    if isinstance(column_type, sa.types.Boolean):
        return "BOOLEAN"
    if isinstance(column_type, sa.types.DateTime):
        return "TIMESTAMP"
    if isinstance(column_type, sa.types.Date):
        return "DATE"
    if isinstance(column_type, sa.types.Time):
        return "TIME"
    if isinstance(column_type, sa.types.Interval):
        return "INTERVAL"
    if isinstance(column_type, sa.types.BigInteger):
        return "BIGINT"
    if isinstance(column_type, sa.types.SmallInteger):
        return "SMALLINT"
    if isinstance(column_type, sa.types.Integer):
        return "INTEGER"
    if isinstance(column_type, sa.types.Float):
        return "DOUBLE"
    if isinstance(column_type, sa.types.Numeric):
        return "DOUBLE"
    if isinstance(column_type, sa.types.LargeBinary):
        return "BLOB"
    if isinstance(column_type, sa.types.String):
        return "VARCHAR"
    return _map_type_name(str(column_type))


def _map_type_name(type_name: str) -> Optional[str]:
    value = type_name.strip().upper()
    if not value:
        return None
    base = value.split("(", 1)[0].strip()

    if base in ("", "NONE", "NULL", "NULLTYPE", "UNKNOWN"):
        return None
    if "BOOL" in base or base == "BIT":
        return "BOOLEAN"
    if "TIMESTAMP" in base or "DATETIME" in base:
        return "TIMESTAMP"
    if base == "DATE" or base.startswith("DATE "):
        return "DATE"
    if base.startswith("TIME") or base == "TIMETZ":
        return "TIME"
    if base.startswith("INTERVAL"):
        return "INTERVAL"
    if base.startswith(
        ("BIGINT", "INT8", "HUGEINT", "UHUGEINT", "UBIGINT", "BIGSERIAL")
    ):
        return "BIGINT"
    if base.startswith(
        ("SMALLINT", "INT2", "TINYINT", "USMALLINT", "UTINYINT", "SMALLSERIAL")
    ):
        return "SMALLINT"
    if base.startswith(
        ("INTEGER", "INT", "INT4", "SERIAL", "MEDIUMINT", "YEAR", "UINTEGER")
    ):
        return "INTEGER"
    if base.startswith(
        ("DOUBLE", "FLOAT", "REAL", "DECIMAL", "NUMERIC", "NUMBER", "MONEY")
    ):
        return "DOUBLE"
    if "BLOB" in base or "BINARY" in base or base in ("BYTEA", "BYTES"):
        return "BLOB"
    if any(
        token in base
        for token in ("CHAR", "TEXT", "CLOB", "STRING", "JSON", "UUID", "ENUM")
    ) or base in ("SET", "XML"):
        return "VARCHAR"
    return None


def _map_python_class(type_class: type) -> Optional[str]:
    try:
        if issubclass(type_class, bool):
            return "BOOLEAN"
        if issubclass(type_class, int):
            return "INTEGER"
        if issubclass(type_class, (float, Decimal)):
            return "DOUBLE"
        if issubclass(type_class, datetime.datetime):
            return "TIMESTAMP"
        if issubclass(type_class, datetime.date):
            return "DATE"
        if issubclass(type_class, datetime.time):
            return "TIME"
        if issubclass(type_class, datetime.timedelta):
            return "INTERVAL"
        if issubclass(type_class, (bytes, bytearray, memoryview)):
            return "BLOB"
        if issubclass(type_class, str):
            return "VARCHAR"
    except TypeError:
        return None
    return None


def _map_python_value(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, bool):
        return "BOOLEAN"
    if isinstance(value, int):
        return "INTEGER"
    if isinstance(value, (float, Decimal)):
        return "DOUBLE"
    if isinstance(value, datetime.datetime):
        return "TIMESTAMP"
    if isinstance(value, datetime.date):
        return "DATE"
    if isinstance(value, datetime.time):
        return "TIME"
    if isinstance(value, datetime.timedelta):
        return "INTERVAL"
    if isinstance(value, (bytes, bytearray, memoryview)):
        return "BLOB"
    if isinstance(value, str):
        return "VARCHAR"
    return None


def _map_dbapi_type(type_code: Any, dialect: str) -> Optional[str]:
    if type_code is None:
        return None
    if isinstance(type_code, sa.types.TypeEngine):
        return _map_sqlalchemy_type(type_code)
    if isinstance(type_code, str):
        return _map_type_name(type_code)
    if isinstance(type_code, type):
        return _map_python_class(type_code)

    if isinstance(type_code, int):
        if dialect == "postgres":
            postgres_types = {
                16: "BOOLEAN",
                17: "BLOB",
                20: "BIGINT",
                21: "SMALLINT",
                23: "INTEGER",
                25: "VARCHAR",
                700: "DOUBLE",
                701: "DOUBLE",
                1042: "VARCHAR",
                1043: "VARCHAR",
                1082: "DATE",
                1083: "TIME",
                1114: "TIMESTAMP",
                1184: "TIMESTAMP",
                1266: "TIME",
                1700: "DOUBLE",
            }
            return postgres_types.get(type_code)
        if dialect == "mysql":
            mysql_types = {
                0: "DOUBLE",
                1: "SMALLINT",
                2: "SMALLINT",
                3: "INTEGER",
                4: "DOUBLE",
                5: "DOUBLE",
                7: "TIMESTAMP",
                8: "BIGINT",
                9: "INTEGER",
                10: "DATE",
                11: "TIME",
                12: "TIMESTAMP",
                13: "INTEGER",
                15: "VARCHAR",
                16: "BOOLEAN",
                245: "VARCHAR",
                246: "DOUBLE",
                247: "VARCHAR",
                248: "VARCHAR",
                249: "BLOB",
                250: "BLOB",
                251: "BLOB",
                252: "BLOB",
                253: "VARCHAR",
                254: "VARCHAR",
            }
            return mysql_types.get(type_code)
        return None

    name = getattr(type_code, "__name__", None)
    if name:
        mapped = _map_type_name(str(name))
        if mapped is not None:
            return mapped
    return _map_type_name(str(type_code))
