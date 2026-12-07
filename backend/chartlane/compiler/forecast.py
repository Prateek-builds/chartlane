# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Sheet-level forecasting built on the compiler's ETS implementation."""

import calendar
import datetime as dt
import math
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union, cast

from . import forecast_ets

__all__ = ["compute_forecast"]


_Temporal = Union[dt.date, dt.datetime]
_GroupKey = Tuple[Tuple[Any, ...], Tuple[Any, ...]]

_SEASON_LENGTHS = {
    "year": None,
    "quarter": 4,
    "month": 12,
    "week": 52,
    "day": 7,
    "hour": 24,
    "minute": 60,
    "second": 60,
}
_PART_ALIASES = {"monthyear": "month", "my": "month", "monthdayyear": "day", "mdy": "day"}
_MODELS = {
    "auto": "auto",
    "additive": "AA",
    "multiplicative": "MM",
    "none": "NN",
}


def _measure_name(column: Mapping[str, Any]) -> str:
    for key in ("name", "field", "key"):
        value = column.get(key)
        if value is not None:
            return str(value)
    return ""


def _dimension_name(column: Mapping[str, Any]) -> str:
    for key in ("field", "name", "key"):
        value = column.get(key)
        if value is not None:
            return str(value)
    return ""


def _parse_temporal(value: Any, value_type: str) -> _Temporal:
    """Normalize supported input values to the axis' date or datetime type."""
    if isinstance(value, dt.datetime):
        parsed: _Temporal = value
    elif isinstance(value, dt.date):
        parsed = value
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError("empty date value")
        # Python 3.9's fromisoformat does not accept the ISO UTC designator.
        if text[-1:] in ("Z", "z"):
            text = text[:-1] + "+00:00"
        try:
            parsed = dt.datetime.fromisoformat(text)
        except ValueError:
            parsed = dt.date.fromisoformat(text)
    else:
        raise ValueError("unsupported date value")

    if value_type == "date":
        if isinstance(parsed, dt.datetime):
            return parsed.date()
        return parsed

    if isinstance(parsed, dt.datetime):
        return parsed
    return dt.datetime.combine(parsed, dt.time())


def _add_period(value: _Temporal, unit: str, steps: int) -> _Temporal:
    """Advance by calendar periods, retaining time and timezone information."""
    if unit in ("month", "quarter", "year"):
        months_per_step = {"month": 1, "quarter": 3, "year": 12}[unit]
        month_index = (
            value.year * 12
            + value.month
            - 1
            + months_per_step * steps
        )
        year, zero_based_month = divmod(month_index, 12)
        month = zero_based_month + 1
        day = min(value.day, calendar.monthrange(year, month)[1])
        return value.replace(year=year, month=month, day=day)

    if unit == "week":
        return value + dt.timedelta(days=7 * steps)
    if unit == "day":
        return value + dt.timedelta(days=steps)
    if unit == "hour":
        return value + dt.timedelta(hours=steps)
    if unit == "minute":
        return value + dt.timedelta(minutes=steps)
    if unit == "second":
        return value + dt.timedelta(seconds=steps)
    raise ValueError("unsupported forecast date part: %s" % unit)


