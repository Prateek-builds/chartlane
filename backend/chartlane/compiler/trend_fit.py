# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Least-squares trend models and their regression statistics.

Polynomial models are fitted in a centred and scaled coordinate system.  The
returned coefficients, standard errors, and covariance are transformed back to
the original polynomial basis, while prediction retains the stable internal
basis.  Exponential and power models are fitted after taking logarithms of the
response; all of their regression statistics therefore refer to that fitted
scale.
"""

import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

from chartlane.compiler.stats_dist import f_sf, t_ppf, t_sf

__all__ = ["fit_trend", "predict_trend"]

_MODELS = {"linear", "poly", "log", "exp", "power"}


def _as_vector(values: Sequence[float], name: str) -> np.ndarray:
    try:
        vector = np.asarray(values, dtype=float)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("{} must be a one-dimensional numeric sequence".format(name)) from exc
    if vector.ndim != 1:
        raise ValueError("{} must be a one-dimensional numeric sequence".format(name))
    return vector


def _confidence_level(confidence: Optional[float]) -> Optional[float]:
    if confidence is None:
        return None
    try:
        level = float(confidence)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("confidence must be None or strictly between 0 and 1") from exc
    if not math.isfinite(level) or not 0.0 < level < 1.0:
        raise ValueError("confidence must be None or strictly between 0 and 1")
    return level


def _polynomial_degree(degree: int) -> int:
    if isinstance(degree, (bool, np.bool_)):
        raise ValueError("polynomial degree must be an integer from 2 through 8")
    try:
        numeric = float(degree)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("polynomial degree must be an integer from 2 through 8") from exc
    if not math.isfinite(numeric) or numeric != math.floor(numeric):
        raise ValueError("polynomial degree must be an integer from 2 through 8")
    value = int(numeric)
    if value < 2 or value > 8:
        raise ValueError("polynomial degree must be an integer from 2 through 8")
    return value


def _safe_exp(value: float) -> float:
    try:
        return float(math.exp(value))
    except OverflowError:
        return float("inf")


def _least_squares(design: np.ndarray, response: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Return coefficients and the unscaled ``(X'X)^-1`` covariance matrix."""
    if not np.isfinite(design).all() or not np.isfinite(response).all():
        raise ValueError("the regression design and response must be finite")

    column_count = design.shape[1]
    try:
        coefficients, _, rank, _ = np.linalg.lstsq(design, response, rcond=None)
    except np.linalg.LinAlgError as exc:
        raise ValueError("the least-squares fit did not converge") from exc

    if int(rank) < column_count:
        raise ValueError("the regression design is rank deficient")

    # For X = Q R, (X'X)^-1 = R^-1 (R^-1)'.  Forming it through R
    # avoids explicitly multiplying the potentially ill-conditioned X'X.
    try:
        _, r = np.linalg.qr(design, mode="reduced")
        r_inverse = np.linalg.solve(r, np.eye(column_count, dtype=float))
    except np.linalg.LinAlgError as exc:
        raise ValueError("the regression design is numerically singular") from exc

    covariance = r_inverse @ r_inverse.T
    covariance = 0.5 * (covariance + covariance.T)
    return coefficients, covariance


def _polynomial_basis_transform(
    center: float,
    scale: float,
    degree: int,
    force_zero_intercept: bool,
) -> np.ndarray:
    """Map stable-basis coefficients to ascending powers of the original x.

    With an intercept, stable column j is ``((x-center)/scale)^j``.  Without
    an intercept, column j is ``x*((x-center)/scale)^j``.  The latter spans
    exactly ``x, x^2, ..., x^degree`` while still omitting a constant term.
    """
    column_count = degree if force_zero_intercept else degree + 1
    transform = np.zeros((degree + 1, column_count), dtype=float)

    for column in range(column_count):
        power = column
        scale_factor = 1.0 / (scale ** power)
        for original_power in range(power + 1):
            coefficient = (
                math.comb(power, original_power)
                * ((-center) ** (power - original_power))
                * scale_factor
            )
            if force_zero_intercept:
                # Multiplication by x shifts every power up by one.
                transform[original_power + 1, column] = coefficient
            else:
                transform[original_power, column] = coefficient

    return transform


def _format_number(value: float) -> str:
    value = float(value)
    if value == 0.0:
        return "0"
    return format(value, ".6g")


