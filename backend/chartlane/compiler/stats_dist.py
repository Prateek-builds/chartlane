# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Scalar distribution functions used by ChartLane's statistical calculations.

The implementations use only :mod:`math`.  In particular, the Student-t and
F upper tails are evaluated directly through the regularized incomplete beta
function so that small tail probabilities do not suffer cancellation.
"""

import math

__all__ = [
    "betainc",
    "t_cdf",
    "t_sf",
    "t_ppf",
    "f_sf",
    "norm_cdf",
    "norm_ppf",
]


# Continued-fraction controls.  FPMIN only prevents division by exactly zero;
# it is small enough not to materially change any representable result.
_CF_EPS = 3.0e-14
_CF_FPMIN = 1.0e-300
_CF_MAX_ITER = 10000

_SQRT2 = math.sqrt(2.0)
_SQRT_2PI = math.sqrt(2.0 * math.pi)


def _as_float(value, name):
    try:
        return float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("{} must be a real number".format(name)) from exc


def _positive_finite(value, name):
    value = _as_float(value, name)
    if not math.isfinite(value) or value <= 0.0:
        raise ValueError("{} must be positive and finite".format(name))
    return value


def _probability(value):
    value = _as_float(value, "p")
    if not (0.0 < value < 1.0):
        raise ValueError("p must satisfy 0 < p < 1")
    return value


def _beta_continued_fraction(a, b, x):
    """Evaluate the incomplete-beta continued fraction by Lentz's method."""
    qab = a + b
    qap = a + 1.0
    qam = a - 1.0

    c = 1.0
    d = 1.0 - qab * x / qap
    if abs(d) < _CF_FPMIN:
        d = _CF_FPMIN
    d = 1.0 / d
    h = d

    for m in range(1, _CF_MAX_ITER + 1):
        m2 = 2 * m

        # Even-indexed convergent.
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        if abs(d) < _CF_FPMIN:
            d = _CF_FPMIN
        c = 1.0 + aa / c
        if abs(c) < _CF_FPMIN:
            c = _CF_FPMIN
        d = 1.0 / d
        h *= d * c

        # Odd-indexed convergent.
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        if abs(d) < _CF_FPMIN:
            d = _CF_FPMIN
        c = 1.0 + aa / c
        if abs(c) < _CF_FPMIN:
            c = _CF_FPMIN
        d = 1.0 / d
        delta = d * c
        h *= delta

        if abs(delta - 1.0) <= _CF_EPS:
            return h

    raise RuntimeError("incomplete beta continued fraction did not converge")


def betainc(a, b, x):
    """Return the regularized incomplete beta function ``I_x(a, b)``.

    ``a`` and ``b`` must be positive, and ``x`` must lie in ``[0, 1]``.
    The symmetry transformation is used whenever ``x`` is above the usual
    continued-fraction switching point.
    """
    a = _positive_finite(a, "a")
    b = _positive_finite(b, "b")
    x = _as_float(x, "x")
    if not (0.0 <= x <= 1.0):
        raise ValueError("x must satisfy 0 <= x <= 1")

    if x == 0.0:
        return 0.0
    if x == 1.0:
        return 1.0

    log_prefactor = (
        math.lgamma(a + b)
        - math.lgamma(a)
        - math.lgamma(b)
        + a * math.log(x)
        + b * math.log1p(-x)
    )
    prefactor = math.exp(log_prefactor)

    if x > (a + 1.0) / (a + b + 2.0):
        # I_x(a,b) = 1 - I_(1-x)(b,a).  This branch avoids a slowly
        # converging fraction and is also stable when the result is near 1.
        return 1.0 - prefactor * _beta_continued_fraction(b, a, 1.0 - x) / b

    return prefactor * _beta_continued_fraction(a, b, x) / a


def _student_positive_tail(abs_x, df):
    """Upper tail at positive ``abs_x``, computed without cancellation."""
    if math.isinf(abs_x):
        return 0.0
    z = df / (df + abs_x * abs_x)
    return 0.5 * betainc(0.5 * df, 0.5, z)


def t_cdf(x, df):
    """Cumulative distribution function of Student's t distribution."""
    df = _positive_finite(df, "df")
    x = _as_float(x, "x")
    if math.isnan(x):
        return float("nan")
    if x == 0.0:
        return 0.5

    tail = _student_positive_tail(abs(x), df)
    if x > 0.0:
        return 1.0 - tail
    return tail


def t_sf(x, df):
    """Survival function (upper tail) of Student's t distribution.

    For positive ``x`` the incomplete-beta tail is returned directly rather
    than as ``1 - t_cdf(x, df)``, preserving accuracy far into the tail.
    """
    df = _positive_finite(df, "df")
    x = _as_float(x, "x")
    if math.isnan(x):
        return float("nan")
    if x == 0.0:
        return 0.5

    tail = _student_positive_tail(abs(x), df)
    if x > 0.0:
        return tail
    return 1.0 - tail


def _t_magnitude_for_upper_tail(q, df):
    """Find positive y with t_sf(y, df) == q by bracketed bisection."""
    # At zero the upper tail is 1/2, which is greater than q.  Expand the
    # upper bracket until its tail is no greater than q.
    lo = 0.0
    hi = 1.0
    while _student_positive_tail(hi, df) > q:
        lo = hi
        hi *= 2.0
        if math.isinf(hi):
            return float("inf")

    # Invariant: tail(lo) >= q and tail(hi) <= q.  Solving the upper-tail
    # equation is algebraically identical to bisection on t_cdf, but avoids
    # subtracting two numbers close to one for upper quantiles.
    for _ in range(200):
        mid = lo + 0.5 * (hi - lo)
        if mid == lo or mid == hi:
            break

        if _student_positive_tail(mid, df) > q:
            lo = mid
        else:
            hi = mid

        # Absolute tolerance near zero and relative tolerance for large
        # quantiles.  The tighter factor also keeps the inverse at about
        # machine precision for ordinary degrees of freedom.
        if hi - lo <= 1.0e-13 * max(1.0, mid):
            break

    return lo + 0.5 * (hi - lo)


