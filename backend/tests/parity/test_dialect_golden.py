# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Every conformance formula is rendered for Trino and Postgres through sqlglot and compared with a checked-in snapshot.

The snapshot (golden/trino.json) is reviewed by hand, not run against a Trino server here (M6 runs real Trino in Docker);
what this guards: the compiler emits dialect-neutral expressions, so a function change that suddenly leaks a DuckDB-only
function name into the Trino SQL, or silently changes the SQL, shows up in review.
Regenerate after an intended change:  UPDATE_GOLDEN=1 python -m pytest tests/parity/test_dialect_golden.py
"""
import json
import os
import re
from dataclasses import replace
from pathlib import Path

import pytest
import sqlglot
from sqlglot import exp

from chartlane.compiler.dialects import render as render_sql
from chartlane.compiler.sheet_model import make_ctx
from chartlane.compiler.translate import translate_formula

from . import runner
from .cases import CASES

DIALECTS = ["trino", "postgres"]
GOLDEN_DIR = Path(__file__).parent / "golden"
# functions that DuckDB has and Trino does not (or spells differently): must never appear in Trino SQL
DUCKDB_ONLY = {"STRPTIME", "TRY_STRPTIME", "STRFTIME", "ISODOW", "ISOYEAR", "EPOCH", "MAKE_DATE", "MAKE_TIME", "MAKE_TIMESTAMP",
               "DATE_PART", "DATEDIFF", "DATE_SUB", "REGEXP_FULL_MATCH", "REGEXP_EXTRACT_ALL", "LIST_VALUE", "STRING_SPLIT",
               "STRING_SPLIT_REGEX", "TRY_CAST_DOUBLE", "GREATEST_IGNORE_NULLS", "MEDIAN", "TODAY", "CURRENT_DATE()", "ANY_VALUE"}


POSTGRES_HAS = {"postgres": {"MAKE_DATE", "MAKE_TIME", "MAKE_TIMESTAMP", "DATE_PART"},   # these exist in Postgres
                "trino": {"REGEXP_EXTRACT_ALL", "ANY_VALUE"}}                            # and in Trino


# Known dialect gaps (documented in the hand-over): PROPER() is built from REGEXP_EXTRACT_ALL, which Postgres lacks
# (Postgres/Exasol have INITCAP with the same word rule; Trino/MySQL need an array/regex rewrite).
KNOWN_GAPS = {}
# flagged on purpose (UnsupportedForDialect), never a database error: PROPER has no exact Trino equivalent
UNSUPPORTED = {"trino": {"str.proper."}}


def _eligible(c):
    if c.kind == "error" or c.viewer is not None:
        return False
    if c.kind == "view" and (c.compute or "{" in c.formula):
        return False
    return True


ELIGIBLE = [c for c in CASES if _eligible(c)]


def render(case, dialect):
    engine = runner.make_engine()
    ctx = make_ctx(runner._workbook(case), {"datasource": runner.DS}, engine)
    ctx = replace(ctx, dialect=dialect)
    typed = translate_formula("[%s]" % runner.CALC, ctx)
    return render_sql(typed.sql.sql(dialect="duckdb"), dialect)   # the real path: DuckDB text parsed and rendered


def _all(dialect):
    out = {}
    for c in ELIGIBLE:
        try:
            out[c.id] = render(c, dialect)
        except Exception as e:  # noqa: BLE001  (a function that is not built yet shows up as an error entry, not a crash)
            out[c.id] = "ERROR: %s" % str(e)[:120]
    return out


@pytest.fixture(scope="module", params=DIALECTS)
def rendered(request):
    return request.param, _all(request.param)


def test_golden_snapshot(rendered):
    dialect, now = rendered
    path = GOLDEN_DIR / ("%s.json" % dialect)
    if os.environ.get("UPDATE_GOLDEN"):
        path.write_text(json.dumps(now, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
    golden = json.loads(path.read_text())
    diffs = ["%s\n   golden: %s\n   now:    %s" % (k, golden.get(k), v) for k, v in sorted(now.items()) if golden.get(k) != v]
    assert not diffs, "%s SQL changed for %d case(s); review and regenerate with UPDATE_GOLDEN=1\n%s" % (dialect, len(diffs), "\n".join(diffs[:8]))


def test_every_formula_renders(rendered):
    dialect, now = rendered
    flagged = UNSUPPORTED.get(dialect, set())
    broken = {k: v for k, v in now.items() if v.startswith("ERROR:") and not any(k.startswith(p) for p in flagged)}
    assert not broken, (dialect, broken)


def test_sql_parses_and_has_no_duckdb_only_functions(rendered):
    dialect, now = rendered
    problems = []
    for cid, sql in now.items():
        if sql.startswith("ERROR:") or (dialect in KNOWN_GAPS and KNOWN_GAPS[dialect].search(cid)):
            continue
        sqlglot.parse_one(sql, read=dialect)   # must parse
        for name in set(re.findall(r"\b([A-Za-z_][A-Za-z0-9_]*)\s*\(", sql)):
            if name.upper() in DUCKDB_ONLY and name.upper() not in POSTGRES_HAS.get(dialect, ()):
                problems.append("%s [%s] uses %s: %s" % (cid, dialect, name, sql[:100]))
    assert not problems, "\n".join(problems[:10])
