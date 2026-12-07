# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""A small bounded Nelder--Mead optimizer.

The implementation is intended for smooth objectives with only a few
parameters.  Bounds are enforced by clipping every vertex before evaluation.
"""

import operator
from typing import Callable, List, Sequence, Tuple

import numpy as np

__all__ = ["minimize"]


def minimize(
    fn: Callable[[np.ndarray], float],
    x0: Sequence[float],
    bounds: Sequence[Tuple[float, float]],
    max_iter: int = 600,
    tol: float = 1e-10,
) -> Tuple[List[float], float]:
    """Minimize ``fn`` subject to component-wise box bounds.

    The first simplex contains the clipped starting point and one point per
    axis, displaced by ten percent of that axis's bound range.  A positive
    step that would leave the box is replaced by a full inward step so that
    starting at, or very close to, an upper bound does not create a degenerate
    simplex.

    At most ``max_iter`` simplex iterations are performed in total.  If the
    first run converges before exhausting that budget, one new simplex is
    constructed around its best point.  The best point seen in either run is
    returned.

    NaN objective values are treated as positive infinity.  The returned
    coordinates and objective value are ordinary Python floats.
    """
    start = np.asarray(x0, dtype=float)
    if start.ndim != 1:
        raise ValueError("x0 must be a one-dimensional sequence")

    bound_array = np.asarray(bounds, dtype=float)
    if start.size == 0 and bound_array.size == 0:
        bound_array = bound_array.reshape((0, 2))
    if bound_array.shape != (start.size, 2):
        raise ValueError("bounds must contain one (low, high) pair per parameter")
    if not np.all(np.isfinite(bound_array)):
        raise ValueError("bounds must be finite")

    lower = bound_array[:, 0].copy()
    upper = bound_array[:, 1].copy()
    if np.any(lower > upper):
        raise ValueError("each lower bound must not exceed its upper bound")
    if np.any(np.isnan(start)):
        raise ValueError("x0 must not contain NaN")

    max_iter = operator.index(max_iter)
    if max_iter < 0:
        raise ValueError("max_iter must be non-negative")
    tol = float(tol)
    if not np.isfinite(tol) or tol < 0.0:
        raise ValueError("tol must be a finite, non-negative number")

    start = np.clip(start, lower, upper)
    steps = 0.1 * (upper - lower)
    if not np.all(np.isfinite(steps)):
        raise ValueError("bound ranges are too large")

    def evaluate(point: np.ndarray) -> Tuple[np.ndarray, float]:
        # Clipping here, rather than only at call sites, guarantees that every
        # objective evaluation receives a point inside the box.
        vertex = np.clip(np.asarray(point, dtype=float), lower, upper)
        value = float(fn(vertex.copy()))
        if np.isnan(value):
            value = float("inf")
        return vertex, value

    if start.size == 0:
        _, value = evaluate(start)
        return [], float(value)

    def make_simplex(point: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        n = point.size
        simplex = np.empty((n + 1, n), dtype=float)
        values = np.empty(n + 1, dtype=float)
        simplex[0], values[0] = evaluate(point)

        for axis in range(n):
            candidate = simplex[0].copy()
            step = steps[axis]
            if step > 0.0 and candidate[axis] + step > upper[axis]:
                candidate[axis] -= step
            else:
                candidate[axis] += step
            simplex[axis + 1], values[axis + 1] = evaluate(candidate)

        return simplex, values

    def converged(simplex: np.ndarray, values: np.ndarray) -> bool:
        if not np.all(np.isfinite(values)):
            return False
        f_spread = float(np.max(values)) - float(np.min(values))
        # Infinity-norm diameter: every pair of vertices differs by at most
        # this amount in every coordinate.
        size = float(np.max(np.ptp(simplex, axis=0)))
        return f_spread <= tol and size <= tol

    def run(
        simplex: np.ndarray, values: np.ndarray, budget: int
    ) -> Tuple[np.ndarray, np.ndarray, bool, int]:
        iterations = 0

        while iterations < budget:
            if converged(simplex, values):
                return simplex, values, True, iterations

            order = np.argsort(values, kind="mergesort")
            simplex = simplex[order]
            values = values[order]

            best = simplex[0]
            worst = simplex[-1].copy()
            best_value = values[0]
            second_worst_value = values[-2]
            worst_value = values[-1]
            centroid = np.mean(simplex[:-1], axis=0)

            reflected, f_reflected = evaluate(2.0 * centroid - worst)
            duplicate_best = np.array_equal(reflected, best)
            shrink = False

            if f_reflected < best_value and not duplicate_best:
                expanded, f_expanded = evaluate(
                    centroid + 2.0 * (reflected - centroid)
                )
                if f_expanded < f_reflected:
                    simplex[-1], values[-1] = expanded, f_expanded
                else:
                    simplex[-1], values[-1] = reflected, f_reflected
            elif f_reflected < second_worst_value and not duplicate_best:
                simplex[-1], values[-1] = reflected, f_reflected
            else:
                if f_reflected < worst_value and not duplicate_best:
                    # Outside contraction.
                    contracted, f_contracted = evaluate(
                        centroid + 0.5 * (reflected - centroid)
                    )
                    if (
                        f_contracted <= f_reflected
                        and not np.array_equal(contracted, best)
                    ):
                        simplex[-1], values[-1] = contracted, f_contracted
                    else:
                        shrink = True
                else:
                    # Inside contraction.  This is also used when clipping
                    # makes the reflected vertex identical to the best one;
                    # accepting that duplicate would collapse the simplex.
                    contracted, f_contracted = evaluate(
                        centroid + 0.5 * (worst - centroid)
                    )
                    if (
                        f_contracted < worst_value
                        and not np.array_equal(contracted, best)
                    ):
                        simplex[-1], values[-1] = contracted, f_contracted
                    else:
                        shrink = True

            if shrink:
                shrink_origin = simplex[0].copy()
                for i in range(1, simplex.shape[0]):
                    simplex[i], values[i] = evaluate(
                        shrink_origin + 0.5 * (simplex[i] - shrink_origin)
                    )

            iterations += 1

        return simplex, values, converged(simplex, values), iterations

    simplex, values = make_simplex(start)
    best_index = int(np.argmin(values))
    best_x = simplex[best_index].copy()
    best_value = float(values[best_index])

    iterations = 0
    restarted = False

    while True:
        simplex, values, did_converge, used = run(
            simplex, values, max_iter - iterations
        )
        iterations += used

        current_index = int(np.argmin(values))
        current_x = simplex[current_index].copy()
        current_value = float(values[current_index])
        if current_value < best_value:
            best_x = current_x.copy()
            best_value = current_value

        if iterations >= max_iter or not did_converge or restarted:
            break

        restarted = True
        simplex, values = make_simplex(current_x)

    return [float(component) for component in best_x], float(best_value)
