# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Members of a filter card: all values in the database, in the context, or only the relevant ones.

Tableau's filter cards offer "Only relevant values" (respect the other filters of the sheet), "All values in context"
(respect only context and data source filters) and "All values in database" (nothing but the data source filters).
"""
from typing import Any, Dict, Optional

from .sheet import compile_sheet

MODES = ("relevant", "context", "database")


def _same_field(flt: dict, pill: dict) -> bool:
    other = (flt.get("field") or {}).get("field") if isinstance(flt.get("field"), dict) else None
    return other is not None and str(other).casefold() == str(pill.get("field")).casefold()


def filter_values(workbook: dict, sheet: dict, pill: dict, engine: Any, mode: str = "relevant", limit: int = 1000,
                  parameter_values: Optional[dict] = None, viewer: Any = None) -> Dict[str, Any]:
    """Distinct members of `pill` for a filter card: {"values": [...], "hasNull": bool, "truncated": bool}."""
    if mode not in MODES:
        raise ValueError("mode must be one of {}".format(", ".join(MODES)))
    others = [f for f in (sheet.get("filters") or []) if not _same_field(f, pill)]
    if mode == "context":
        others = [f for f in others if f.get("context")]
    elif mode == "database":
        others = []
    member = dict(pill, agg="NONE", discrete=True, tableCalc=None)
    probe = {
        "datasource": sheet["datasource"], "columns": [], "rows": [member],
        "marks": {"type": "text", "color": None, "size": None, "shape": None, "angle": None, "label": [], "detail": [], "tooltip": []},
        "measureValues": [], "filters": others, "sort": [], "totals": {"grandRow": False, "grandColumn": False, "subtotals": False},
        "dualAxis": False, "format": {}, "title": "filter values",
    }
    result = compile_sheet(workbook, probe, parameter_values=parameter_values, engine=engine, viewer=viewer)
    values = [row[0] for row in result["rows"]]
    has_null = any(value is None for value in values)
    members = sorted((value for value in values if value is not None), key=lambda v: (str(type(v)), v))
    return {"values": members[:limit], "hasNull": has_null, "truncated": len(members) > limit}


__all__ = ["MODES", "filter_values"]
