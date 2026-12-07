# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure SQL generation for filling data extracts."""

import math
from decimal import Decimal
from typing import Any, List, Optional, Set, Tuple


_MAX_FILTER_VALUES = 1000
_ALLOWED_AGGREGATIONS = {"SUM", "AVG", "MIN", "MAX", "COUNT"}
_NUMERIC_TYPE_MARKERS = (
    "int",
    "double",
    "float",
    "real",
    "decimal",
    "numeric",
    "bigint",
    "smallint",
    "tinyint",
    "hugeint",
)


def _quote_identifier(name: str, dialect: str) -> str:
    if dialect.lower() == "mysql":
        return "`" + name.replace("`", "``") + "`"
    return '"' + name.replace('"', '""') + '"'


def _literal(value: Any) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("Non-finite numbers cannot be used as SQL literals")
        return repr(value)
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError("Non-finite numbers cannot be used as SQL literals")
        return str(value)
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    raise ValueError("Unsupported filter value type: " + type(value).__name__)


def _name_list(value: Any, label: str) -> List[str]:
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValueError(label + " must be a list of column names")
    names = list(value)
    for name in names:
        if not isinstance(name, str):
            raise ValueError(label + " must contain only column names")
    return names


def _contains_text(value: Any) -> str:
    if isinstance(value, str):
        return value
    if value is None:
        raise ValueError("A contains filter requires a non-null first value")
    if isinstance(value, (bool, int, float, Decimal)):
        return _literal(value)
    raise ValueError("A contains filter requires a scalar first value")


def _filter_sql(spec: Any, known_fields: Set[str], dialect: str) -> str:
    if not isinstance(spec, dict):
        raise ValueError("Each filter must be an object")

    field = spec.get("field")
    if not isinstance(field, str) or field not in known_fields:
        raise ValueError("Unknown filter field: " + repr(field))

    op = spec.get("op")
    if not isinstance(op, str) or op not in ("in", "not_in", "range", "contains"):
        raise ValueError("Unsupported filter operation: " + repr(op))

    values = spec.get("values")
    if not isinstance(values, (list, tuple)):
        raise ValueError("Filter values must be a list")
    if len(values) > _MAX_FILTER_VALUES:
        raise ValueError("A filter value list cannot contain more than 1,000 values")

    identifier = _quote_identifier(field, dialect)

    if op in ("in", "not_in"):
        if not values:
            return "FALSE" if op == "in" else "TRUE"
        rendered = ", ".join(_literal(value) for value in values)
        keyword = "IN" if op == "in" else "NOT IN"
        return identifier + " " + keyword + " (" + rendered + ")"

    if op == "range":
        if len(values) != 2:
            raise ValueError("A range filter requires exactly [min, max] values")
        minimum, maximum = values
        predicates = []
        if minimum is not None:
            predicates.append(identifier + " >= " + _literal(minimum))
        if maximum is not None:
            predicates.append(identifier + " <= " + _literal(maximum))
        if not predicates:
            return "TRUE"
        if len(predicates) == 1:
            return predicates[0]
        return "(" + " AND ".join(predicates) + ")"

    if not values:
        raise ValueError("A contains filter requires a first value")

    # Escape LIKE metacharacters so the operation is a literal substring test.
    text = _contains_text(values[0])
    text = text.replace("!", "!!").replace("%", "!%").replace("_", "!_")
    pattern = _literal("%" + text + "%")
    return "LOWER(" + identifier + ") LIKE LOWER(" + pattern + ") ESCAPE '!'"


def _is_numeric_type(type_name: str) -> bool:
    normalized = str(type_name).lower()
    return any(marker in normalized for marker in _NUMERIC_TYPE_MARKERS)


def extract_sql(
    relation: str,
    columns: List[Tuple[str, str]],
    options: Optional[dict],
    dialect: str = "duckdb",
) -> str:
    """Return the SELECT statement used to populate an extract."""
    if options is None:
        return "SELECT * FROM " + relation
    if not isinstance(options, dict):
        raise ValueError("Extract options must be an object or null")
    if not options:
        return "SELECT * FROM " + relation

    column_names = [name for name, _ in columns]
    known_fields = set(column_names)

    filters = options.get("filters", [])
    if filters is None:
        filters = []
    if not isinstance(filters, (list, tuple)):
        raise ValueError("filters must be a list")
    predicates = [_filter_sql(spec, known_fields, dialect) for spec in filters]

    row_limit = options.get("rowLimit")
    if row_limit is not None:
        if isinstance(row_limit, bool) or not isinstance(row_limit, int):
            raise ValueError("rowLimit must be an integer greater than or equal to 1")
        if row_limit < 1:
            raise ValueError("rowLimit must be greater than or equal to 1")

    inner = "SELECT * FROM " + relation
    if predicates:
        inner += " WHERE " + " AND ".join(predicates)

    aggregate = options.get("aggregate")
    if aggregate is None:
        aggregate = {}
    if not isinstance(aggregate, dict):
        raise ValueError("aggregate must be an object")
    aggregate_enabled = bool(aggregate.get("enabled", False))

    hide_unused = bool(options.get("hideUnused", False))
    used_fields: List[str] = []
    used_field_set: Set[str] = set()
    visible_columns: List[str] = []

    if hide_unused:
        used_fields = _name_list(options.get("usedFields"), "usedFields")
        used_field_set = set(used_fields)
        visible_columns = [name for name in column_names if name in used_field_set]
        if not visible_columns:
            raise ValueError("hideUnused produced an empty output column list")

    if aggregate_enabled:
        dimensions = _name_list(aggregate.get("dimensions"), "aggregate.dimensions")
        for dimension in dimensions:
            if dimension not in known_fields:
                raise ValueError("Unknown aggregate dimension: " + dimension)
        dimension_set = set(dimensions)

        measures = aggregate.get("measures")
        if measures is None:
            measures = {}
        if not isinstance(measures, dict):
            raise ValueError("aggregate.measures must be an object")

        normalized_measures = {}
        for name, aggregation in measures.items():
            if not isinstance(name, str):
                raise ValueError("Measure names must be column names")
            if not isinstance(aggregation, str):
                raise ValueError("Measure aggregations must be strings")
            normalized = aggregation.strip().upper()
            if normalized not in _ALLOWED_AGGREGATIONS:
                raise ValueError("Unsupported measure aggregation: " + aggregation)
            normalized_measures[name] = normalized

        select_parts = [_quote_identifier(name, dialect) for name in dimensions]

        for name, type_name in columns:
            if name in dimension_set or not _is_numeric_type(type_name):
                continue
            if hide_unused and name not in used_field_set:
                continue
            identifier = _quote_identifier(name, dialect)
            aggregation = normalized_measures.get(name, "SUM")
            select_parts.append(
                aggregation + "(" + identifier + ") AS " + identifier
            )

        if not select_parts:
            raise ValueError("Aggregation produced an empty output column list")

        sql = (
            "SELECT "
            + ", ".join(select_parts)
            + " FROM ("
            + inner
            + ") AS _chartlane_source"
        )
        if dimensions:
            sql += " GROUP BY " + ", ".join(
                _quote_identifier(name, dialect) for name in dimensions
            )
    elif hide_unused:
        sql = (
            "SELECT "
            + ", ".join(_quote_identifier(name, dialect) for name in visible_columns)
            + " FROM ("
            + inner
            + ") AS _chartlane_source"
        )
    else:
        sql = inner

    if row_limit is not None:
        sql += " LIMIT " + str(row_limit)
    return sql
