# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Parity rewrites that make Trino/Postgres/Exasol/MySQL results equal DuckDB's (see parity_*.py)."""


class UnsupportedForDialect(ValueError):
    """The expression cannot be rendered correctly for this dialect (flagged, never silently wrong)."""


def adapt_parity(tree, dialect):
    from chartlane.compiler.dialects import parity_cast, parity_date, parity_date2, parity_math, parity_regex, parity_string
    if dialect == "duckdb":
        return tree
    for module in (parity_cast, parity_date2, parity_date, parity_math, parity_regex, parity_string):
        tree = module.adapt(tree, dialect)
    return parity_cast.finish(tree, dialect)
