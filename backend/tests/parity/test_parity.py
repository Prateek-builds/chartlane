# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Conformance suite: every case in cases_*.py runs through the compiler on DuckDB."""
import pytest

from chartlane.compiler.errors import FormulaError

from . import runner
from .cases import CASES


@pytest.fixture(scope="module")
def engine():
    return runner.make_engine()


@pytest.mark.parametrize("case", CASES, ids=[c.id for c in CASES])
def test_case(case, engine, request):
    if case.xfail:
        request.applymarker(pytest.mark.xfail(reason=case.xfail, strict=True))
    if case.kind == "error":
        with pytest.raises((FormulaError, ValueError)) as err:
            runner.run_case(case, engine)
        assert case.error.lower() in str(err.value).lower()
        return
    rows, rtype = runner.run_case(case, engine)
    problems = runner.compare(case, rows, rtype)
    assert not problems, "\n".join(problems)
