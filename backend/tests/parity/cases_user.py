# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""User functions read the ViewerContext (backend/chartlane/identity.py): USERNAME() = username, FULLNAME() = full_name,
USERDOMAIN() = domain, ISMEMBEROF(g) = g in groups (the built-in group 'All Users' always matches a signed-in user).
ChartLane-only: the Tableau reference workbook cannot know the viewer, so these stay out of it (tableau=False)."""
from chartlane.identity import ANONYMOUS, ViewerContext

from .case import E, R

PAT = ViewerContext(username="pat.jones", full_name="Pat Jones", domain="corp", groups=frozenset({"Analysts", "Finance"}))
KW = dict(tableau=False, viewer=PAT)

CASES = [
    R("user.username", "USERNAME()", "pat.jones", "string", **KW),
    R("user.fullname", "FULLNAME()", "Pat Jones", "string", **KW),
    R("user.userdomain", "USERDOMAIN()", "corp", "string", **KW),
    R("user.ismemberof.yes", "ISMEMBEROF('Analysts')", True, "boolean", **KW),
    R("user.ismemberof.no", "ISMEMBEROF('Nobody')", False, "boolean", **KW),
    R("user.ismemberof.case_sensitive", "ISMEMBEROF('analysts')", False, **KW, confirm=True),
    R("user.ismemberof.all_users", "ISMEMBEROF('All Users')", True, **KW, confirm=True),
    R("user.isusername.yes", "ISUSERNAME('pat.jones')", True, "boolean", **KW),
    R("user.isusername.no", "ISUSERNAME('someone.else')", False, **KW),
    R("user.isfullname.yes", "ISFULLNAME('Pat Jones')", True, "boolean", **KW),
    R("user.isfullname.no", "ISFULLNAME('Someone')", False, **KW),
    R("user.row_security_pattern", "IF ISMEMBEROF('Finance') OR [Grp] = 'A' THEN [N] ELSE 0 END",
      [10, 20, 30, 40, 5, 15, 0, -5, 7, 7, 7, 100], **KW),
    R("user.row_security_filter_pattern", "[Cat] = USERNAME()", [False] * 11 + [None], **KW),
    R("user.concat", "FULLNAME() + ' (' + USERNAME() + ')'", "Pat Jones (pat.jones)", **KW),
    R("user.anonymous_username", "USERNAME()", "", "string", tableau=False, viewer=ANONYMOUS),
    R("user.anonymous_not_member", "ISMEMBEROF('Analysts')", False, tableau=False, viewer=ANONYMOUS),
    E("user.err.username_with_args", "USERNAME('x')"),
    E("user.err.ismemberof_no_args", "ISMEMBEROF()"),
]
