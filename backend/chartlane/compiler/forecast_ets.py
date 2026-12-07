# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Exponential-smoothing forecasts with automatic ETS model selection.

All models use additive errors.  Initial states are deterministic, smoothing
parameters are estimated by bounded Nelder--Mead optimisation, and candidate
models are compared using the small-sample corrected AIC.
"""

import math
import operator
from typing import Dict, List, Mapping, NamedTuple, Optional, Sequence, Tuple

from .ets_core import ets_filter, heuristic_init
from .ets_intervals import forecast_sd
from .nelder_mead import minimize
from .stats_dist import norm_ppf

__all__ = ["forecast"]


_VALID_COMPONENTS = frozenset(("N", "A", "M"))
_STARTING_POINTS = (
    (0.3, 0.1, 0.1),
    (0.7, 0.05, 0.3),
    (0.1, 0.01, 0.01),
)


class _Fit(NamedTuple):
    trend: str
    season: str
    parameters: Tuple[float, ...]
    init: Mapping[str, object]
    sse: float
    k: int
    k_params: int
    aic: float
    aicc: float


def _integer(value: object, name: str) -> int:
    """Return an integer, accepting integer-valued floats and NumPy integers."""
    try:
        return operator.index(value)  # type: ignore[arg-type]
    except (TypeError, ValueError, OverflowError):
        pass

    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("%s must be an integer" % name) from exc
    if not math.isfinite(number) or not number.is_integer():
        raise ValueError("%s must be an integer" % name)
    return int(number)


def _observations(y: Sequence[float]) -> List[float]:
    try:
        values = [float(value) for value in y]
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("y must be a sequence of numeric observations") from exc
    if any(not math.isfinite(value) for value in values):
        raise ValueError("y must contain only finite observations")
    return values


def _unpack_parameters(
    point: Sequence[float], trend: str, season: str
) -> Tuple[float, Optional[float], Optional[float]]:
    alpha = float(point[0])
    index = 1

    beta: Optional[float] = None
    if trend != "N":
        beta = float(point[index])
        index += 1

    gamma: Optional[float] = None
    if season != "N":
        gamma = float(point[index])

    return alpha, beta, gamma


def _fit_candidate(
    values: Sequence[float], trend: str, season: str, m: int
) -> Optional[
    Tuple[Tuple[float, ...], float, Mapping[str, object]]
]:
    """Optimise one model, returning None if it has no finite solution."""
    try:
        init = heuristic_init(values, trend, season, m)
    except (ArithmeticError, ValueError):
        return None

    def objective(point: Sequence[float]) -> float:
        alpha, beta, gamma = _unpack_parameters(point, trend, season)
        try:
            _, sse, _ = ets_filter(
                values,
                trend,
                season,
                m,
                alpha,
                beta,
                gamma,
                init,
            )
        except (ArithmeticError, ValueError):
            return float("inf")

        if not math.isfinite(sse) or sse < 0.0:
            return float("inf")
        return float(sse)

    best_parameters: Optional[Tuple[float, ...]] = None
    best_sse = float("inf")

    for full_start in _STARTING_POINTS:
        # Parameter order is alpha, beta when present, then gamma when present.
        start = [full_start[0]]
        if trend != "N":
            start.append(full_start[1])
        if season != "N":
            start.append(full_start[2])

        coordinates, value = minimize(
            objective,
            start,
            [(0.0, 1.0)] * len(start),
        )
        if math.isfinite(value) and value < best_sse:
            best_parameters = tuple(float(value) for value in coordinates)
            best_sse = float(value)

    if best_parameters is None:
        return None
    return best_parameters, best_sse, init


def forecast(
    y: Sequence[float],
    periods: int,
    season_length: Optional[int] = None,
    interval: float = 0.95,
    model: str = "auto",
    ignore_last: int = 0,
) -> Dict[str, object]:
    """Fit an additive-error ETS model and forecast ``periods`` observations.

    ``model='auto'`` considers every permitted trend/season combination.  A
    two-letter model specifies ``(trend, season)``; a three-letter model
    specifies ``(error, trend, season)`` and its error letter must be ``'A'``.

    When ``ignore_last`` is positive, that many trailing observations are
    excluded from fitting, and the forecast begins immediately after the
    retained observations.  Fitted values and quality metrics describe only
    the retained observations.
    """
    horizon = _integer(periods, "periods")
    if horizon < 1:
        raise ValueError("periods must be at least 1")

    ignored = _integer(ignore_last, "ignore_last")
    if ignored < 0:
        raise ValueError("ignore_last must be non-negative")

    if season_length is None:
        m = 0
    else:
        m = _integer(season_length, "season_length")
        if m < 0:
            raise ValueError("season_length must be non-negative")

    try:
        interval_value = float(interval)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("interval must be a number strictly between 0 and 1") from exc
    if (
        not math.isfinite(interval_value)
        or interval_value <= 0.0
        or interval_value >= 1.0
    ):
        raise ValueError("interval must be strictly between 0 and 1")

    try:
        z_value = float(norm_ppf(0.5 + 0.5 * interval_value))
    except ValueError as exc:
        raise ValueError("interval is too close to 1 for a finite quantile") from exc

    values = _observations(y)
    fit_count = len(values) - ignored
    if fit_count < 4:
        raise ValueError("at least 4 observations are required after ignore_last")
    values = values[:fit_count]
    n = len(values)

    seasonal_allowed = m >= 2 and n >= 2 * m
    strictly_positive = all(value > 0.0 for value in values)

    if not isinstance(model, str):
        raise ValueError("model must be 'auto' or a two- or three-letter ETS model")

    model_name = model.strip()
    candidates: List[Tuple[str, str]]

    if model_name.lower() == "auto":
        trends = ["N", "A"]
        if strictly_positive:
            trends.append("M")

        seasons = ["N"]
        if seasonal_allowed:
            seasons.append("A")
            if strictly_positive:
                seasons.append("M")

        candidates = [
            (trend, season) for trend in trends for season in seasons
        ]
    else:
        letters = model_name.upper()
        if len(letters) == 2:
            trend, season = letters[0], letters[1]
        elif len(letters) == 3:
            if letters[0] != "A":
                raise ValueError("the ETS error component must be 'A'")
            trend, season = letters[1], letters[2]
        else:
            raise ValueError(
                "model must be 'auto' or contain two or three ETS letters"
            )

        if trend not in _VALID_COMPONENTS or season not in _VALID_COMPONENTS:
            raise ValueError("trend and season components must be 'N', 'A', or 'M'")
        if season != "N" and not seasonal_allowed:
            raise ValueError(
                "a seasonal model requires season_length >= 2 and at least "
                "two complete seasons"
            )
        if (trend == "M" or season == "M") and not strictly_positive:
            raise ValueError(
                "multiplicative components require strictly positive observations"
            )
        candidates = [(trend, season)]

    best: Optional[_Fit] = None

    for trend, season in candidates:
        k_params = 1 + int(trend != "N") + int(season != "N")
        initial_states = (
            1 + int(trend != "N") + (m if season != "N" else 0)
        )
        # In addition to the smoothing parameters, count sigma and the initial
        # states in the information-criterion parameter count.
        k = k_params + 1 + initial_states
        if k >= n - 1:
            continue

        fitted_candidate = _fit_candidate(values, trend, season, m)
        if fitted_candidate is None:
            continue
        parameters, sse, init = fitted_candidate

        aic = n * math.log(max(sse, 1.0e-12) / n) + 2.0 * k
        aicc = aic + 2.0 * k * (k + 1) / float(n - k - 1)
        if not math.isfinite(aicc):
            continue

        candidate = _Fit(
            trend=trend,
            season=season,
            parameters=parameters,
            init=init,
            sse=sse,
            k=k,
            k_params=k_params,
            aic=float(aic),
            aicc=float(aicc),
        )
        if best is None or candidate.aicc < best.aicc:
            best = candidate

    if best is None:
        raise ValueError(
            "no ETS candidate has a finite fit and a defined corrected AIC"
        )

    alpha, beta, gamma = _unpack_parameters(
        best.parameters, best.trend, best.season
    )
    fitted, sse, state = ets_filter(
        values,
        best.trend,
        best.season,
        m,
        alpha,
        beta,
        gamma,
        best.init,
    )
    fitted = [float(value) for value in fitted]
    sse = float(sse)

    level = float(state["level"])
    trend_value = 0.0
    if best.trend != "N":
        raw_trend = state["trend"]
        if raw_trend is None:
            raise ValueError("the fitted trended model has no trend state")
        trend_value = float(raw_trend)
    seasonal_state = [float(value) for value in state["season"]]  # type: ignore[union-attr]

    point_forecast: List[float] = []
    running_base = level

    for h in range(1, horizon + 1):
        if best.trend == "A":
            base = level + h * trend_value
        elif best.trend == "M":
            # The state at the end of filtering is l.  Successive forecast
            # bases are l*b, l*b**2, ... without further error updates.
            running_base *= trend_value
            base = running_base
        else:
            base = level

        if best.season == "A":
            value = base + seasonal_state[(h - 1) % m]
        elif best.season == "M":
            value = base * seasonal_state[(h - 1) % m]
        else:
            value = base
        point_forecast.append(float(value))

    sigma = math.sqrt(sse / float(n - best.k_params))
    standard_deviations = forecast_sd(
        best.trend,
        best.season,
        m,
        alpha,
        beta,
        gamma,
        sigma,
        horizon,
    )
    lower = [
        float(value - z_value * sd)
        for value, sd in zip(point_forecast, standard_deviations)
    ]
    upper = [
        float(value + z_value * sd)
        for value, sd in zip(point_forecast, standard_deviations)
    ]

    errors = [
        observation - fit for observation, fit in zip(values, fitted)
    ]
    mae = math.fsum(abs(error) for error in errors) / n
    percentage_errors = [
        abs(error) / abs(observation)
        for observation, error in zip(values, errors)
        if observation != 0.0
    ]
    if percentage_errors:
        mape = 100.0 * math.fsum(percentage_errors) / len(percentage_errors)
    else:
        mape = 0.0

    return {
        "model": "A,%s,%s" % (best.trend, best.season),
        "trend": best.trend,
        "seasonal": best.season,
        "seasonLength": m if best.season != "N" else None,
        "alpha": float(alpha),
        "beta": None if beta is None else float(beta),
        "gamma": None if gamma is None else float(gamma),
        "aic": float(best.aic),
        "aicc": float(best.aicc),
        "sse": sse,
        "rmse": float(math.sqrt(sse / n)),
        "mae": float(mae),
        "mape": float(mape),
        "fitted": fitted,
        "forecast": point_forecast,
        "lower": lower,
        "upper": upper,
    }
