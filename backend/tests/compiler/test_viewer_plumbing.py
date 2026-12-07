# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The signed-in viewer reaches USERNAME(), FULLNAME(), USERDOMAIN() and ISMEMBEROF() through compile_sheet."""
from chartlane.compiler.sheet import compile_sheet
from chartlane.identity import ANONYMOUS, ViewerContext

from .test_sheet import DS, calc, pill, sheet, workbook

PAT = ViewerContext(username="pat.jones", full_name="Pat Jones", domain="corp", groups=frozenset({"Analysts"}))


def _values(engine, formula, viewer):
    result = compile_sheet(workbook(calcs=[calc("Who", formula)]),
                           sheet(rows=[pill("Region"), pill("Who", discrete=True)]), engine=engine, viewer=viewer)
    index = [c.get("field") for c in result["columns"]].index("Who")
    return {row[index] for row in result["rows"]}


def test_username_comes_from_the_viewer(engine):
    assert _values(engine, "USERNAME()", PAT) == {"pat.jones"}


def test_fullname_and_domain(engine):
    assert _values(engine, "FULLNAME() + '@' + USERDOMAIN()", PAT) == {"Pat Jones@corp"}


def test_ismemberof_uses_groups(engine):
    assert _values(engine, "IF ISMEMBEROF('Analysts') THEN 'yes' ELSE 'no' END", PAT) == {"yes"}
    assert _values(engine, "IF ISMEMBEROF('Admins') THEN 'yes' ELSE 'no' END", PAT) == {"no"}


def test_no_viewer_is_anonymous(engine):
    assert _values(engine, "USERNAME()", None) == {""}
    assert _values(engine, "USERNAME()", ANONYMOUS) == {""}


def test_viewer_changes_the_result_per_call(engine):
    other = ViewerContext(username="sam", groups=frozenset())
    assert _values(engine, "USERNAME()", PAT) != _values(engine, "USERNAME()", other)
