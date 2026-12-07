# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.styles import unmapped_style_attrs
from .conftest import corpus_root, sheet_el


def table(sheet, file="retail_exasol.twb"):
    return sheet_el(corpus_root(file), sheet).find("table")


def test_handled_formats_are_not_listed():
    assert unmapped_style_attrs(table("Sales by Category")) == []
    assert unmapped_style_attrs(table("Monthly Trend")) == []


def test_unhandled_formats_are_listed_in_order_once():
    assert unmapped_style_attrs(table("Crosstab")) == ["cell:font-size", "cell:background-color"]


def test_pane_styles_and_encodings_are_scanned():
    from lxml import etree
    t = etree.fromstring("<table><panes><pane><style><style-rule element='mark'><format attr='mark-color' value='#f00'/>"
                         "<format attr='mark-color' value='#0f0'/><encoding attr='color' palette='x'/></style-rule></style></pane></panes></table>")
    assert unmapped_style_attrs(t) == ["mark:mark-color", "mark:encoding:color"]
    assert unmapped_style_attrs(None) == []
