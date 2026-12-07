# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Forecast standard deviations for additive-error ETS models.

The variance recursion uses the coefficients from Hyndman et al. (2008),
table 6.2. Multiplicative components use the same coefficients as an
approximation on the relative scale.
"""

import math


def forecast_sd(trend, season, m, alpha, beta, gamma, sigma, horizon) -> list:
    """Return forecast standard deviations for horizons ``1..horizon``.

    For horizon ``h``, the returned value is

    ``sigma * sqrt(1 + sum(c_j**2 for j in range(1, h)))``.

    ``c_j`` includes the trend coefficient when ``trend`` is ``"A"`` or
    ``"M"``, and the seasonal coefficient at multiples of ``m`` when
    ``season`` is ``"A"`` or ``"M"``.
    """
    if sigma < 0:
        raise ValueError("sigma must be non-negative")
    if horizon < 1:
        raise ValueError("horizon must be at least 1")
    if trend not in ("N", "A", "M"):
        raise ValueError("trend must be 'N', 'A', or 'M'")
    if season not in ("N", "A", "M"):
        raise ValueError("season must be 'N', 'A', or 'M'")

    has_trend = trend in ("A", "M")
    has_season = season in ("A", "M")
    if has_season and m <= 0:
        raise ValueError("m must be positive for a seasonal model")
    if has_trend and beta is None:
        raise ValueError("beta is required for a trended model")
    if has_season and gamma is None:
        raise ValueError("gamma is required for a seasonal model")

    # Avoid unnecessary coefficient calculations and preserve exact zeros.
    if sigma == 0:
        return [0.0] * horizon

    result = [float(sigma)]
    sum_squared_coefficients = 0.0

    # At iteration j, append the standard deviation for horizon h = j + 1.
    for j in range(1, horizon):
        coefficient = alpha
        if has_trend:
            coefficient = alpha * (1.0 + j * beta)
        if has_season and j % m == 0:
            coefficient += gamma

        sum_squared_coefficients += coefficient * coefficient
        # All terms in the variance are non-negative, so the approximation
        # remains non-negative for multiplicative components as well.
        result.append(float(sigma * math.sqrt(1.0 + sum_squared_coefficients)))

    return result
