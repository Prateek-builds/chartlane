# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Building blocks of forecast_ets: bounded Nelder-Mead, the ETS recursion, forecast standard deviations."""
import numpy as np
import pytest

from chartlane.compiler.ets_core import ets_filter, heuristic_init
from chartlane.compiler.ets_intervals import forecast_sd
from chartlane.compiler.nelder_mead import minimize


def test_nelder_mead_minimises_inside_bounds():
    x, f = minimize(lambda p: (p[0] - 0.3) ** 2 + (p[1] - 0.8) ** 2, [0.9, 0.1], [(0, 1), (0, 1)])
    assert x == pytest.approx([0.3, 0.8], abs=1e-4) and f < 1e-7
    x, f = minimize(lambda p: (p[0] - 3.0) ** 2, [0.5], [(0, 1)])          # the optimum is outside: the bound wins
    assert x[0] == pytest.approx(1.0, abs=1e-6)


def test_simple_exponential_smoothing_recursion():
    y = [10.0, 12.0, 11.0, 13.0]
    init = {"level": 10.0, "trend": None, "season": []}
    fitted, sse, state = ets_filter(y, "N", "N", 0, 0.5, None, None, init)
    # yhat_1 = 10; l_1 = 10 + .5*(10-10) = 10; yhat_2 = 10; l_2 = 11; yhat_3 = 11; l_3 = 11; yhat_4 = 11; l_4 = 12
    assert fitted == pytest.approx([10.0, 10.0, 11.0, 11.0])
    assert sse == pytest.approx(0 + 4 + 0 + 4)
    assert state["level"] == pytest.approx(12.0)


def test_holt_linear_recursion_on_a_straight_line_has_zero_error():
    y = [5.0 + 2.0 * i for i in range(10)]
    init = heuristic_init(y, "A", "N", 0)
    fitted, sse, state = ets_filter(y, "A", "N", 0, 0.3, 0.2, None, init)
    assert sse == pytest.approx(0.0, abs=1e-9)
    assert state["trend"] == pytest.approx(2.0, abs=1e-9) and state["level"] == pytest.approx(23.0, abs=1e-9)


def test_seasonal_init_and_recursion_on_a_pure_additive_season():
    pattern = [3.0, -1.0, -2.0, 0.0]
    y = [20.0 + pattern[i % 4] for i in range(16)]
    init = heuristic_init(y, "N", "A", 4)
    assert len(init["season"]) == 4 and sum(init["season"]) == pytest.approx(0.0, abs=1e-9)
    fitted, sse, state = ets_filter(y, "N", "A", 4, 0.2, None, 0.2, init)
    assert sse == pytest.approx(0.0, abs=1e-6)
    assert len(state["season"]) == 4


def test_multiplicative_season_init_is_centred_on_one():
    y = [(50.0 + i) * [1.2, 0.9, 0.8, 1.1][i % 4] for i in range(16)]
    init = heuristic_init(y, "A", "M", 4)
    assert sum(init["season"]) / 4 == pytest.approx(1.0, abs=1e-9)


def test_forecast_sd_grows_and_matches_the_ses_closed_form():
    sd = forecast_sd("N", "N", 0, 0.4, None, None, 2.0, 5)
    assert sd[0] == pytest.approx(2.0)
    assert sd[3] == pytest.approx(2.0 * np.sqrt(1 + 3 * 0.4 ** 2))          # ETS(A,N,N): var_h = s^2 (1 + (h-1) alpha^2)
    holt = forecast_sd("A", "N", 0, 0.4, 0.1, None, 2.0, 6)
    assert all(b > a for a, b in zip(holt, holt[1:]))
    seas = forecast_sd("N", "A", 4, 0.3, None, 0.2, 1.0, 9)
    assert seas[4] > seas[3]                                                # the seasonal term enters at h = m + 1
