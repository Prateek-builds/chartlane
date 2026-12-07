# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.formula import rename_refs

C = {"Calculation_1": "Profit Ratio", "Calculation_2": "Net (adj)"}
P = {"Parameter 1": "Top N"}


def r(f):
    return rename_refs(f, C, P)


def test_calc_and_parameter_refs_renamed():
    assert r("SUM([Calculation_1]) / [Parameters].[Parameter 1]") == "SUM([Profit Ratio]) / [Parameters].[Top N]"
    assert r("[Calculation_2] + 1") == "[Net (adj)] + 1"


def test_bare_parameter_name_is_renamed_unknown_untouched():
    assert r("[Parameter 1] + [Sales] + [Other Calc]") == "[Top N] + [Sales] + [Other Calc]"


def test_strings_are_not_touched():
    f = "IF [Calculation_1] > 0 THEN 'High [Calculation_1]' ELSE \"[Parameters].[Parameter 1]\" END"
    assert r(f) == "IF [Profit Ratio] > 0 THEN 'High [Calculation_1]' ELSE \"[Parameters].[Parameter 1]\" END"
    assert r("'it''s [Calculation_1]' + [Calculation_1]") == "'it''s [Calculation_1]' + [Profit Ratio]"
    assert r("'it\\'s [Calculation_1]' + [Calculation_1]") == "'it\\'s [Calculation_1]' + [Profit Ratio]"


def test_comments_are_not_touched():
    assert r("// see [Calculation_1]\n[Calculation_1]") == "// see [Calculation_1]\n[Profit Ratio]"
    assert r("/* [Calculation_1] */ [Calculation_1]") == "/* [Calculation_1] */ [Profit Ratio]"


def test_lod_and_table_calc_text_unchanged():
    f = "{FIXED [Region] : SUM([Sales])} / WINDOW_AVG(SUM([Sales]), -2, 0)"
    assert r(f) == f


def test_qualified_reference_renames_the_field_part_only():
    assert r("[federated.abc].[Calculation_1]") == "[federated.abc].[Profit Ratio]"
    assert r("[Parameters].[Other]") == "[Parameters].[Other]"


def test_no_mapping_is_identity():
    f = "SUM([A]) + [B]"
    assert rename_refs(f, {}, {}) == f