def _polynomial_equation(coefficients: Sequence[float]) -> str:
    pieces: List[str] = []
    for power, coefficient_value in enumerate(coefficients):
        coefficient = float(coefficient_value)
        if coefficient == 0.0:
            continue

        magnitude = _format_number(abs(coefficient))
        if power == 0:
            term = magnitude
        elif power == 1:
            term = "{}*x".format(magnitude)
        else:
            term = "{}*x^{}".format(magnitude, power)

        if not pieces:
            pieces.append("-" + term if coefficient < 0.0 else term)
        else:
            pieces.append((" - " if coefficient < 0.0 else " + ") + term)

    return "y = " + ("".join(pieces) if pieces else "0")


def _equation(
    model: str,
    coefficients: Sequence[float],
    force_zero_intercept: bool,
) -> str:
    if model == "poly":
        return _polynomial_equation(coefficients)

    if model == "linear":
        intercept, slope = (float(value) for value in coefficients)
        if force_zero_intercept or intercept == 0.0:
            return "y = {}*x".format(_format_number(slope))
        if slope == 0.0:
            return "y = {}".format(_format_number(intercept))
        sign = "+" if intercept >= 0.0 else "-"
        return "y = {}*x {} {}".format(
            _format_number(slope), sign, _format_number(abs(intercept))
        )

    if model == "log":
        intercept, slope = (float(value) for value in coefficients)
        if force_zero_intercept or intercept == 0.0:
            return "y = {}*ln(x)".format(_format_number(slope))
        if slope == 0.0:
            return "y = {}".format(_format_number(intercept))
        sign = "+" if slope >= 0.0 else "-"
        return "y = {} {} {}*ln(x)".format(
            _format_number(intercept), sign, _format_number(abs(slope))
        )

    if model == "exp":
        a, b = (float(value) for value in coefficients)
        return "y = {}*e^({}*x)".format(_format_number(a), _format_number(b))

    a, b = (float(value) for value in coefficients)
    return "y = {}*x^{}".format(_format_number(a), _format_number(b))


