# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Sheet-level grouping and prediction for trend lines."""

import datetime as dt
import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

from chartlane.compiler.trend_fit import fit_trend, predict_trend

__all__ = ["compute_trend_lines"]

_MODELS = {"linear", "poly", "log", "exp", "power"}
_DATE_TYPES = {"date", "datetime"}
_POINT_COUNT = 60
_EPOCH_DATE = dt.date(1970, 1, 1)
_EPOCH_DATETIME = dt.datetime(1970, 1, 1)


def _finite_float(value: Any) -> Optional[float]:
    """Convert a value to a built-in finite float, or return None."""
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def _polynomial_degree(value: Any) -> int:
    message = "polynomial degree must be an integer from 2 through 8"
    if isinstance(value, bool):
        raise ValueError(message)
    try:
        numeric = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(message) from exc
    if not math.isfinite(numeric) or numeric != math.floor(numeric):
        raise ValueError(message)
    degree = int(numeric)
    if degree < 2 or degree > 8:
        raise ValueError(message)
    return degree


def _date_days(value: Any) -> Optional[float]:
    """Convert a date, datetime, or ISO string to days since the Unix epoch."""
    moment: Optional[dt.datetime] = None

    if isinstance(value, dt.datetime):
        moment = value
    elif isinstance(value, dt.date):
        try:
            return float((value - _EPOCH_DATE).days)
        except (OverflowError, ValueError):
            return None
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            if len(text) == 10:
                return float((dt.date.fromisoformat(text) - _EPOCH_DATE).days)
            if text.endswith(("Z", "z")):
                text = text[:-1] + "+00:00"
            moment = dt.datetime.fromisoformat(text)
        except (OverflowError, ValueError):
            return None
    else:
        return None

    if moment is None:
        return None

    try:
        if moment.tzinfo is not None:
            moment = moment.astimezone(dt.timezone.utc).replace(tzinfo=None)
        delta = moment - _EPOCH_DATETIME
        days = float(delta.total_seconds() / 86400.0)
    except (OverflowError, ValueError):
        return None
    return days if math.isfinite(days) else None


def _iso_date_from_days(days: float) -> Optional[str]:
    number = _finite_float(days)
    if number is None:
        return None

    # Interpolation at an endpoint can differ from an integral day by a few
    # ulps.  Snap that rounding noise so endpoints retain their exact date.
    nearest = round(number)
    if abs(number - nearest) <= 1.0e-7:
        number = float(nearest)

    try:
        moment = _EPOCH_DATETIME + dt.timedelta(days=number)
        return moment.date().isoformat()
    except (OverflowError, ValueError):
        return None


def _member_text(value: Any) -> str:
    if isinstance(value, (dt.date, dt.datetime)):
        return value.isoformat()
    return str(value)


def _find_y_column(
    columns: Sequence[Dict[str, Any]],
    field_pill: Any,
) -> int:
    field_name: Any = None
    if isinstance(field_pill, dict):
        field_name = field_pill.get("field")
    elif isinstance(field_pill, str):
        field_name = field_pill

    if field_name is not None:
        for index, column in enumerate(columns):
            if column.get("field") == field_name:
                return index
        raise ValueError(
            "Trend line field {!r} is not present in the result".format(field_name)
        )

    for index, column in enumerate(columns):
        if column.get("shelf") == "rows" and column.get("role") == "measure":
            return index
    for index, column in enumerate(columns):
        if column.get("role") == "measure":
            return index
    raise ValueError("Trend lines need a measure y axis")


def _find_x_column(columns: Sequence[Dict[str, Any]], y_index: int) -> int:
    for index, column in enumerate(columns):
        if index == y_index or column.get("shelf") != "columns":
            continue
        if bool(column.get("discrete")):
            continue
        if (
            column.get("role") == "measure"
            or column.get("type") in _DATE_TYPES
        ):
            return index
    raise ValueError("Trend lines need a continuous x axis")


def _prediction_grid(minimum: float, maximum: float) -> List[float]:
    minimum = float(minimum)
    maximum = float(maximum)
    if minimum == maximum:
        return [minimum for _ in range(_POINT_COUNT)]

    values = [
        float(minimum + (maximum - minimum) * (index / float(_POINT_COUNT - 1)))
        for index in range(_POINT_COUNT)
    ]
    values[0] = minimum
    values[-1] = maximum
    return values


