# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Recompute sheet totals from displayed rows (Tableau's Total Using)."""

_NUMERIC_TYPES = frozenset({
    "number", "numeric", "decimal", "integer", "int", "tinyint", "smallint",
    "bigint", "hugeint", "real", "float", "double", "double precision",
    "int8", "int16", "int32", "int64", "uint8", "uint16", "uint32",
    "uint64", "float32", "float64",
})
_MODES = ("auto", "sum", "avg", "min", "max")
_ALIASES = {"average": "avg", "mean": "avg", "minimum": "min", "maximum": "max", "automatic": "auto"}


def normalize_mode(value):
    """'avg' for 'Average', 'AVG', ...; None when the value is not a total-using mode."""
    mode = str(value or "").strip().lower()
    mode = _ALIASES.get(mode, mode)
    return mode if mode in _MODES else None


def _column_modes(mode, columns, per_measure):
    """Total-using mode of each column index: the pill's own `totalUsing`, then totals.aggregations[name or field], then the sheet-wide mode."""
    named = {str(key).casefold(): normalize_mode(value) for key, value in (per_measure or {}).items()}
    modes = {}
    for index, column in enumerate(columns):
        own = normalize_mode(column.get("totalUsing"))
        if own is None:
            own = named.get(str(column.get("name")).casefold()) or named.get(str(column.get("field")).casefold())
        modes[index] = own or mode
    return modes


def _is_recomputable_measure(column):
    """Table calculations and non-numeric measures retain their compiled totals."""
    if (column.get("tableCalc") is not None
            or column.get("table_calc") is not None
            or column.get("isTableCalc")):
        return False
    type_name = str(column.get("type", "")).split("(", 1)[0].strip().lower()
    return type_name in _NUMERIC_TYPES


def _aggregate_rows(mode, rows, column_index):
    values = [row[column_index] for row in rows if row[column_index] is not None]
    if not values:
        return None
    if mode == "sum":
        return sum(values)
    if mode == "avg":
        return sum(values) / len(values)
    if mode == "min":
        return min(values)
    return max(values)


def apply_total_aggregation(mode, columns, rows, grand, sub, per_measure=None, measure_keys=None):
    """Return new grand/subtotal lists, recomputing numeric measures when requested.

    Grand totals contain only measure values. Subtotal rows contain the dimension
    values followed by the measure values, both in their respective column order.
    """
    if mode not in _MODES:
        raise ValueError("Unknown totals aggregation mode: {!r}".format(mode))

    new_grand = [list(total_row) for total_row in grand]
    new_sub = [list(total_row) for total_row in sub]
    modes = _column_modes(mode, columns, per_measure)
    if all(value == "auto" for value in modes.values()):
        return new_grand, new_sub

    dimensions = [i for i, column in enumerate(columns)
                  if column.get("role") == "dimension"]
    measures = [i for i, column in enumerate(columns)
                if column.get("role") == "measure"
                and (measure_keys is None or column.get("key") in measure_keys)]
    recompute = {i for i in measures if _is_recomputable_measure(columns[i]) and modes[i] != "auto"}

    if new_grand:
        for position, column_index in enumerate(measures):
            if column_index in recompute:
                new_grand[0][position] = _aggregate_rows(modes[column_index], rows, column_index)

    for subtotal in new_sub:
        # The first None marks the levels below this subtotal. Values before it
        # form the dimension prefix used to select contributing displayed rows.
        prefix = []
        for value in subtotal[:len(dimensions)]:
            if value is None:
                break
            prefix.append(value)

        matching_rows = [
            row for row in rows
            if all(row[dimensions[level]] == value
                   for level, value in enumerate(prefix))
        ]
        for position, column_index in enumerate(measures):
            if column_index in recompute:
                subtotal[len(dimensions) + position] = _aggregate_rows(
                    modes[column_index], matching_rows, column_index
                )

    return new_grand, new_sub
