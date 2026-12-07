# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Rendering guarantees per dialect for the functions where databases differ (no database needed)."""
import pytest
from sqlglot import exp

from chartlane.compiler import registry
from chartlane.compiler.dialects import render
from chartlane.compiler.funcdef import Ctx


class _Rendered:
    """The compiler emits DuckDB SQL text that render() parses: test that real path."""

    def __init__(self, tree):
        self.text = tree.sql(dialect="duckdb")


def _sql(name, *args):
    return _Rendered(registry.get(name).build(list(args), Ctx()))


_render = render


def render(tree, dialect):  # noqa: F811
    return _render(tree.text, dialect)


X, S = exp.column("x"), exp.column("s")


@pytest.mark.parametrize("dialect", ["trino", "postgres", "exasol"])
def test_median_is_exact(dialect):
    for tree in (_sql("MEDIAN", X), _sql("PERCENTILE", X, exp.Literal.number(0.9))):
        text = render(tree, dialect).upper()
        assert "APPROX" not in text, text
    if dialect == "trino":
        assert "ARRAY_SORT" in render(_sql("MEDIAN", X), dialect).upper()
    else:
        assert "PERCENTILE_CONT" in render(_sql("MEDIAN", X), dialect).upper()


@pytest.mark.parametrize("dialect", ["trino", "postgres", "exasol", "mysql"])
def test_regexp_replace_global(dialect):
    text = render(_sql("REGEXP_REPLACE", S, exp.Literal.string("a"), exp.Literal.string("b")), dialect).upper()
    assert "REGEXP_REPLACE" in text
    if dialect in ("trino", "exasol", "mysql"):
        assert "'G'" not in text, text


@pytest.mark.parametrize("dialect", ["trino", "postgres", "duckdb"])
def test_regexp_extract_nth_renders(dialect):
    tree = _sql("REGEXP_EXTRACT_NTH", S, exp.Literal.string("(a)(b)"), exp.Literal.number(2))
    assert render(tree, dialect)


@pytest.mark.parametrize("dialect", ["exasol", "mysql"])
def test_regexp_extract_nth_is_refused_where_groups_cannot_be_extracted(dialect):
    # these databases cannot return a capture group: never silently return the whole match
    from chartlane.compiler.dialects.parity import UnsupportedForDialect

    tree = _sql("REGEXP_EXTRACT_NTH", S, exp.Literal.string("(a)(b)"), exp.Literal.number(2))
    with pytest.raises(UnsupportedForDialect):
        render(tree, dialect)


def test_trino_date_parse_never_raises():
    for name, args in (("DATE", [S]), ("DATETIME", [S]), ("ISDATE", [S]), ("DATEPARSE", [exp.Literal.string("yyyy-MM-dd"), S])):
        text = render(_sql(name, *args), "trino").upper()
        if "DATE_PARSE" in text:
            assert "TRY(DATE_PARSE" in text.replace(" ", ""), (name, text)


@pytest.mark.parametrize("dialect", ["postgres", "exasol"])
def test_proper_is_initcap_where_the_word_rule_matches(dialect):
    text = render(_sql("PROPER", S), dialect).upper()
    assert "INITCAP(" in text and "REGEXP_EXTRACT_ALL" not in text, text


def test_proper_is_refused_on_mysql():
    from chartlane.compiler.dialects.parity import UnsupportedForDialect

    with pytest.raises(UnsupportedForDialect):
        render(_sql("PROPER", S), "mysql")
