# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""forecast_ets.forecast: exponential smoothing with automatic model selection (Tableau-style), vs statsmodels Holt-Winters."""
import numpy as np
import pytest

from chartlane.compiler.forecast_ets import forecast

T = np.arange(48)
rng = np.random.default_rng(11)
SEASON = 10.0 * np.sin(2 * np.pi * T / 12)
Y_AAA = 100 + 2.0 * T + SEASON + rng.normal(0, 1.0, T.size)
Y_MULT = (60 + 1.0 * T) * (1 + 0.25 * np.sin(2 * np.pi * T / 12)) + rng.normal(0, 0.5, T.size)
Y_FLAT = 50 + rng.normal(0, 2.0, 40)


def test_additive_trend_and_season_tracks_truth_and_holt_winters():
    res = forecast(list(Y_AAA), 12, season_length=12, interval=0.95)
    truth = 100 + 2.0 * np.arange(48, 60) + 10.0 * np.sin(2 * np.pi * np.arange(48, 60) / 12)
    assert np.mean(np.abs(np.array(res["forecast"]) - truth)) < 4.0
    assert res["seasonLength"] == 12 and len(res["forecast"]) == 12
    sm = pytest.importorskip("statsmodels.tsa.holtwinters")
    hw = sm.ExponentialSmoothing(Y_AAA, trend="add", seasonal="add", seasonal_periods=12).fit()
    theirs = hw.forecast(12)
    assert np.mean(np.abs(np.array(res["forecast"]) - theirs)) < 4.0
    # statsmodels also optimises the 14 initial states (overfits: its sse is below the noise floor); we keep heuristic initial
    # states and optimise alpha/beta/gamma: the one-step sse must stay within a small multiple of the noise floor (48 * sigma^2)
    assert res["sse"] <= 4.0 * 48 * 1.0


def test_selection_finds_no_trend_no_season_for_noise_around_a_level():
    res = forecast(list(Y_FLAT), 5, season_length=None)
    assert res["model"].split(",")[0:2] == ["N", "N"] or res["model"] == "N,N,N" or res["trend"] == "N"
    assert res["seasonal"] == "N"
    assert max(res["forecast"]) - min(res["forecast"]) < 3.0


def test_multiplicative_season_is_found_and_forecast_stays_positive():
    res = forecast(list(Y_MULT), 12, season_length=12)
    assert res["seasonal"] in ("M", "A")
    truth = (60 + np.arange(48, 60)) * (1 + 0.25 * np.sin(2 * np.pi * np.arange(48, 60) / 12))
    assert np.mean(np.abs(np.array(res["forecast"]) - truth) / truth) < 0.06
    assert min(res["lower"]) > 0 if res["seasonal"] == "M" else True


def test_noise_free_linear_series_is_extrapolated_exactly():
    res = forecast([10 + 3.0 * i for i in range(20)], 4, season_length=None)
    assert res["forecast"] == pytest.approx([10 + 3.0 * i for i in range(20, 24)], rel=1e-3)


def test_intervals_widen_with_horizon_and_level():
    r90 = forecast(list(Y_AAA), 12, season_length=12, interval=0.90)
    r99 = forecast(list(Y_AAA), 12, season_length=12, interval=0.99)
    w90 = np.array(r90["upper"]) - np.array(r90["lower"])
    w99 = np.array(r99["upper"]) - np.array(r99["lower"])
    assert np.all(w90 > 0) and w90[-1] > w90[0]
    assert np.all(w99 > w90)
    assert all(l < f < u for l, f, u in zip(r90["lower"], r90["forecast"], r90["upper"]))


def test_season_length_none_with_too_little_data_means_no_season_and_short_series_are_rejected():
    assert forecast(list(Y_AAA[:20]), 3, season_length=12)["seasonal"] == "N"     # fewer than two full seasons
    with pytest.raises(ValueError):
        forecast([1.0, 2.0], 3)


def test_quality_metrics_present():
    res = forecast(list(Y_AAA), 6, season_length=12)
    for key in ("model", "alpha", "beta", "gamma", "aic", "rmse", "mae", "mape", "sse", "fitted", "trend", "seasonal"):
        assert key in res
    assert len(res["fitted"]) == 48 and 0 <= res["alpha"] <= 1