def fit_trend(
    x: Sequence[float],
    y: Sequence[float],
    model: str,
    degree: int = 2,
    force_zero_intercept: bool = False,
    confidence: float = 0.95,
) -> Dict[str, Any]:
    """Fit a least-squares trend model.

    ``coefficients`` are in the original x scale and in ascending power order
    for linear and polynomial models.  Exponential and power models return
    ``[a, b]``.  Their ``stdErrors``, ``pValues``, and ``covariance`` instead
    describe the fitted parameters ``[ln(a), b]``.

    When an intercept is forced to zero, the returned coefficient list still
    contains its fixed leading zero.  Standard errors and coefficient p-values
    describe only the coefficients that were actually estimated.
    """
    if not isinstance(model, str) or model not in _MODELS:
        raise ValueError("model must be one of 'linear', 'poly', 'log', 'exp', or 'power'")

    confidence_level = _confidence_level(confidence)
    x_values = _as_vector(x, "x")
    y_values = _as_vector(y, "y")

    if x_values.size != y_values.size:
        raise ValueError("x and y must contain the same number of observations")
    if not np.isfinite(x_values).all() or not np.isfinite(y_values).all():
        raise ValueError("x and y must contain only finite values; drop missing pairs first")

    if model == "poly":
        fitted_degree = _polynomial_degree(degree)
    else:
        fitted_degree = 1

    if model in ("log", "power") and np.any(x_values <= 0.0):
        raise ValueError("{} regression requires every x value to be positive".format(model))
    if model in ("exp", "power") and np.any(y_values <= 0.0):
        raise ValueError("{} regression requires every y value to be positive".format(model))

    # Tableau's exponential and power fits retain their fitted-scale intercept,
    # so the zero-intercept flag deliberately has no effect for those models.
    zero_intercept = bool(force_zero_intercept) and model in ("linear", "poly", "log")
    has_intercept = not zero_intercept
    observation_count = int(x_values.size)

    center = 0.0
    scale = 1.0
    basis_transform: Optional[np.ndarray] = None

    if model == "poly":
        response = y_values
        center = float(np.mean(x_values))
        if not math.isfinite(center):
            raise ValueError("x is too large to centre stably")
        scale = float(np.max(np.abs(x_values - center)))
        if not math.isfinite(scale):
            raise ValueError("x is too large to scale stably")
        if scale == 0.0:
            # The subsequent rank check gives the appropriate error for a
            # constant x column, while avoiding division by zero here.
            scale = 1.0

        t = (x_values - center) / scale
        column_count = fitted_degree if zero_intercept else fitted_degree + 1
        design = np.empty((observation_count, column_count), dtype=float)

        if zero_intercept:
            design[:, 0] = x_values
            for column in range(1, column_count):
                design[:, column] = design[:, column - 1] * t
        else:
            design[:, 0] = 1.0
            for column in range(1, column_count):
                design[:, column] = design[:, column - 1] * t

        basis_transform = _polynomial_basis_transform(
            center, scale, fitted_degree, zero_intercept
        )
    else:
        if model == "linear":
            independent = x_values
            response = y_values
        elif model == "log":
            independent = np.log(x_values)
            response = y_values
        elif model == "exp":
            independent = x_values
            response = np.log(y_values)
        else:
            independent = np.log(x_values)
            response = np.log(y_values)

        if zero_intercept:
            design = independent.reshape((-1, 1))
        else:
            design = np.column_stack((np.ones(observation_count, dtype=float), independent))

    coefficient_count = int(design.shape[1])
    if observation_count <= coefficient_count:
        raise ValueError("need more observations than fitted coefficients")

    fitted_coefficients, prediction_covariance = _least_squares(design, response)
    df = observation_count - coefficient_count

    if model == "poly":
        assert basis_transform is not None
        original_coefficients = basis_transform @ fitted_coefficients
        original_covariance = (
            basis_transform @ prediction_covariance @ basis_transform.T
        )
        if zero_intercept:
            original_coefficients[0] = 0.0
            statistics_coefficients = original_coefficients[1:]
            statistics_covariance = original_covariance[1:, 1:]
        else:
            statistics_coefficients = original_coefficients
            statistics_covariance = original_covariance
        coefficients = [float(value) for value in original_coefficients]
    else:
        statistics_coefficients = fitted_coefficients
        statistics_covariance = prediction_covariance
        if model in ("exp", "power"):
            coefficients = [
                _safe_exp(float(fitted_coefficients[0])),
                float(fitted_coefficients[1]),
            ]
        elif zero_intercept:
            coefficients = [0.0, float(fitted_coefficients[0])]
        else:
            coefficients = [float(value) for value in fitted_coefficients]

    fitted_response = design @ fitted_coefficients
    residuals = response - fitted_response
    sse = float(residuals @ residuals)

    if has_intercept:
        centred_response = response - float(np.mean(response))
        sst = float(centred_response @ centred_response)
        model_df = coefficient_count - 1
        adjustment = (observation_count - 1.0) / df
    else:
        sst = float(response @ response)
        model_df = coefficient_count
        adjustment = float(observation_count) / df

    if sst > 0.0:
        r2 = 1.0 - sse / sst
    else:
        # A constant response has no centred variation.  If the model reproduces
        # it to rounding precision, reporting a perfect fit is the useful
        # limiting convention; otherwise there is no explained variation.
        response_square_sum = float(response @ response)
        tolerance = 1.0e-12 * max(1.0, response_square_sum)
        r2 = 1.0 if sse <= tolerance else 0.0

    adj_r2 = 1.0 - (1.0 - r2) * adjustment
    mse = sse / df
    rmse = math.sqrt(mse)

    explained = max(0.0, sst - sse)
    if mse > 0.0:
        f_value = explained / (model_df * mse)
        overall_p_value = float(f_sf(f_value, model_df, df))
    elif explained > 0.0:
        overall_p_value = 0.0
    else:
        overall_p_value = float("nan")

    standard_errors: List[float] = []
    coefficient_p_values: List[float] = []
    covariance_diagonal = np.diag(statistics_covariance)

    for coefficient_value, diagonal_value in zip(
        statistics_coefficients, covariance_diagonal
    ):
        coefficient = float(coefficient_value)
        variance = mse * max(0.0, float(diagonal_value))
        standard_error = math.sqrt(max(0.0, variance))
        standard_errors.append(float(standard_error))

        if standard_error > 0.0:
            t_statistic = abs(coefficient) / standard_error
            p_value = 2.0 * float(t_sf(t_statistic, df))
            coefficient_p_values.append(float(min(1.0, max(0.0, p_value))))
        elif coefficient == 0.0:
            coefficient_p_values.append(1.0)
        else:
            # With zero residual variance, a nonzero coefficient has an
            # infinite t statistic in the limiting sense.
            coefficient_p_values.append(0.0)

    return {
        "model": model,
        "degree": fitted_degree,
        "n": observation_count,
        "df": int(df),
        "coefficients": coefficients,
        "r2": float(r2),
        "adjR2": float(adj_r2),
        "sse": float(sse),
        "mse": float(mse),
        "rmse": float(rmse),
        "pValue": overall_p_value,
        "stdErrors": standard_errors,
        "pValues": coefficient_p_values,
        "equation": _equation(model, coefficients, zero_intercept),
        "transformed": model in ("log", "exp", "power"),
        "confidence": confidence_level,
        # Unscaled covariance in the original-coefficient/fitted-parameter
        # basis.  It excludes a fixed zero intercept.
        "covariance": statistics_covariance.tolist(),
        # Prediction metadata.  For polynomials these remain in the stable
        # centred/scaled basis; for other models they are the fitted design.
        "_fitted_coefficients": [float(value) for value in fitted_coefficients],
        "_covariance": prediction_covariance.tolist(),
        "_force_zero_intercept": zero_intercept,
        "_x_center": center,
        "_x_scale": scale,
    }


