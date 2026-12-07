# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Initialisation and filtering for additive-error ETS state-space models.

The states use the usual one-step-ahead convention: at the start of period
``t``, ``level`` and ``trend`` are the states from period ``t - 1``. Seasonal
indices supplied to :func:`ets_filter` are in observation order, with index
zero belonging to the first observation.
"""

import math
from typing import Dict, List, Mapping, Optional, Sequence, Tuple


_MIN_POSITIVE_STATE = 1e-9
_VALID_LETTERS = frozenset(("N", "A", "M"))


def _observations(y: Sequence[float]) -> List[float]:
    try:
        values = [float(value) for value in y]
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("y must be a sequence of numeric observations") from exc
    if not values:
        raise ValueError("y must contain at least one observation")
    return values


def _validate_model(n: int, trend: str, season: str, m: int) -> int:
    if trend not in _VALID_LETTERS:
        raise ValueError("trend must be one of 'N', 'A', or 'M'")
    if season not in _VALID_LETTERS:
        raise ValueError("season must be one of 'N', 'A', or 'M'")

    try:
        period = int(m)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("m must be an integer") from exc
    if period != m:
        raise ValueError("m must be an integer")
    if period < 0:
        raise ValueError("m cannot be negative")

    if season != "N":
        if period < 2:
            raise ValueError("m must be at least 2 when seasonality is used")
        if n <= period:
            raise ValueError("a seasonal model requires len(y) > m")
    return period


def _mean(values: Sequence[float]) -> float:
    return math.fsum(values) / len(values)


def _as_float(value: object, name: str) -> float:
    try:
        return float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("%s must be numeric" % name) from exc


def _linear_slope(values: Sequence[float]) -> float:
    """Least-squares slope at equally spaced times 0, 1, ..., n - 1."""
    n = len(values)
    x_mean = 0.5 * (n - 1)
    y_mean = _mean(values)
    denominator = math.fsum((i - x_mean) ** 2 for i in range(n))
    if denominator == 0.0:
        return 0.0
    numerator = math.fsum(
        (i - x_mean) * (value - y_mean) for i, value in enumerate(values)
    )
    return numerator / denominator


def _multiplicative_slope(values: Sequence[float]) -> float:
    """Estimate a per-period growth ratio from two equal-size outer halves."""
    n = len(values)
    if n < 2:
        return 1.0

    half = n // 2
    first_mean = _mean(values[:half])
    second_mean = _mean(values[n - half :])
    if first_mean == 0.0:
        return 1.0

    ratio = second_mean / first_mean
    if not math.isfinite(ratio) or ratio <= 0.0:
        return 1.0

    # For an even window the halves are adjacent. For an odd window the
    # middle point is omitted, leaving equal-size halves. In either case this
    # is the distance between their centres, and hence the number of periods
    # represented by their mean ratio.
    periods = n - half
    try:
        slope = ratio ** (1.0 / periods)
    except (OverflowError, ValueError, ZeroDivisionError):
        return 1.0
    if not math.isfinite(slope) or slope <= 0.0:
        return 1.0
    return float(slope)


def heuristic_init(
    y: Sequence[float], trend: str, season: str, m: int
) -> Dict[str, object]:
    """Construct deterministic initial ETS states from the observations.

    At most four complete seasons are used to estimate seasonal indices. The
    trend regression uses the deseasonalised values in a short initial window.

    Once a trend has been estimated, the level is moved back by one trend
    step. Thus the first ``base`` formed by :func:`ets_filter` is the first
    season's mean, or ``y[0]`` without seasonality. In particular, perfectly
    linear data have zero one-step error under additive trend.
    """
    values = _observations(y)
    period = _validate_model(len(values), trend, season, m)
    n = len(values)

    seasonal_indices: List[float] = []
    deseasonalised = list(values)

    if season == "N":
        level = values[0]
    else:
        level = _mean(values[:period])
        number_of_seasons = min(n // period, 4)
        source = values
        if trend != "N" and n >= 2 * period:
            # take the within-season trend out first, or the seasonal indices absorb it (a rising series would
            # get a rising 'season'): slope per period from the first two season means
            slope = (_mean(values[period : 2 * period]) - level) / period
            if season == "A":
                source = [value - slope * i for i, value in enumerate(values)]
            elif level != 0.0:
                ratio = slope / level
                source = [
                    value / max(1e-9, 1.0 + ratio * (i - (period - 1) / 2.0))
                    for i, value in enumerate(values)
                ]
        season_means = [
            _mean(source[k * period : (k + 1) * period])
            for k in range(number_of_seasons)
        ]

        if season == "A":
            seasonal_indices = [
                math.fsum(
                    source[k * period + j] - season_means[k]
                    for k in range(number_of_seasons)
                )
                / number_of_seasons
                for j in range(period)
            ]
            # Remove any rounding drift, and any common component left by the
            # seasonal averaging, so that the indices sum to zero up to
            # floating-point rounding.
            offset = _mean(seasonal_indices)
            seasonal_indices = [value - offset for value in seasonal_indices]
            if trend != "N":
                deseasonalised = [
                    value - seasonal_indices[i % period]
                    for i, value in enumerate(values)
                ]
        else:
            if any(mean == 0.0 for mean in season_means):
                raise ValueError(
                    "multiplicative seasonality requires non-zero season means"
                )
            seasonal_indices = [
                math.fsum(
                    source[k * period + j] / season_means[k]
                    for k in range(number_of_seasons)
                )
                / number_of_seasons
                for j in range(period)
            ]
            scale = _mean(seasonal_indices)
            if scale == 0.0 or not math.isfinite(scale):
                raise ValueError("cannot normalise multiplicative seasonal indices")
            seasonal_indices = [value / scale for value in seasonal_indices]
            if trend != "N":
                if any(value == 0.0 for value in seasonal_indices):
                    raise ValueError(
                        "cannot deseasonalise with a zero multiplicative index"
                    )
                deseasonalised = [
                    value / seasonal_indices[i % period]
                    for i, value in enumerate(values)
                ]

    trend_state: Optional[float] = None
    if trend != "N":
        window_length = min(n, 2 * period if season != "N" else 10)
        window = deseasonalised[:window_length]

        if trend == "A":
            if window_length < 3:
                trend_state = values[1] - values[0] if n > 1 else 0.0
            else:
                trend_state = _linear_slope(window)
            level -= trend_state
        else:
            trend_state = _multiplicative_slope(window)
            level /= trend_state

    return {
        "level": float(level),
        "trend": None if trend_state is None else float(trend_state),
        "season": [float(value) for value in seasonal_indices],
    }


def ets_filter(
    y: Sequence[float],
    trend: str,
    season: str,
    m: int,
    alpha: float,
    beta: Optional[float],
    gamma: Optional[float],
    init: Mapping[str, object],
) -> Tuple[List[float], float, Dict[str, object]]:
    """Run the additive-error ETS recursion and return its one-step fits.

    ``init`` is not modified. The returned seasonal state is rotated so that
    its first element applies to the next, as yet unobserved, period.
    """
    values = _observations(y)
    period = _validate_model(len(values), trend, season, m)
    n = len(values)

    alpha_value = _as_float(alpha, "alpha")
    if trend == "N":
        beta_value = 0.0
    else:
        if beta is None:
            raise ValueError("beta is required when a trend is used")
        beta_value = _as_float(beta, "beta")

    if season == "N":
        gamma_value = 0.0
    else:
        if gamma is None:
            raise ValueError("gamma is required when seasonality is used")
        gamma_value = _as_float(gamma, "gamma")

    try:
        level = _as_float(init["level"], "init['level']")
    except KeyError as exc:
        raise ValueError("init must contain a level") from exc

    trend_state: Optional[float]
    if trend == "N":
        trend_state = None
    else:
        initial_trend = init.get("trend")
        if initial_trend is None:
            raise ValueError("init must contain a trend for a trended model")
        trend_state = _as_float(initial_trend, "init['trend']")

    seasonal_state: List[float] = []
    if season != "N":
        try:
            seasonal_state = [
                float(value) for value in init["season"]  # type: ignore[index]
            ]
        except KeyError as exc:
            raise ValueError("init must contain seasonal states") from exc
        except (TypeError, ValueError, OverflowError) as exc:
            raise ValueError("init seasonal states must be numeric") from exc
        if len(seasonal_state) != period:
            raise ValueError("init must contain exactly m seasonal states")

    fitted: List[float] = []
    squared_errors: List[float] = []

    for t, observation in enumerate(values):
        old_level = level
        old_trend = trend_state

        if trend == "A":
            base = old_level + old_trend  # type: ignore[operator]
        elif trend == "M":
            base = old_level * old_trend  # type: ignore[operator]
        else:
            base = old_level

        seasonal_index = -1
        seasonal_value = 0.0
        if season == "A":
            seasonal_index = t % period
            seasonal_value = seasonal_state[seasonal_index]
            yhat = base + seasonal_value
        elif season == "M":
            seasonal_index = t % period
            seasonal_value = seasonal_state[seasonal_index]
            yhat = base * seasonal_value
        else:
            yhat = base

        error = observation - yhat
        fitted.append(float(yhat))
        squared_errors.append(error * error)

        if season == "M":
            if seasonal_value == 0.0:
                raise ValueError("a multiplicative seasonal state cannot be zero")
            scaled_error = error / seasonal_value
        else:
            scaled_error = error

        level = base + alpha_value * scaled_error

        if trend == "A":
            trend_state = old_trend + beta_value * scaled_error  # type: ignore[operator]
        elif trend == "M":
            denominator = old_level
            if season == "M":
                denominator *= seasonal_value
            if denominator == 0.0:
                raise ValueError(
                    "a multiplicative trend update requires a non-zero level"
                )
            trend_state = old_trend + beta_value * error / denominator  # type: ignore[operator]
            if not (trend_state >= _MIN_POSITIVE_STATE):
                trend_state = _MIN_POSITIVE_STATE

        if season == "A":
            seasonal_state[seasonal_index] = (
                seasonal_value + gamma_value * error
            )
        elif season == "M":
            if base == 0.0:
                raise ValueError(
                    "a multiplicative seasonal update requires a non-zero base"
                )
            new_seasonal = seasonal_value + gamma_value * error / base
            if not (new_seasonal >= _MIN_POSITIVE_STATE):
                new_seasonal = _MIN_POSITIVE_STATE
            seasonal_state[seasonal_index] = new_seasonal

    if season != "N":
        rotation = n % period
        seasonal_state = seasonal_state[rotation:] + seasonal_state[:rotation]

    state: Dict[str, object] = {
        "level": float(level),
        "trend": None if trend_state is None else float(trend_state),
        "season": [float(value) for value in seasonal_state],
    }
    return fitted, float(math.fsum(squared_errors)), state
