# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Q4: M5's whole conformance matrix (tests/parity/cases_*.py, ~830 cases) on every reachable database.

The 12-row `ref_facts` table is sent as literal rows through custom SQL (no DDL), the case's calculation is compiled
by the real compiler, rendered for the dialect (RenderingEngine) and executed on the database; the answer is compared
with the Tableau value stored in the case, exactly as tests/parity/test_parity.py does for DuckDB.
Per database (skipped when not reachable; same env vars as test_live_sheet_shapes.py):
  CHARTLANE_TEST_POSTGRES_URL, CHARTLANE_TEST_TRINO_URL, CHARTLANE_TEST_MYSQL_URL, CHARTLANE_TEST_EXASOL_URL
Outcomes: pass | skip "unsupported on <dialect>" (chartlane raised UnsupportedForDialect: explicit, never silently wrong) |
skip "known engine gap" (case.xfail, tracked by tests/parity) | FAIL = a real divergence of that database from DuckDB/Tableau.
"""
import re

import pytest

from chartlane.compiler.dialects.parity import UnsupportedForDialect
from chartlane.connectors.base import QueryResult
from chartlane.data.run import RenderingEngine

from tests.connectors.test_live_sheet_shapes import CONNECT
from tests.parity import runner, table
from tests.parity.cases import CASES

# A live database compares strings with ITS collation (Tableau does the same on a live source: checklist D26). These cases
# assert Tableau-extract / DuckDB binary comparison and cannot hold there.
COLLATION = {
    "mysql": {"str.cmp.upper_before_lower", "str.cmp.eq_case_sensitive", "str.contains.case_sensitive", "str.endswith.case_sensitive",
              "str.find.case_sensitive", "logic.in.strings_case_sensitive", "regex.match.case_sensitive"},
    "postgres": {"str.cmp.upper_before_lower"},
}
# RAWSQL fragments are database-native text; this case's fragment is DuckDB syntax (`date + 1`)
RAWSQL_DUCKDB_SYNTAX = {"rawsql.date.from_field"}

DIALECTS = ["duckdb", "postgres", "trino", "mysql", "exasol"]


def _sql_type(dialect, ttype):
    base = {"integer": "BIGINT", "string": "VARCHAR(100)", "real": "DOUBLE", "date": "DATE", "datetime": "TIMESTAMP", "boolean": "BOOLEAN"}[ttype]
    if dialect == "postgres" and ttype == "real":
        return "DOUBLE PRECISION"
    if dialect == "mysql":
        return {"integer": "SIGNED", "string": "CHAR(100)", "real": "DOUBLE", "date": "DATE", "datetime": "DATETIME", "boolean": "SIGNED"}[ttype]
    return base


def _literal(dialect, ttype, value):
    if value is None:
        return "CAST(NULL AS %s)" % _sql_type(dialect, ttype)
    if ttype == "string":
        return "'%s'" % value.replace("'", "''")
    if ttype == "date":
        return "DATE '%s'" % value.isoformat()
    if ttype == "datetime":
        return "TIMESTAMP '%s'" % value.strftime("%Y-%m-%d %H:%M:%S")
    if ttype == "boolean":
        return ("1" if value else "0") if dialect == "mysql" else ("TRUE" if value else "FALSE")
    if ttype == "real":
        return "CAST(%r AS DOUBLE)" % value if dialect == "mysql" else repr(float(value))
    return repr(value)


def custom_sql(dialect):
    selects = []
    for row in table.ROWS:
        cells = ["%s AS %s" % (_literal(dialect, table.TYPES[c], v), ("`%s`" if dialect == "mysql" else '"%s"') % c) for c, v in zip(table.COLUMNS, row)]
        selects.append("SELECT " + ", ".join(cells) + (" FROM DUAL" if dialect == "exasol" else ""))
    return " UNION ALL ".join(selects)


_REF = re.compile(r'\b(FROM|JOIN)\s+[`"]?ref_facts[`"]?', re.I)


class _Runner:
    """Row-level cases (tests/parity/runner.py::run_row) select FROM "ref_facts" directly: point that name at the literal rows."""

    def __init__(self, run, dialect):
        self.run, self.dialect = run, dialect
        self.relation = "(%s) AS ref_facts" % custom_sql(dialect)

    def execute(self, text):
        if "1 = 0" in text:
            return QueryResult(columns=list(table.COLUMNS), types=[table.TYPES[c] for c in table.COLUMNS], rows=[])
        text = _REF.sub(lambda m: "%s %s" % (m.group(1), self.relation), text)
        columns, rows = self.run(text)
        return QueryResult(columns=columns, types=["string"] * len(columns), rows=rows)


@pytest.fixture(scope="module", params=DIALECTS)
def live(request):
    dialect = request.param
    try:
        run = CONNECT[dialect]()
    except Exception as exc:
        pytest.skip("%s is not reachable: %s" % (dialect, str(exc)[:80]))
    return dialect, RenderingEngine(_Runner(run, dialect), dialect, custom_sql=custom_sql(dialect))


@pytest.mark.parametrize("case", CASES, ids=[c.id for c in CASES])
def test_matrix_case_on(case, live):
    dialect, engine = live
    if case.xfail:
        pytest.skip("known engine gap (tests/parity): " + case.xfail)
    if case.id in COLLATION.get(dialect, ()):
        pytest.skip("database collation decides (D26)")
    if case.id in RAWSQL_DUCKDB_SYNTAX and dialect in ("trino", "mysql"):
        pytest.skip("RAWSQL fragment is written in DuckDB syntax; real fragments are database-native")
    if case.kind == "error":
        pytest.skip("compile-time rejection: covered by tests/parity on DuckDB")
    try:
        rows, rtype = runner.run_case(case, engine, viewer=case.viewer)
    except UnsupportedForDialect as exc:
        pytest.skip("unsupported on %s: %s" % (dialect, str(exc)[:100]))
    problems = runner.compare(case, rows, rtype)
    assert not problems, "[%s] %s" % (dialect, "\n".join(problems))