def predict_trend(
    fit: Dict[str, Any],
    xs: Sequence[float],
    confidence: Optional[float] = 0.95,
) -> List[Tuple[float, float, float]]:
    """Predict mean responses and optional confidence intervals.

    Intervals use the residual t degrees of freedom and the mean-response
    standard error ``sqrt(mse * x0' (X'X)^-1 x0)``.  Exponential and power
    intervals are formed on the logarithmic fitted scale and then exponentiated.
    ``confidence=None`` disables the interval calculation.
    """
    level = _confidence_level(confidence)
    model = fit.get("model")
    if model not in _MODELS:
        raise ValueError("fit does not describe a supported trend model")

    x_values = _as_vector(xs, "xs")
    if not np.isfinite(x_values).all():
        raise ValueError("xs must contain only finite values")
    if model in ("log", "power") and np.any(x_values <= 0.0):
        raise ValueError("{} prediction requires every x value to be positive".format(model))

    coefficients = np.asarray(fit["_fitted_coefficients"], dtype=float)
    covariance = np.asarray(fit["_covariance"], dtype=float)
    zero_intercept = bool(fit["_force_zero_intercept"])
    center = float(fit["_x_center"])
    scale = float(fit["_x_scale"])
    degree = int(fit["degree"])
    mse = float(fit["mse"])
    df = int(fit["df"])

    t_critical: Optional[float] = None
    if level is not None:
        quantile = 0.5 + 0.5 * level
        t_critical = float(t_ppf(quantile, df))

    predictions: List[Tuple[float, float, float]] = []

    for x_value in x_values:
        x_scalar = float(x_value)

        if model == "poly":
            t = (x_scalar - center) / scale
            if zero_intercept:
                row = np.empty(degree, dtype=float)
                t_power = 1.0
                for column in range(degree):
                    row[column] = x_scalar * t_power
                    t_power *= t
            else:
                row = np.empty(degree + 1, dtype=float)
                row[0] = 1.0
                for column in range(1, degree + 1):
                    row[column] = row[column - 1] * t
        else:
            if model in ("log", "power"):
                independent = math.log(x_scalar)
            else:
                independent = x_scalar

            if zero_intercept:
                row = np.asarray([independent], dtype=float)
            else:
                row = np.asarray([1.0, independent], dtype=float)

        fitted_value = float(row @ coefficients)
        back_transform = model in ("exp", "power")
        yhat = _safe_exp(fitted_value) if back_transform else fitted_value

        if t_critical is None:
            predictions.append((float(yhat), float(yhat), float(yhat)))
            continue

        leverage = float(row @ covariance @ row)
        variance = mse * leverage
        standard_error = math.sqrt(max(0.0, variance))
        half_width = t_critical * standard_error

        if back_transform:
            lower = _safe_exp(fitted_value - half_width)
            upper = _safe_exp(fitted_value + half_width)
        else:
            lower = fitted_value - half_width
            upper = fitted_value + half_width

        predictions.append((float(yhat), float(lower), float(upper)))

    return predictions