def compute_trend_lines(
    sheet: Dict[str, Any],
    columns: Sequence[Dict[str, Any]],
    rows: Sequence[Sequence[Any]],
) -> List[Dict[str, Any]]:
    """Compile the sheet's trend-line specifications against result rows.

    Every specification is validated before any group is fitted.  Consequently
    an invalid model or polynomial degree is never mistaken for an unfittable
    data group and silently discarded.
    """
    raw_specs = sheet.get("trendLines") or []
    validated: List[Tuple[Dict[str, Any], str, int]] = []

    for spec in raw_specs:
        model = spec.get("model", "linear")
        if not isinstance(model, str) or model not in _MODELS:
            raise ValueError(
                "model must be one of 'linear', 'poly', 'log', 'exp', or 'power'"
            )

        if model == "poly":
            degree = (
                _polynomial_degree(spec["degree"])
                if "degree" in spec
                else 2
            )
        else:
            # fit_trend ignores this value for non-polynomial models.
            degree = 2
        validated.append((spec, model, degree))

    if not validated:
        return []

    column_list = list(columns)
    row_list = list(rows)
    lines: List[Dict[str, Any]] = []

    for spec, model, degree in validated:
        confidence = bool(spec.get("confidence", False))
        per_color = bool(spec.get("perColor", False))
        force_zero = bool(spec.get("forceZero", False))

        y_index = _find_y_column(column_list, spec.get("field"))
        x_index = _find_x_column(column_list, y_index)
        x_column = column_list[x_index]
        date_axis = x_column.get("type") in _DATE_TYPES

        pane_indices = [
            index
            for index, column in enumerate(column_list)
            if index != x_index
            and column.get("role") == "dimension"
            and column.get("shelf") in ("rows", "columns")
        ]
        # Pages is a model factor: one fit per page value (`page` on the line; the pages column is on every row)
        page_indices = [index for index, column in enumerate(column_list) if column.get("shelf") == "pages"]
        color_indices = [
            index
            for index, column in enumerate(column_list)
            if per_color
            and column.get("role") == "dimension"
            and column.get("shelf") == "color"
        ]

        groups: Dict[
            Tuple[Tuple[Any, ...], Tuple[Any, ...]], Dict[str, Any]
        ] = {}

        for row in row_list:
            pane_values = tuple(row[index] for index in pane_indices + page_indices)
            color_values = tuple(row[index] for index in color_indices)
            key = (pane_values, color_values)

            group = groups.get(key)
            if group is None:
                pane = {
                    column_list[index]["field"]: value
                    for index, value in zip(pane_indices, pane_values)
                }
                color = (
                    " / ".join(_member_text(value) for value in color_values)
                    if color_indices
                    else None
                )
                group = {"pane": pane, "color": color, "xs": [], "ys": [],
                         "page": pane_values[len(pane_indices)] if page_indices else None}
                groups[key] = group

            if x_index >= len(row) or y_index >= len(row):
                continue

            raw_x = row[x_index]
            raw_y = row[y_index]
            x_value = _date_days(raw_x) if date_axis else _finite_float(raw_x)
            y_value = _finite_float(raw_y)
            if x_value is None or y_value is None:
                continue

            group["xs"].append(float(x_value))
            group["ys"].append(float(y_value))

        for group in groups.values():
            xs = group["xs"]
            ys = group["ys"]
            if not xs:
                continue

            try:
                fitted = fit_trend(
                    xs,
                    ys,
                    model,
                    degree=degree,
                    force_zero_intercept=force_zero,
                    confidence=0.95 if confidence else None,
                )
            except ValueError:
                # Specification errors were validated above.  Remaining fit
                # errors describe this group's data or its available rank.
                continue

            grid = _prediction_grid(min(xs), max(xs))
            predictions = predict_trend(
                fitted,
                grid,
                confidence=0.95 if confidence else None,
            )

            points: List[Dict[str, Any]] = []
            for x_value, prediction in zip(grid, predictions):
                yhat, lower, upper = prediction
                point: Dict[str, Any] = {
                    "x": (
                        _iso_date_from_days(x_value)
                        if date_axis
                        else _finite_float(x_value)
                    ),
                    "y": _finite_float(yhat),
                }
                if confidence:
                    point["lower"] = _finite_float(lower)
                    point["upper"] = _finite_float(upper)
                points.append(point)

            lines.append(
                {
                    "id": spec.get("id"),
                    "model": model,
                    "degree": degree if model == "poly" else None,
                    "color": group["color"],
                    "pane": group["pane"],
                    "page": group["page"],
                    "points": points,
                    "equation": fitted["equation"],
                    "r2": _finite_float(fitted["r2"]),
                    "pValue": _finite_float(fitted["pValue"]),
                    "sse": _finite_float(fitted["sse"]),
                    "observations": len(xs),
                    "coefficients": [
                        _finite_float(value) for value in fitted["coefficients"]
                    ],
                    "fit": {
                        "rmse": _finite_float(fitted["rmse"]),
                        "adjR2": _finite_float(fitted["adjR2"]),
                        "mse": _finite_float(fitted["mse"]),
                        "df": int(fitted["df"]),
                        "stdErrors": [
                            _finite_float(value)
                            for value in fitted["stdErrors"]
                        ],
                        "pValues": [
                            _finite_float(value)
                            for value in fitted["pValues"]
                        ],
                    },
                }
            )

    return lines
