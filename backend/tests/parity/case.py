# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""One conformance case = one Tableau calculated field with the value Tableau gives for it.

kind "row"    row-level calc evaluated on every ref_facts row (view: ID on Rows, the calc as text).
              expect: scalar (same on every row) | list of 12 (by ID order) | dict {ID: value}.
kind "view"   aggregate / table-calc / LOD calc evaluated in a view: `dims` on Rows, `cols` on Columns,
              optional `filters` (sheet-spec filter dicts), optional `compute` (table-calc addressing:
              {"computeUsing": "fields", "fields": ["K"]}, or "table_down" ...).
              expect: scalar (no dims) | dict {dim value or tuple: value} | list (rows ordered by dims ascending).
kind "error"  the formula must be rejected by the compiler (Tableau reports an invalid calculation).
`confirm=True` marks an expected value that is the best reading of Tableau's documentation and must be
confirmed by the real Tableau results; the comparer lists those separately when they differ.
`tableau=False` keeps a case out of the Tableau reference workbook (ChartLane-only behaviour, e.g. ViewerContext).
"""
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple


@dataclass
class Case:
    id: str
    formula: str
    expect: Any = None
    kind: str = "row"
    dims: Tuple[str, ...] = ()
    cols: Tuple[str, ...] = ()
    filters: List[dict] = field(default_factory=list)
    compute: Optional[dict] = None
    params: Dict[str, Tuple[str, Any]] = field(default_factory=dict)   # name -> (type, value)
    helpers: Dict[str, str] = field(default_factory=dict)             # extra calcs the formula refers to
    ftype: Optional[str] = None            # expected result type: integer|real|string|boolean|date|datetime
    tol: float = 1e-9
    confirm: bool = False
    tableau: bool = True
    viewer: Any = None                     # ViewerContext for user-function cases
    error: str = ""                        # kind "error": substring of the expected message ("" = any)
    ds: Dict[str, Any] = field(default_factory=dict)      # extra data source keys: startOfWeek, fiscalYearStart ...
    note: str = ""
    xfail: str = ""                       # known gap: the case is expected to fail; the reason says why (strict: a pass is flagged)

    @property
    def group(self) -> str:
        return self.id.split(".")[0]


def R(id, formula, expect, ftype=None, **kw):
    """Row-level case."""
    return Case(id, formula, expect, "row", ftype=ftype, **kw)


def V(id, formula, expect, dims=(), ftype=None, **kw):
    """View-level case (aggregates, table calcs, LODs)."""
    return Case(id, formula, expect, "view", dims=tuple(dims), ftype=ftype, **kw)


def E(id, formula, error="", **kw):
    """The formula must not compile."""
    return Case(id, formula, None, "error", error=error, tableau=False, **kw)
