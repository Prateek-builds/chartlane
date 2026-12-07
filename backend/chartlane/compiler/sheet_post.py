# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Post-processing helpers for compiled sheet results."""

import datetime
import decimal
import math
import numbers
from typing import Any, List, Sequence, Tuple

from .errors import FormulaError


def _execute_sql(engine: Any, sql: str, description: str) -> Tuple[List[Any], List[list]]:
    """Execute SQL and normalize driver-specific failures and row containers."""
    try:
        columns, rows = engine.execute(sql)
    except FormulaError:
        raise
    except Exception as exc:
        from .dialects.parity import UnsupportedForDialect

        if isinstance(exc, UnsupportedForDialect):
            raise       # "this database cannot do that exactly": keep the type so callers can tell it from a failure
        raise ValueError("{} failed: {}".format(description, exc)) from exc
    return list(columns), [list(row) for row in rows]


def _coerce_booleans(columns: List[dict], rows: List[list]) -> None:
    """Databases without a boolean type (MySQL, Exasol on some paths) answer 1/0: a boolean column is always True/False/None."""
    positions = [i for i, column in enumerate(columns) if column.get("type") == "boolean"]
    for row in rows:
        for i in positions:
            value = row[i]
            if value is None or isinstance(value, bool):
                continue
            if isinstance(value, (int, float)) and value in (0, 1):
                row[i] = bool(value)
            elif isinstance(value, str) and value.strip().lower() in ("true", "false", "1", "0"):
                row[i] = value.strip().lower() in ("true", "1")


def _split_table_calc_filters(workbook, sheet, engine, parameter_values, viewer):
    """Filters on table-calc pills cannot run in SQL: they hide rows AFTER the calculation (Tableau's last stage)."""
    filters = list(sheet.get("filters") or [])
    if not filters:
        return sheet, []
    from .pills import build_pill
    from .sheet_model import make_ctx

    ctx = make_ctx(workbook, sheet, engine, parameter_values, viewer)
    sql_filters, post_filters = [], []
    for flt in filters:
        field = flt.get("field")
        kind = None
        if isinstance(field, dict) and field.get("field"):
            try:
                kind = build_pill(field, "filter", ctx).kind
            except FormulaError:
                kind = None
        (post_filters if kind == "tablecalc" else sql_filters).append(flt)
    if not post_filters:
        return sheet, []
    return dict(sheet, filters=sql_filters), post_filters


def _post_filter_rows(post_filters, columns, rows):
    """Apply range/categorical filters on table-calc columns to the finished rows."""
    for flt in post_filters:
        pill = flt["field"]
        candidates = [
            index for index, column in enumerate(columns)
            if column.get("field") == pill.get("field") and column.get("role") == "measure"
        ]
        if not candidates:
            raise FormulaError("A filter on the table calculation [{}] needs that calculation in the view".format(pill.get("field")), 0)
        index = candidates[0]
        kind = str(flt.get("kind") or "").lower()
        if kind == "range":
            low, high = flt.get("min"), flt.get("max")

            def keep(value, low=low, high=high):
                if value is None:
                    return bool(flt.get("includeNull"))
                return (low is None or value >= low) and (high is None or value <= high)
        elif kind == "categorical":
            values, exclude = list(flt.get("values") or []), bool(flt.get("exclude", False))

            def keep(value, values=values, exclude=exclude):
                return (value in values) != exclude
        else:
            raise FormulaError("Unsupported filter kind '{}' on a table calculation".format(kind), 0)
        rows = [row for row in rows if keep(row[index])]
    return rows


def _sort_rows(
    rows: List[list],
    keys: Sequence[str],
    columns: Sequence[dict],
    sort_after: Sequence[Tuple[str, bool]],
) -> None:
    """Apply stable result-layer sorts; NULL is the lowest value (first ascending, last descending), as in Tableau."""
    key_indexes = {key: index for index, key in enumerate(keys)}

    # Stable sorts applied in reverse order produce the requested multi-key ordering.
    for sort_key, descending in reversed(list(sort_after or [])):
        index = key_indexes.get(sort_key)
        if index is None:
            matches = [
                position
                for position, column in enumerate(columns)
                if sort_key in (column.get("field"), column.get("name"))
            ]
            if len(matches) == 1:
                index = matches[0]
        if index is None:
            raise ValueError(
                "Result-layer sort column '{}' is not present in the sheet result".format(
                    sort_key
                )
            )

        non_null = [row for row in rows if row[index] is not None]
        null_rows = [row for row in rows if row[index] is None]
        try:
            non_null.sort(key=lambda row: row[index], reverse=bool(descending))
        except TypeError:
            # A malformed or heterogeneous extract should still have deterministic ordering.
            non_null.sort(key=lambda row: str(row[index]), reverse=bool(descending))
        rows[:] = (null_rows + non_null) if not descending else (non_null + null_rows)


def _pill_shelf(sheet: dict, field: str, default: str) -> str:
    """Find the shelf on which a Measure Names/Values placeholder pill resides."""
    for shelf in ("columns", "rows"):
        for pill in sheet.get(shelf) or []:
            if isinstance(pill, dict) and pill.get("field") == field:
                return shelf

    marks = sheet.get("marks") or {}
    for shelf in ("color", "size", "shape", "angle", "label", "detail", "path", "tooltip"):
        value = marks.get(shelf)
        pills = value if isinstance(value, list) else [value]
        for pill in pills:
            if isinstance(pill, dict) and pill.get("field") == field:
                return shelf
    return default