def t_ppf(p, df):
    """Inverse CDF (quantile function) of Student's t distribution."""
    p = _probability(p)
    df = _positive_finite(df, "df")

    if p == 0.5:
        return 0.0

    if p < 0.5:
        # t_cdf(-y) == t_sf(y), so lower-tail probabilities remain accurate
        # even when 1-p would round to exactly one.
        magnitude = _t_magnitude_for_upper_tail(p, df)
        return -magnitude

    magnitude = _t_magnitude_for_upper_tail(1.0 - p, df)
    return magnitude


def f_sf(x, d1, d2):
    """Upper tail of the F distribution with ``d1`` and ``d2`` degrees."""
    d1 = _positive_finite(d1, "d1")
    d2 = _positive_finite(d2, "d2")
    x = _as_float(x, "x")
    if math.isnan(x) or x < 0.0:
        raise ValueError("x must be nonnegative and not NaN")
    if x == 0.0:
        return 1.0
    if math.isinf(x):
        return 0.0

    # If Z ~ F(d1,d2), then
    # P(Z > x) = I_{d2/(d2+d1*x)}(d2/2, d1/2).
    denominator = d2 + d1 * x
    if math.isfinite(denominator):
        z = d2 / denominator
    else:
        # The direct sum can overflow when its two terms are still
        # comparable.  Evaluate the ratio in the log domain in that case.
        log_ratio = math.log(d1) + math.log(x) - math.log(d2)
        if log_ratio > 0.0:
            e = math.exp(-log_ratio)
            z = e / (1.0 + e)
        else:
            e = math.exp(log_ratio)
            z = 1.0 / (1.0 + e)

    return betainc(0.5 * d2, 0.5 * d1, z)


def norm_cdf(x):
    """Cumulative distribution function of the standard normal distribution."""
    x = _as_float(x, "x")
    return 0.5 * (1.0 + math.erf(x / _SQRT2))


# Peter J. Acklam's inverse-normal rational approximation coefficients.
_ACKLAM_A = (
    -3.969683028665376e01,
    2.209460984245205e02,
    -2.759285104469687e02,
    1.383577518672690e02,
    -3.066479806614716e01,
    2.506628277459239e00,
)
_ACKLAM_B = (
    -5.447609879822406e01,
    1.615858368580409e02,
    -1.556989798598866e02,
    6.680131188771972e01,
    -1.328068155288572e01,
)
_ACKLAM_C = (
    -7.784894002430293e-03,
    -3.223964580411365e-01,
    -2.400758277161838e00,
    -2.549732539343734e00,
    4.374664141464968e00,
    2.938163982698783e00,
)
_ACKLAM_D = (
    7.784695709041462e-03,
    3.224671290700398e-01,
    2.445134137142996e00,
    3.754408661907416e00,
)


def _acklam_tail_value(q):
    numerator = ((((
        (_ACKLAM_C[0] * q + _ACKLAM_C[1]) * q
        + _ACKLAM_C[2]
    ) * q + _ACKLAM_C[3]) * q + _ACKLAM_C[4]) * q + _ACKLAM_C[5])
    denominator = (((_ACKLAM_D[0] * q + _ACKLAM_D[1]) * q + _ACKLAM_D[2]) * q
                   + _ACKLAM_D[3]) * q + 1.0
    return numerator / denominator


def norm_ppf(p):
    """Inverse CDF of the standard normal distribution.

    Acklam's rational approximation is followed by one Halley correction.
    Tail probabilities are evaluated with ``erfc`` during that correction to
    avoid the cancellation inherent in ``1 - cdf``.
    """
    p = _probability(p)
    if p == 0.5:
        return 0.0

    p_low = 0.02425
    p_high = 1.0 - p_low

    if p < p_low:
        q = math.sqrt(-2.0 * math.log(p))
        x = _acklam_tail_value(q)
    elif p > p_high:
        q = math.sqrt(-2.0 * math.log1p(-p))
        x = -_acklam_tail_value(q)
    else:
        q = p - 0.5
        r = q * q
        numerator = ((((
            (_ACKLAM_A[0] * r + _ACKLAM_A[1]) * r
            + _ACKLAM_A[2]
        ) * r + _ACKLAM_A[3]) * r + _ACKLAM_A[4]) * r + _ACKLAM_A[5]) * q
        denominator = ((((
            (_ACKLAM_B[0] * r + _ACKLAM_B[1]) * r
            + _ACKLAM_B[2]
        ) * r + _ACKLAM_B[3]) * r + _ACKLAM_B[4]) * r + 1.0)
        x = numerator / denominator

    # error is Phi(x)-p in all cases, but is computed using the smaller tail.
    if p < 0.5:
        error = 0.5 * math.erfc(-x / _SQRT2) - p
    else:
        error = (1.0 - p) - 0.5 * math.erfc(x / _SQRT2)

    if error == 0.0:
        return x

    # u = error / phi(x), evaluated without explicitly forming the tiny pdf.
    try:
        u = error * _SQRT_2PI * math.exp(0.5 * x * x)
    except OverflowError:
        return x

    if not math.isfinite(u):
        return x
    denominator = 1.0 + 0.5 * x * u
    if denominator == 0.0 or not math.isfinite(denominator):
        return x

    refined = x - u / denominator
    if math.isfinite(refined):
        return refined
    return x
