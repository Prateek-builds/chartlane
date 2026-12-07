# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""docs/function-coverage.md stays honest: functions it marks exists/fixed/new are registered and covered by a case."""
import re
from pathlib import Path

from chartlane.compiler import registry

from .cases import CASES

DOC = Path(__file__).resolve().parents[3] / "docs" / "function-coverage.md"
STATUSES = ("exists", "fixed", "new")


def _rows():
    for line in DOC.read_text().splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 2 and cells[1] in STATUSES + ("not needed", "extension"):
            yield cells[0], cells[1]


def _names(cell):
    out = []
    for part in re.split(r",\s*", cell):
        m = re.match(r"^([A-Z][A-Z0-9_]*)(\*)?\b", part.strip())
        if m and re.fullmatch(r"[A-Z][A-Z0-9_]*", m.group(1)):
            out.append(m.group(1))
    return out


def test_every_supported_function_is_registered_and_covered():
    text = " ".join(c.formula.upper() for c in CASES)
    missing, uncovered = [], []
    for cell, status in _rows():
        if status not in STATUSES:
            continue
        for name in _names(cell):
            if name in ("IF", "CASE", "AND", "OR", "NOT", "IN", "ELSEIF", "ELSE", "END", "THEN", "WHEN", "ISDATE") or "…" in cell:
                continue
            if registry.get(name) is None:
                missing.append(name)
            elif not re.search(r"\b%s\(" % name, text):
                uncovered.append(name)
    assert not missing, "marked supported but not registered: %s" % sorted(set(missing))
    assert not uncovered, "registered but no parity case: %s" % sorted(set(uncovered))


def test_every_registered_function_is_in_the_matrix():
    doc = DOC.read_text().upper()
    unlisted = [n for n in registry.FUNCTIONS if not re.search(r"\b%s\b" % re.escape(n), doc)]
    assert not unlisted, "registered but not in docs/function-coverage.md: %s" % unlisted
