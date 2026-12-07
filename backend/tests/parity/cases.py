# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""All conformance cases. Each cases_*.py file defines CASES_<GROUP>; ids are '<group>.<function>.<edge>'."""
from . import (cases_number, cases_string, cases_date, cases_logic, cases_agg, cases_tc, cases_lod,  # noqa: F401
               cases_user, cases_syntax, cases_rawsql)

CASES = []
for _m in (cases_number, cases_string, cases_date, cases_logic, cases_agg, cases_tc, cases_lod, cases_user,
           cases_syntax, cases_rawsql):
    CASES.extend(_m.CASES)

_ids = [c.id for c in CASES]
assert len(_ids) == len(set(_ids)), "duplicate case ids: %s" % sorted({i for i in _ids if _ids.count(i) > 1})
