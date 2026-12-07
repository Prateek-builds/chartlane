# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M5n: the real-database parity failures of the live-database matrix, pinned as render-level golden checks.

Each row: (dialect, case id, regexes the rendered SQL must match, regexes it must not match).
The SQL is what the compiler + dialect adapters send for that parity case (tests/parity/cases_*.py); the live rerun on
Postgres, Trino and MySQL (tests/connectors/test_live_parity_matrix.py) is the semantic proof.
"""
import re

import pytest

from tests.connectors.test_live_parity_matrix import custom_sql
from tests.parity import runner
from tests.parity.cases import CASES
from chartlane.compiler.dialects.parity import UnsupportedForDialect
from chartlane.connectors.base import QueryResult
from chartlane.data.run import RenderingEngine

BY_ID = {c.id: c for c in CASES}


class _Rec:
    def __init__(self):
        self.text = ""

    def execute(self, text):
        from tests.parity import table
        if "1 = 0" in text:
            return QueryResult(columns=list(table.COLUMNS), types=[table.TYPES[c] for c in table.COLUMNS], rows=[])
        self.text = text
        raise RuntimeError("recorded")


def rendered(dialect, case_id):
    case, rec = BY_ID[case_id], _Rec()
    rows = custom_sql(dialect)
    try:
        runner.run_case(case, RenderingEngine(rec, dialect, custom_sql=rows), viewer=case.viewer)
    except (RuntimeError, ValueError) as exc:
        if not rec.text:
            raise
    text = rec.text.replace(rows, "<ROWS>")
    return text.split("SELECT", 1)[-1] if rec.text else ""


# (dialect, case id, must match, must not match)
RULES = [
    # ---- Postgres ----
    ("postgres", "str.split.first", [r"STRING_TO_ARRAY\("], [r"\bSPLIT\("]),
    ("postgres", "str.findnth.second", [r"STRING_TO_ARRAY\("], [r"\bSPLIT\("]),
    ("postgres", "date.datepart.dayofyear", [r"EXTRACT\(DOY FROM"], [r"DAY_OF_YEAR"]),
    ("postgres", "date.maketime.hour", [r"MAKE_TIME\(\(SELECT CAST\(\(14\) AS (INT|INTEGER)\)\)"], [r"AS BIGINT\)\)?, \(?SELECT CAST\(\(52\)"]),
    ("postgres", "num.op.mod_zero", [r"NULLIF\("], []),
    ("postgres", "num.square.null", [r"CAST\(NULL AS"], [r"\(NULL\) \* \(NULL\)"]),
    ("postgres", "date.dateparse.datetime_12h", [r"HH12:MI (AM|PM)"], [r"%p"]),
    ("postgres", "type.int.from_bad_string", [r"PG_INPUT_IS_VALID\(", r"CASE WHEN"], []),
    ("postgres", "type.float.from_bad_string", [r"PG_INPUT_IS_VALID\("], []),
    ("postgres", "num.round.field", [r"ROUND\(CAST\(.* AS (NUMERIC|DECIMAL)"], []),
    ("postgres", "date.dateparse.invalid_month", [r"CAST\(NULL AS TIMESTAMP\)"], [r"TO_TIMESTAMP"]),
    ("postgres", "date.dateparse.field", [r"~ '\^\\s\*\\d\{4\}", r"THEN TO_TIMESTAMP"], []),
    ("postgres", "date.date.invalid_day", [r"PG_INPUT_IS_VALID\(", r"'date'"], []),
    ("postgres", "date.dateparse.month_name", [r"TO_TIMESTAMP"], [r"CAST\(NULL AS TIMESTAMP\)"]),
    ("postgres", "date.dateparse.month_abbrev", [r"TO_TIMESTAMP"], [r"CAST\(NULL AS TIMESTAMP\)"]),
    ("postgres", "date.dateparse.weekday_name", [r"TO_TIMESTAMP"], [r"CAST\(NULL AS TIMESTAMP\)"]),
    ("postgres", "date.datetime.invalid", [r"PG_INPUT_IS_VALID\(.*'timestamp'"], [r"CAST\('hello' AS TIMESTAMP\)"]),
    # ---- Trino ----
    ("trino", "num.op.mod_zero", [r"NULLIF\("], []),
    ("trino", "num.square.null", [r"CAST\(NULL AS DOUBLE\)"], [r"\(NULL\) \* \(NULL\)"]),
    ("trino", "str.ascii.upper", [r"CODEPOINT\("], [r"\bASCII\("]),
    ("trino", "str.findnth.second", [r"SLICE\("], [r"\[1:"]),
    ("trino", "str.left.null", [r"CAST\(NULL AS VARCHAR\)"], []),
    ("trino", "str.mid.null", [r"CAST\(NULL AS VARCHAR\)"], []),
    ("trino", "str.space.three", [r"LPAD\(''"], [r"REPEAT\(' '"]),
    ("trino", "date.maketime.hour", [r"FORMAT\("], [r"TIME_FROM_PARTS"]),
    ("trino", "regex.replace.backref", [r"\$2, \$1"], [r"\\2, \\1"]),
    # ---- MySQL ----
    ("mysql", "date.dateadd.month", [r"DATE_ADD\(", r"INTERVAL"], [r"INTERVAL '1' MONTH \*"]),
    ("mysql", "date.dateadd.day", [r"DATE_ADD\("], [r"INTERVAL '1' DAY \*"]),
    ("mysql", "date.datediff.minute", [r"TIMESTAMPDIFF\(MINUTE"], [r"DATEDIFF\(CAST\(DATE_FORMAT"]),
    ("mysql", "date.datediff.second", [r"TIMESTAMPDIFF\(SECOND"], []),
    ("mysql", "type.int.from_bad_string", [r"REGEXP", r"CASE WHEN"], []),
    ("mysql", "type.float.from_bad_string", [r"REGEXP"], []),
    ("mysql", "str.char.upper", [r"(USING|CHARACTER SET) utf8mb4"], []),
    ("mysql", "str.char.accent", [r"UNHEX\(LPAD\(HEX\("], [r"CHAR\(\(233\) USING"]),
    ("trino", "date.makedatetime.basic", [r"CAST\(.*AS VARCHAR\).* AS TIMESTAMP"], [r"AS DATE\) \+ CAST", r"AS DATE\)\) \+ "]),
    ("mysql", "str.ascii.accent", [r"ORD\(CONVERT\(.* USING utf32"], []),
    ("mysql", "regex.replace.backref", [r"\$2, \$1", r"'c'\)"], [r"\\\\2, \\\\1"]),
    ("mysql", "agg.corr.pairs", [r"STDDEV_POP"], [r"\bCORR\("]),
    ("mysql", "agg.covar.sample", [r"SUM\("], [r"COVAR_SAMP"]),
    ("mysql", "agg.covarp.population", [r"AVG\("], [r"COVAR_POP"]),
    ("mysql", "num.pi", [r"ACOS\(-1\)"], [r"\bPI\(\)"]),
    ("mysql", "num.round.field", [r"ROUND\(CAST\(.* AS DECIMAL"], []),
    ("mysql", "agg.avg.all", [r"AVG\(CAST\(.* AS DOUBLE\)\)"], []),
    ("mysql", "num.op.int_field_div_field", [r"CAST\(.* AS DOUBLE\) /"], []),
]
# flagged as unsupported on purpose (like MySQL's PROPER): never a database error
UNSUPPORTED = [("mysql", "str.split.first"), ("mysql", "str.findnth.second"), ("trino", "str.proper.docs")]
# a date plus a number is a date plus that many days on every database
DATE_PLUS_INT = [("trino", "date.op.add_days"), ("trino", "date.op.sub_days"), ("mysql", "date.op.add_days"),
                 ("mysql", "date.op.sub_days"), ("postgres", "date.op.add_days")]


@pytest.mark.parametrize("dialect,case_id,must,must_not", RULES, ids=["%s-%s" % (r[0], r[1]) for r in RULES])
def test_rendered_sql(dialect, case_id, must, must_not):
    text = rendered(dialect, case_id)
    assert text, "no SQL was produced for " + case_id
    for pattern in must:
        assert re.search(pattern, text, re.I | re.S), "missing %s in: %s" % (pattern, text[:600])
    for pattern in must_not:
        assert not re.search(pattern, text, re.S), "still has %s in: %s" % (pattern, text[:600])


@pytest.mark.parametrize("dialect,case_id", UNSUPPORTED, ids=["%s-%s" % u for u in UNSUPPORTED])
def test_flagged_unsupported(dialect, case_id):
    with pytest.raises(UnsupportedForDialect):
        runner.run_case(BY_ID[case_id], RenderingEngine(_Rec(), dialect, custom_sql=custom_sql(dialect)))


@pytest.mark.parametrize("dialect,case_id", DATE_PLUS_INT, ids=["%s-%s" % u for u in DATE_PLUS_INT])
def test_date_plus_number_is_dateadd(dialect, case_id):
    text = rendered(dialect, case_id)
    assert re.search(r"DATE_ADD|INTERVAL|DATEADD", text, re.I), text[:400]
    assert not re.search(r"\)\s*[+-]\s*1\b\s+FROM", text), text[:400]


# ---- Postgres plans constant expressions eagerly (live-database rerun): a guard around a literal must not be folded ----
@pytest.mark.parametrize("case_id", ["date.date.invalid_string", "date.date.invalid_day",
                                     "date.makedate.invalid_day", "date.isdate.text", "type.int.from_bad_string"])
def test_postgres_guarded_literals_are_not_constant_folded(case_id):
    text = rendered("postgres", case_id)
    # the string literal reaching a risky CAST / TO_TIMESTAMP / MAKE_DATE sits in a scalar subselect (evaluated only when reached)
    assert re.search(r"\(SELECT ", text), text[:500]
    assert not re.search(r"CAST\('[^']*' AS (DATE|DOUBLE PRECISION|TIMESTAMP)\)", text), text[:500]
    assert not re.search(r"TO_TIMESTAMP\(CAST\('", text), text[:500]
