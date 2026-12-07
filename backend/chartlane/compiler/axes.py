# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Resolve measure-axis ranges from a compiled sheet query result."""

import math

_SHELVES = ("rows", "columns")
_ZERO_BASED_MARKS = {"bar", "area"}


def _is_number(value):
    """Return whether value is usable numeric data (booleans are not measures)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return not isinstance(value, float) or math.isfinite(value)


def _data_range(rows, indices, log_scale):
    values = []
    for row in rows:
        for index in indices:
            if index < len(row) and _is_number(row[index]):
                values.append(row[index])

    if log_scale:
        # Non-positive values cannot be plotted on a log axis.  In particular,
        # using zero for a bar/area baseline would produce an invalid domain.
        values = [value for value in values if value > 0]

    if not values:
        return None, None
    return min(values), max(values)


def resolve_axes(axes, columns, rows, mark_type="automatic") -> dict:
    """Resolve axis domains without changing the supplied result or sheet spec.

    Shelf axes cover every measure on their shelf.  A named axis covers its
    measure, or all measures on that measure's shelf when synchronised (the
    dual-axis case).  Synchronising a shelf axis therefore uses the same union
    of shelf measures; it does not combine the independent row and column axes.
    """
    columns = list(columns or [])
    rows = list(rows or [])
    measures_by_shelf = {
        shelf: [
            index
            for index, column in enumerate(columns)
            if column.get("shelf") == shelf
            and column.get("role") == "measure"
        ]
        for shelf in _SHELVES
    }

    resolved = {}
    for key, raw_spec in (axes or {}).items():
        spec = raw_spec or {}
        synchronized = bool(spec.get("synchronize", False))

        if key in measures_by_shelf:
            indices = list(measures_by_shelf[key])
        else:
            indices = [
                index
                for index, column in enumerate(columns)
                if column.get("role") == "measure"
                and column.get("name") == key
            ][:1]
            if indices and synchronized:
                shelf = columns[indices[0]].get("shelf")
                if shelf in measures_by_shelf:
                    indices = list(measures_by_shelf[shelf])

        # Unknown names, dimensions, and shelves without measures are not axes.
        if not indices:
            continue

        log_scale = spec.get("scale", "linear") == "log"
        data_min, data_max = _data_range(rows, indices, log_scale)
        fixed = spec.get("range", "auto") == "fixed"

        if fixed:
            minimum = spec.get("min")
            maximum = spec.get("max")
            if minimum is None:
                minimum = data_min
            if maximum is None:
                maximum = data_max
        else:
            minimum, maximum = data_min, data_max
            if (
                not log_scale
                and mark_type in _ZERO_BASED_MARKS
                and data_min is not None
            ):
                minimum = min(minimum, 0)
                maximum = max(maximum, 0)

        resolved[key] = {
            "min": minimum,
            "max": maximum,
            "measures": [columns[index]["name"] for index in indices],
            "synchronized": synchronized,
            "fixed": fixed,
        }

    return resolved