def _complete_series(
    points: Mapping[_Temporal, float], unit: str
) -> Tuple[List[_Temporal], List[float]]:
    """Create the regular in-range series and linearly fill absent periods."""
    if not points:
        return [], []

    observed = sorted(points)
    start, end = observed[0], observed[-1]

    # Anchor every step at the first observation.  Besides avoiding rounding
    # drift, this preserves calendar behaviour such as Jan 31 -> Feb 28/29 ->
    # Mar 31 rather than allowing month-end clamping to move the day repeatedly.
    grid: List[_Temporal] = []
    step = 0
    while True:
        current = _add_period(start, unit, step)
        if current > end:
            break
        if grid and current <= grid[-1]:
            raise ValueError("the forecast date unit does not advance the axis")
        grid.append(current)
        step += 1

    # Truncated continuous dates normally all lie on the grid.  Including any
    # additional observed values avoids discarding data for mixed ISO inputs.
    xs = sorted(set(grid).union(points))
    values: List[Optional[float]] = [None] * len(xs)
    known: List[int] = []
    for index, x in enumerate(xs):
        if x in points:
            values[index] = float(points[x])
            known.append(index)

    for left, right in zip(known, known[1:]):
        distance = right - left
        if distance <= 1:
            continue
        left_y = points[xs[left]]
        right_y = points[xs[right]]
        for index in range(left + 1, right):
            fraction = float(index - left) / float(distance)
            values[index] = float(
                left_y + (right_y - left_y) * fraction
            )

    completed: List[float] = []
    for value in values:
        if value is None:
            raise ValueError("could not interpolate the forecast series")
        completed.append(float(value))
    return xs, completed


def _iso_x(value: _Temporal, value_type: str) -> str:
    if value_type == "date":
        if isinstance(value, dt.datetime):
            value = value.date()
        return value.isoformat()
    return value.isoformat()


def _group_label(key: _GroupKey) -> str:
    members = key[0] + key[1]
    if not members:
        return "all"
    return ", ".join(str(member) for member in members)


def _skip_warning(label: str) -> str:
    return "Forecast skipped for %s: needs at least 4 periods" % label


