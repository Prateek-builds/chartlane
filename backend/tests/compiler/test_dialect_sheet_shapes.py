# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""final-16: the SQL of eight sheet shapes renders into valid text for every dialect (no duplicated NULLS clause, parseable)."""
import re

import pytest
import sqlglot

from chartlane.compiler.dialects import DIALECTS, render
from chartlane.compiler.sheet import compile_sheet

from .shapes import shapes, wb


@pytest.mark.parametrize("dialect", [d for d in DIALECTS])
@pytest.mark.parametrize("name", sorted(shapes()))
def test_rendered_sql_is_valid_for_the_dialect(engine, name, dialect):
    result = compile_sheet(wb(), shapes()[name], engine=engine)
    texts = [result["sql"]]
    text = render(result["sql"], dialect)
    assert not re.search(r"NULLS\s+(FIRST|LAST)\s+NULLS\s+(FIRST|LAST)", text, re.I), text
    if dialect == "mysql":
        assert "NULLS FIRST" not in text.upper() and "NULLS LAST" not in text.upper(), text
    sqlglot.parse_one(text, read=dialect)           # parseable by the target dialect's own grammar


def test_postgres_descending_sort_has_one_nulls_clause():
    text = render("SELECT a FROM t ORDER BY a DESC", "postgres")
    assert text.upper().count("NULLS") == 1 and text.upper().endswith("NULLS LAST")
    text = render("SELECT a FROM t ORDER BY a DESC LIMIT 3", "postgres")
    assert text.upper().count("NULLS") == 1
