# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Run conformance cases on DuckDB through the real compiler (translate_formula / compile_sheet).

`run_case` returns canonical rows [(dim values..., value)] sorted by the dims; `compare` checks them against the
case's expected value. tools/reference_workbook's comparer uses the same canonical rows for ChartLane's side.
"""
import datetime as dt
import decimal
import math
from typing import Any, List, Optional, Tuple

import duckdb

from chartlane.compiler.errors import FormulaError
from chartlane.compiler.sheet import compile_sheet
from chartlane.compiler.sheet_model import make_ctx
from chartlane.compiler.translate import translate_formula
from chartlane.data.engine import DuckDBEngine

from . import table
from .case import Case

DS = "ds_ref"
CALC = "Calc"


def make_engine():
    con = duckdb.connect()
    table.create(con)
    return DuckDBEngine(con, '"ref_facts"')


def _workbook(case: Case):
    calcs = [{"datasource": DS, "name": n, "formula": f} for n, f in case.helpers.items()]
    calcs.append({"datasource": DS, "name": CALC, "formula": case.formula})
    params = [{"name": n, "type": t, "value": v} for n, (t, v) in case.params.items()]
    datasource = {"id": DS, "name": "ref"}
    datasource.update(case.ds)
    return {"datasources": [datasource], "calcs": calcs, "parameters": params}


def pill(field, discrete=True, table_calc=None):
    return {"field": field, "agg": "NONE", "discrete": discrete, "date": None, "tableCalc": table_calc, "alias": None}


def sheet_spec(case: Case, dims: Tuple[str, ...]):
    return {
        "datasource": DS,
        "columns": [pill(c) for c in case.cols],
        "rows": [pill(d) for d in dims] + [pill(CALC, discrete=False, table_calc=case.compute)],
        "marks": {"type": "text", "color": None, "size": None, "shape": None, "angle": None,
                  "label": [], "detail": [], "tooltip": []},
        "measureValues": [], "filters": list(case.filters), "sort": [],
        "totals": {"grandRow": False, "grandColumn": False, "subtotals": False},
        "dualAxis": False, "format": {}, "title": case.id,
    }


def _clean(v):
    if isinstance(v, decimal.Decimal):
        return float(v)
    return v


def _typed(v, ctype):
    """compile_sheet serialises dates as ISO strings; turn them back by the column's declared type."""
    v = _clean(v)
    if isinstance(v, str) and ctype in ("date", "datetime"):
        try:
            return dt.date.fromisoformat(v) if ctype == "date" else dt.datetime.fromisoformat(v)
        except ValueError:
            return v
    return v


def _sort_key(row):
    return tuple((v is None, "" if v is None else (v if not isinstance(v, bool) else int(v))) for v in row)


def run_row(case: Case, engine, viewer=None):
    wb = _workbook(case)
    ctx = make_ctx(wb, {"datasource": DS}, engine)
    v = viewer or case.viewer
    if v is not None:
        ctx.viewer = v
    typed = translate_formula("[%s]" % CALC, ctx)
    cols, rows = engine.execute('SELECT "ID", %s FROM "ref_facts" ORDER BY "ID"' % typed.sql.sql(dialect="duckdb"))
    if typed.type == "boolean":     # databases without a boolean type answer 1/0
        rows = [(r[0], bool(r[1]) if isinstance(r[1], (int, float)) and not isinstance(r[1], bool) and r[1] in (0, 1) else r[1]) for r in rows]
    return [(r[0], _clean(r[1])) for r in rows], typed.type


def run_view(case: Case, engine, viewer=None):
    wb = _workbook(case)
    res = compile_sheet(wb, sheet_spec(case, case.dims), engine=engine)
    idx = {}
    for i, c in enumerate(res["columns"]):
        idx.setdefault(c.get("field"), i)
    di = [idx[d] for d in list(case.dims) + list(case.cols)]
    ci = idx[CALC]
    types = [c.get("type") for c in res["columns"]]
    rows = [tuple(_typed(r[i], types[i]) for i in di) + (_typed(r[ci], types[ci]),) for r in res["rows"]]
    return sorted(rows, key=_sort_key), res["columns"][ci].get("type")


def run_case(case: Case, engine=None, viewer=None):
    """-> (canonical rows, result type). Raises FormulaError/ValueError when the formula does not compile."""
    engine = engine or make_engine()
    if case.kind == "row":
        return run_row(case, engine, viewer)
    return run_view(case, engine, viewer)


def same(actual: Any, expected: Any, tol: float = 1e-9) -> bool:
    actual, expected = _clean(actual), _clean(expected)
    if expected is None or actual is None:
        return expected is None and actual is None
    if isinstance(expected, bool) or isinstance(actual, bool):
        return isinstance(expected, bool) and isinstance(actual, bool) and expected == actual
    if isinstance(expected, (int, float)):
        if not isinstance(actual, (int, float)):
            return False
        if isinstance(expected, float) and (math.isnan(expected) or math.isnan(actual)):
            return math.isnan(expected) and math.isnan(actual)
        return abs(actual - expected) <= tol * max(1.0, abs(expected))
    if isinstance(expected, dt.datetime) or isinstance(actual, dt.datetime):
        return type(actual) is type(expected) and actual == expected
    return type(actual) is type(expected) and actual == expected


def expected_rows(case: Case, rows: List[tuple]) -> List[tuple]:
    """Expand the case's `expect` to canonical rows aligned with the actual rows' dimension values."""
    nd = len(rows[0]) - 1 if rows else 0
    e = case.expect
    out = []
    for i, r in enumerate(rows):
        key = r[:nd]
        k1 = key[0] if nd == 1 else key
        if isinstance(e, dict):
            val = e[k1] if k1 in e else e.get(key, "<<missing>>")
        elif isinstance(e, list):
            val = e[i] if i < len(e) else "<<missing>>"
        else:
            val = e
        out.append(key + (val,))
    return out


def compare(case: Case, rows: List[tuple], rtype: Optional[str] = None) -> List[str]:
    """Differences between actual and expected, as readable lines (empty list = pass)."""
    problems = []
    if isinstance(case.expect, list) and len(case.expect) != len(rows):
        problems.append("expected %d rows, got %d" % (len(case.expect), len(rows)))
    if isinstance(case.expect, dict) and case.kind == "view" and len(case.expect) != len(rows):
        problems.append("expected %d rows, got %d: %r" % (len(case.expect), len(rows), rows))
    if isinstance(case.expect, dict) and case.kind == "row":
        rows_to_check = [r for r in rows if r[0] in case.expect]
    else:
        rows_to_check = rows
    for exp_row, row in zip(expected_rows(case, rows_to_check), rows_to_check):
        if exp_row[-1] == "<<missing>>":
            problems.append("no expectation for %r" % (row,))
        elif not same(row[-1], exp_row[-1], case.tol):
            problems.append("%r: got %r (%s), expected %r (%s)" % (
                row[:-1], row[-1], type(row[-1]).__name__, exp_row[-1], type(exp_row[-1]).__name__))
    if case.ftype and rtype and rtype != case.ftype:
        problems.append("result type %r, expected %r" % (rtype, case.ftype))
    return problems