def compute_forecast(
    sheet: Mapping[str, Any],
    columns: Sequence[Mapping[str, Any]],
    rows: Sequence[Sequence[Any]],
) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Compute one forecast entry per pane (and optionally per colour).

    The input rows are never modified.  Observations are aggregated to one
    value per period before missing in-range periods are interpolated.
    """
    if "forecast" not in sheet:
        return [], []
    config = sheet.get("forecast")
    if config is None:
        return [], []

    x_index: Optional[int] = None
    for index, column in enumerate(columns):
        date_spec = column.get("date")
        if (
            column.get("shelf") in ("columns", "rows")
            and column.get("type") in ("date", "datetime")
            and column.get("discrete") is False
            and isinstance(date_spec, dict)
            and date_spec.get("mode") == "trunc"
        ):
            x_index = index
            break

    if x_index is None:
        raise ValueError(
            "Forecast needs a continuous date axis: use a date/datetime pill "
            "with discrete=False and date mode 'trunc'."
        )

    x_column = columns[x_index]
    date_spec = cast(Dict[str, Any], x_column["date"])
    unit = date_spec.get("part")
    unit = _PART_ALIASES.get(unit, unit)      # Month / Year (MY) is a month, Month / Day / Year (MDY) a day
    if unit not in _SEASON_LENGTHS:
        raise ValueError(
            "Forecast needs a continuous date axis with a supported date part."
        )
    unit = cast(str, unit)
    season_length = _SEASON_LENGTHS[unit]
    x_type = cast(str, x_column["type"])

    measure_indices = [
        index
        for index, column in enumerate(columns)
        if column.get("role") == "measure"
    ]
    if not measure_indices:
        return [], []
    measure_names = [
        _measure_name(columns[index]) for index in measure_indices
    ]
    y_index = measure_indices[0]

    raw_periods = config.get("periods")
    try:
        periods = int(raw_periods) if raw_periods not in (None, "", "auto", "automatic") else 0
    except (TypeError, ValueError):
        periods = 0
    automatic = periods < 1      # "Forecast length: Automatic" (no length / 0): about a season, shorter for short series
    ignore_last = int(config.get("ignoreLast", 0))
    interval = float(config.get("confidence", 95)) / 100.0
    per_color = bool(config.get("perColor", False))

    model_option = config.get("model", "auto")
    if not isinstance(model_option, str):
        raise ValueError("forecast model must be a string")
    model_key = model_option.strip().lower()
    if model_key not in _MODELS:
        raise ValueError("unknown forecast model: %s" % model_option)
    ets_model = _MODELS[model_key]

    pane_indices = [
        index
        for index, column in enumerate(columns)
        if index != x_index
        and column.get("shelf") in ("columns", "rows")
        and column.get("role") == "dimension"
    ]
    color_indices = [
        index
        for index, column in enumerate(columns)
        if per_color
        and column.get("shelf") == "color"
        and column.get("role") == "dimension"
    ]
    pane_names = [
        _dimension_name(columns[index]) for index in pane_indices
    ]
    # Pages is a model factor: one forecast per page value (`page` on the entry)
    page_indices = [index for index, column in enumerate(columns) if column.get("shelf") == "pages"]

    # Each period holds a list so that duplicate rows, especially colour
    # members when perColor is false, are summed before fitting.
    groups: Dict[_GroupKey, Dict[_Temporal, List[float]]] = {}

    for row in rows:
        try:
            x = _parse_temporal(row[x_index], x_type)
        except (TypeError, ValueError, OverflowError):
            continue

        pane_values = tuple(row[index] for index in pane_indices + page_indices)
        color_values = tuple(row[index] for index in color_indices)
        key = (pane_values, color_values)
        points = groups.setdefault(key, {})

        raw_y = row[y_index]
        if raw_y is None:
            continue
        try:
            y = float(raw_y)
        except (TypeError, ValueError, OverflowError):
            continue
        if not math.isfinite(y):
            continue
        points.setdefault(x, []).append(y)

    forecasts: List[Dict[str, Any]] = []
    warnings: List[str] = []

    for key, raw_points in groups.items():
        label = _group_label(key)
        try:
            points = {
                x: float(math.fsum(values))
                for x, values in raw_points.items()
            }
            xs, ys = _complete_series(points, unit)
        except (TypeError, ValueError, OverflowError):
            warnings.append(_skip_warning(label))
            continue

        if len(xs) < 4:
            warnings.append(_skip_warning(label))
            continue

        periods_here = max(1, min(season_length or 3, len(xs) // 3)) if automatic else periods
        try:
            fit = forecast_ets.forecast(
                ys,
                periods_here,
                season_length=season_length,
                interval=interval,
                model=ets_model,
                ignore_last=ignore_last,
            )
        except ValueError:
            warnings.append(_skip_warning(label))
            continue

        fit_count = len(xs) - ignore_last
        if fit_count < 1 or fit_count > len(xs):
            warnings.append(_skip_warning(label))
            continue
        last_fitted = xs[fit_count - 1]

        point_forecast = cast(Sequence[float], fit["forecast"])
        lower = cast(Sequence[float], fit["lower"])
        upper = cast(Sequence[float], fit["upper"])

        try:
            forecast_rows = []
            for horizon in range(1, periods_here + 1):
                forecast_x = _add_period(last_fitted, unit, horizon)
                forecast_rows.append(
                    {
                        "x": _iso_x(forecast_x, x_type),
                        "value": float(point_forecast[horizon - 1]),
                        "lower": float(lower[horizon - 1]),
                        "upper": float(upper[horizon - 1]),
                    }
                )
        except (TypeError, ValueError, OverflowError, IndexError):
            warnings.append(_skip_warning(label))
            continue

        mape = fit.get("mape")
        if mape is None:
            quality = "ok"
        else:
            mape_value = float(mape)
            if mape_value < 10.0:
                quality = "good"
            elif mape_value < 25.0:
                quality = "ok"
            else:
                quality = "poor"

        pane_values, color_values = key
        pane = {
            name: value
            for name, value in zip(pane_names, pane_values)
        }
        color = color_values[0] if color_values else None
        page = pane_values[len(pane_indices)] if page_indices else None

        forecasts.append(
            {
                "model": str(fit["model"]),
                "quality": quality,
                "periods": periods_here,
                "color": color,
                "pane": pane,
                "page": page,
                "rows": forecast_rows,
                "measures": list(measure_names),
            }
        )

    return forecasts, warnings
