# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Range of a measure filter: min / max of the AGGREGATED value at the sheet's level of detail (FL-11/12).

Tableau opens a measure filter on the range of SUM(Sales) per mark of the view (3 to 41M for SUM(Sales) per Category), not
on the range of the individual records. The probe is the sheet itself (same dimensions, so same level of detail), with the
measure pill added, the other filters applied as the mode says (relevant / context / database, as for filter cards) and
the filter on this very measure left out, so the range does not shrink as the user narrows it.
"""
from copy import deepcopy
from typing import Any, Dict, Optional

from .filter_values import MODES
from .sheet import compile_sheet

_ALIAS = "__chartlane_measure_range__"


def _same_measure(flt: dict, pill: dict) -> bool:
    other = flt.get("field")
    if not isinstance(other, dict):
        return False
    return (str(other.get("field")).casefold() == str(pill.get("field")).casefold()
            and str(other.get("agg") or "").upper() == str(pill.get("agg") or "").upper())


def measure_range(workbook: dict, sheet: dict, pill: dict, engine: Any, mode: str = "relevant",
                  parameter_values: Optional[dict] = None, viewer: Any = None) -> Dict[str, Any]:
    """{"min": number|None, "max": number|None, "count": marks with a value, "hasNull": bool} of `pill` per mark of `sheet`."""
    if mode not in MODES:
        raise ValueError("mode must be one of {}".format(", ".join(MODES)))
    if not isinstance(pill, dict) or not pill.get("field"):
        raise ValueError("pill must be a measure pill with a field")
    others = [f for f in (sheet.get("filters") or []) if not _same_measure(f, pill)]
    if mode == "context":
        others = [f for f in others if f.get("context")]
    elif mode == "database":
        others = []
    probe = deepcopy(sheet)
    probe.update(
        filters=others, sort=[], title="measure range",
        totals={"grandRow": False, "grandColumn": False, "subtotals": False},
    )
    for key in ("referenceLines", "trendLines", "forecast", "pages", "showEmpty", "showMissing"):
        probe.pop(key, None)
    probe["rows"] = list(probe.get("rows") or []) + [dict(pill, alias=_ALIAS)]
    result = compile_sheet(workbook, probe, parameter_values=parameter_values, engine=engine, viewer=viewer)
    columns = result["columns"]
    index = next((i for i, column in enumerate(columns) if column.get("name") == _ALIAS), None)
    if index is None:      # the sheet already shows this very pill, so the added copy was folded into it
        wanted = (str(pill.get("field")).casefold(), str(pill.get("agg") or "").upper())
        index = next((i for i, column in enumerate(columns)
                      if column.get("role") == "measure"
                      and (str(column.get("field")).casefold(), str(column.get("agg") or "").upper()) == wanted), None)
    if index is None:
        raise ValueError("The measure is not a plain measure of this sheet")
    values = [row[index] for row in result["rows"]]
    numbers = [v for v in values if isinstance(v, (int, float)) and not isinstance(v, bool)]
    return {"min": min(numbers) if numbers else None, "max": max(numbers) if numbers else None,
            "count": len(numbers), "hasNull": any(v is None for v in values)}


__all__ = ["measure_range"]
