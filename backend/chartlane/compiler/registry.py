# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""All Tableau-style functions, merged from the fn_*.py modules (missing modules are skipped)."""
import importlib
from typing import Dict, Optional

from chartlane.compiler.funcdef import FuncDef

MODULES = ["fn_string", "fn_regex", "fn_number", "fn_now", "fn_dateconv", "fn_datepart", "fn_datetrunc", "fn_dateadd", "fn_datediff", "fn_dateparts", "fn_logic", "fn_user", "fn_rawsql",
           "fn_aggregate", "fn_tablecalc", "fn_tablecalc_ext", "fn_previous", "fn_setrank"]


def _load() -> Dict[str, FuncDef]:
    out: Dict[str, FuncDef] = {}
    for m in MODULES:
        try:
            mod = importlib.import_module("chartlane.compiler." + m)
        except ImportError:
            continue
        out.update(getattr(mod, "FUNCS", {}))
    return out


FUNCTIONS: Dict[str, FuncDef] = _load()


def get(name: str) -> Optional[FuncDef]:
    return FUNCTIONS.get(name.upper())
