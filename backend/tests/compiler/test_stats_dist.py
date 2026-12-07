# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""stats_dist: the few distribution functions trend/forecast need, in pure Python (no scipy). Constants from scipy.stats."""
import pytest

from chartlane.compiler import stats_dist as sd


def test_known_values():
    assert sd.t_ppf(0.975, 10) == pytest.approx(2.2281388519649385, rel=1e-9)
    assert sd.t_sf(2.5, 7) == pytest.approx(0.020496109292876437, rel=1e-8)
    assert sd.f_sf(3.1, 2, 15) == pytest.approx(0.07467332435375194, rel=1e-8)
    assert sd.norm_ppf(0.95) == pytest.approx(1.644853626951472, rel=1e-9)
    assert sd.t_ppf(0.995, 3) == pytest.approx(5.840909309733352, rel=1e-9)
    assert sd.t_cdf(-1.2, 25) == pytest.approx(0.12069400587357021, rel=1e-8)


def test_symmetry_and_limits():
    assert sd.t_cdf(0.0, 5) == pytest.approx(0.5)
    assert sd.t_cdf(1.7, 9) + sd.t_cdf(-1.7, 9) == pytest.approx(1.0)
    assert sd.norm_cdf(0.0) == pytest.approx(0.5)
    assert sd.norm_ppf(0.5) == pytest.approx(0.0, abs=1e-12)
    assert sd.betainc(2.0, 3.0, 0.0) == 0.0 and sd.betainc(2.0, 3.0, 1.0) == 1.0
    assert sd.f_sf(0.0, 3, 10) == pytest.approx(1.0)


def test_ppf_inverts_cdf():
    for df in (1, 2, 5, 30, 200):
        for p in (0.01, 0.2, 0.5, 0.9, 0.995):
            assert sd.t_cdf(sd.t_ppf(p, df), df) == pytest.approx(p, abs=1e-9)
