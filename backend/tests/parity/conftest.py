# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""`pytest tests/parity --cases REGEX` runs only the cases whose id matches (used by the forge tasks)."""
import re


def pytest_addoption(parser):
    parser.addoption("--cases", default="", help="regex on case ids")


def pytest_collection_modifyitems(config, items):
    pat = config.getoption("--cases")
    if not pat:
        return
    rx = re.compile(pat)
    keep, drop = [], []
    for it in items:
        m = re.search(r"\[(.*)\]$", it.name)
        (keep if (m and rx.search(m.group(1))) else drop).append(it)
    if drop:
        config.hook.pytest_deselected(items=drop)
    items[:] = keep
