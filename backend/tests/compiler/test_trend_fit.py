# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""trend_fit.fit_trend / predict_trend against numpy.polyfit and statsmodels OLS."""
import numpy as np
import pytest

from chartlane.compiler.trend_fit import fit_trend, predict_trend

rng = np.random.default_rng(7)
X = np.linspace(1, 20, 30)
Y_LIN = 3.0 + 1.7 * X + rng.normal(0, 2.0, X.size)
Y_POS = 5.0 * np.exp(0.12 * X) * np.exp(rng.normal(0, 0.05, X.size))
Y_POW = 2.0 * X ** 1.4 * np.exp(rng.normal(0, 0.05, X.size))
Y_LOG = 4.0 + 3.0 * np.log(X) + rng.normal(0, 0.3, X.size)
Y_POLY = 1.0 - 2.0 * X + 0.5 * X ** 2 - 0.02 * X ** 3 + rng.normal(0, 3.0, X.size)


def test_linear_matches_polyfit_and_ols():
    f = fit_trend(X, Y_LIN, "linear")
    slope, intercept = np.polyfit(X, Y_LIN, 1)
    assert f["coefficients"] == pytest.approx([intercept, slope], rel=1e-9)
    assert f["n"] == 30 and f["df"] == 28
    sm = pytest.importorskip("statsmodels.api")
    ols = sm.OLS(Y_LIN, sm.add_constant(X)).fit()
    assert f["r2"] == pytest.approx(ols.rsquared, rel=1e-9)
    assert f["adjR2"] == pytest.approx(ols.rsquared_adj, rel=1e-9)
    assert f["sse"] == pytest.approx(ols.ssr, rel=1e-9)
    assert f["mse"] == pytest.approx(ols.mse_resid, rel=1e-9)
    assert f["pValue"] == pytest.approx(ols.f_pvalue, rel=1e-6)
    assert f["stdErrors"] == pytest.approx(list(ols.bse), rel=1e-8)
    assert f["pValues"] == pytest.approx(list(ols.pvalues), rel=1e-6)
    assert "x" in f["equation"]


@pytest.mark.parametrize("degree", [2, 3, 5, 8])
def test_polynomial_matches_polyfit(degree):
    f = fit_trend(X, Y_POLY, "poly", degree=degree)
    assert f["coefficients"] == pytest.approx(list(np.polyfit(X, Y_POLY, degree)[::-1]), rel=1e-5, abs=1e-6)   # ascending powers
    fitted = np.polyval(np.polyfit(X, Y_POLY, degree), X)
    assert f["sse"] == pytest.approx(float(np.sum((Y_POLY - fitted) ** 2)), rel=1e-5)
    assert f["df"] == 30 - (degree + 1)


def test_log_exp_power_fit_the_transformed_scale():
    log = fit_trend(X, Y_LOG, "log")                      # y = a + b ln x
    b, a = np.polyfit(np.log(X), Y_LOG, 1)
    assert log["coefficients"] == pytest.approx([a, b], rel=1e-9)
    exp = fit_trend(X, Y_POS, "exp")                      # y = a e^(bx): ln y is linear in x
    b, ln_a = np.polyfit(X, np.log(Y_POS), 1)
    assert exp["coefficients"] == pytest.approx([float(np.exp(ln_a)), b], rel=1e-9)
    pw = fit_trend(X, Y_POW, "power")                     # y = a x^b: ln y linear in ln x
    b, ln_a = np.polyfit(np.log(X), np.log(Y_POW), 1)
    assert pw["coefficients"] == pytest.approx([float(np.exp(ln_a)), b], rel=1e-9)
    assert exp["r2"] > 0.95 and pw["r2"] > 0.95 and log["r2"] > 0.95


def test_predict_back_transforms_and_bands_bracket_the_line():
    f = fit_trend(X, Y_POS, "exp", confidence=0.95)
    pts = predict_trend(f, [2.0, 10.0, 25.0], confidence=0.95)
    a, b = f["coefficients"]
    for (yhat, lo, hi), x in zip(pts, [2.0, 10.0, 25.0]):
        assert yhat == pytest.approx(a * np.exp(b * x), rel=1e-9)
        assert lo < yhat < hi
    widths = [hi - lo for _, lo, hi in pts]
    assert widths[2] > widths[1]                         # wider away from the data


def test_linear_band_matches_statsmodels_confidence_interval():
    sm = pytest.importorskip("statsmodels.api")
    f = fit_trend(X, Y_LIN, "linear", confidence=0.95)
    xs = [1.0, 7.5, 20.0]
    ours = predict_trend(f, xs, confidence=0.95)
    frame = sm.OLS(Y_LIN, sm.add_constant(X)).fit().get_prediction(sm.add_constant(np.array(xs), has_constant="add")).summary_frame(alpha=0.05)
    assert [p[1] for p in ours] == pytest.approx(list(frame["mean_ci_lower"]), rel=1e-7)
    assert [p[2] for p in ours] == pytest.approx(list(frame["mean_ci_upper"]), rel=1e-7)


def test_force_zero_intercept():
    y = 2.5 * X + rng.normal(0, 1.0, X.size)
    f = fit_trend(X, y, "linear", force_zero_intercept=True)
    slope = float(np.sum(X * y) / np.sum(X * X))
    assert f["coefficients"] == pytest.approx([0.0, slope], abs=1e-9)
    assert f["df"] == 29
    assert predict_trend(f, [0.0])[0][0] == pytest.approx(0.0, abs=1e-9)


def test_rejects_impossible_data():
    with pytest.raises(ValueError):
        fit_trend([1, 2, 3], [1, 2, 3], "poly", degree=9)
    with pytest.raises(ValueError):
        fit_trend([1, 2], [1, 2], "linear") if False else fit_trend([1], [1], "linear")
    with pytest.raises(ValueError):
        fit_trend([1, 2, 3], [1, -2, 3], "exp")           # ln of a non-positive y
    with pytest.raises(ValueError):
        fit_trend([0, 1, 2], [1, 2, 3], "log")            # ln of a non-positive x