def _unpivot_measure_values(
    compiled: Any,
    sheet: dict,
    columns: List[dict],
    keys: List[str],
    rows: List[list],
) -> Tuple[List[dict], List[list], List[str]]:
    """Convert wide Measure Values columns into Measure Names/Values long rows."""
    mv = compiled.mv or {}
    raw_measure_keys = mv.get("keys")
    if raw_measure_keys is None:
        raw_measure_keys = mv.get("measure_keys")
    if raw_measure_keys is None:
        raw_measure_keys = [
            column["key"]
            for column in columns
            if column.get("shelf") == "measure_values"
        ]
    if not raw_measure_keys:
        raw_measure_keys = list(compiled.measure_keys)

    measure_keys = list(raw_measure_keys)
    names = list(mv.get("names") or compiled.measure_names)
    if not measure_keys:
        raise ValueError("Measure Values plan does not list any measure columns")
    if len(measure_keys) != len(names):
        raise ValueError(
            "Measure Values plan has {} columns but {} names".format(
                len(measure_keys), len(names)
            )
        )

    key_indexes = {key: index for index, key in enumerate(keys)}
    missing = [key for key in measure_keys if key not in key_indexes]
    if missing:
        raise ValueError(
            "Measure Values columns are missing from the result: {}".format(
                ", ".join(str(key) for key in missing)
            )
        )

    measure_key_set = set(measure_keys)
    keep_indexes = [
        index for index, key in enumerate(keys) if key not in measure_key_set
    ]
    measure_indexes = [key_indexes[key] for key in measure_keys]
    long_columns = [columns[index] for index in keep_indexes]

    name_shelf = (
        mv.get("name_shelf")
        or mv.get("names_shelf")
        or _pill_shelf(sheet, ":Measure Names", "columns")
    )
    value_shelf = (
        mv.get("value_shelf")
        or mv.get("values_shelf")
        or _pill_shelf(sheet, ":Measure Values", "measure_values")
    )
    name_key = mv.get("name_key") or mv.get("mn_key") or ":Measure Names"
    value_key = mv.get("value_key") or mv.get("mv_key") or ":Measure Values"

    long_columns.append(
        {
            "key": name_key,
            "name": "Measure Names",
            "field": ":Measure Names",
            "shelf": name_shelf,
            "type": "string",
            "role": "dimension",
            "discrete": True,
            "agg": "NONE",
        }
    )
    long_columns.append(
        {
            "key": value_key,
            "name": "Measure Values",
            "field": ":Measure Values",
            "shelf": value_shelf,
            "type": "real",
            "role": "measure",
            "discrete": False,
            "agg": "NONE",
        }
    )

    long_rows: List[list] = []
    for row in rows:
        prefix = [row[index] for index in keep_indexes]
        for name, measure_index in zip(names, measure_indexes):
            long_rows.append(prefix + [name, row[measure_index]])
    return long_columns, long_rows, names


def totals_in_column_order(columns, dim_keys, measure_keys, grand, sub):
    """Grand and subtotal rows laid out exactly like result.columns (the same width and positions as a detail row).

    The compiled totals are compact (grand: the plain measures; sub: the dimensions, then the measures). Every value moves
    to the position of its own column; the rolled-up dimensions and the columns a total does not have (table calculations,
    other measures) are None."""
    index = {column.get("key"): position for position, column in enumerate(columns)}
    width = len(columns)

    def place(row, keys):
        out = [None] * width
        for key, value in zip(keys, row):
            if key in index:
                out[index[key]] = value
        return out

    new_grand = [place(row, list(measure_keys)) for row in grand]
    new_sub = [place(row, list(dim_keys) + list(measure_keys)) for row in sub]
    return new_grand, new_sub


def _normalize_subtotal_row(
    row: Sequence[Any],
    level: int,
    dimension_count: int,
    measure_count: int,
) -> list:
    """Pad a compact subtotal row with NULLs for its ungrouped dimensions.

    Subtotal SQL selects only the first ``level`` dimensions followed by the
    measures. The API representation retains every dimension position, using
    None for dimensions outside that subtotal's grouping prefix. Accept an
    already-padded row as well so engines and compiler revisions can return
    either representation.
    """
    values = list(row)
    full_width = dimension_count + measure_count
    compact_width = level + measure_count

    if len(values) == full_width:
        return values
    if len(values) == compact_width:
        return (
            values[:level]
            + [None] * (dimension_count - level)
            + values[level:]
        )
    raise ValueError(
        "Subtotal SQL row has {} values; expected {} compact values or {} "
        "padded values".format(len(values), compact_width, full_width)
    )


def _json_safe(value: Any) -> Any:
    """Convert DuckDB/Python scalar values to values accepted by strict JSON encoders."""
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, datetime.datetime):
        return value.isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    if isinstance(value, decimal.Decimal):
        value = float(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, numbers.Integral):
        return int(value)
    if isinstance(value, numbers.Real):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    return value


def _json_safe_rows(rows: Sequence[Sequence[Any]]) -> List[list]:
    return [[_json_safe(value) for value in row] for row in rows]


def _attach_field_aliases(workbook: dict, sheet: dict, columns: List[dict]) -> None:
    """Attach display-only data-source aliases without changing result row values."""
    datasource = None
    for candidate in workbook.get("datasources") or []:
        if candidate.get("id") == sheet.get("datasource"):
            datasource = candidate
            break
    if datasource is None:
        return

    fields = datasource.get("fields") or {}
    for column in columns:
        if column.get("role") != "dimension":
            continue
        metadata = fields.get(column.get("field")) or {}
        aliases = metadata.get("aliases") or {}
        if aliases:
            column["alias"] = {
                str(raw): display for raw, display in aliases.items()
            }
