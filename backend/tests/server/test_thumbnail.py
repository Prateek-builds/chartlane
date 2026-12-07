# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Deterministic SVG thumbnails."""
import xml.etree.ElementTree as ET

import pytest

from chartlane.server.thumbnail import svg_thumbnail

from .conftest import wb_content


def parse(svg):
    root = ET.fromstring(svg)
    assert root.tag.endswith("svg")
    return root


@pytest.mark.parametrize("mark", ["bar", "line", "area", "circle", "square", "pie", "text", "gantt", "automatic", "map", "shape"])
def test_valid_svg_for_every_mark_type(mark):
    svg = svg_thumbnail(wb_content("W", mark=mark))
    root = parse(svg)
    assert root.get("viewBox") == "0 0 320 200"
    assert "<script" not in svg.lower() and "onload" not in svg.lower() and "href" not in svg.lower()


def test_deterministic_and_distinguishes_marks_and_names():
    a = svg_thumbnail(wb_content("W", mark="bar"))
    assert a == svg_thumbnail(wb_content("W", mark="bar"))
    assert a != svg_thumbnail(wb_content("W", mark="line"))
    assert a != svg_thumbnail(wb_content("Other name", mark="bar"))


@pytest.mark.parametrize("content", [{}, {"sheets": {}}, {"sheets": {"S": {}}}, {"sheets": {"S": {"marks": None}}}, {"sheets": {"S": {"marks": {"type": 5}}}},
                                     {"sheets": [], "name": None}, {"dashboards": {"D": {}}, "sheets": {}}, "garbage", None, []])
def test_never_raises_on_odd_content(content):
    parse(svg_thumbnail(content))


def test_name_is_escaped():
    svg = svg_thumbnail(wb_content('<script>alert(1)</script>&"x"'))
    parse(svg)
    assert "<script" not in svg.lower()


def test_custom_size():
    root = parse(svg_thumbnail(wb_content("W"), width=160, height=100))
    assert root.get("viewBox") == "0 0 160 100" and root.get("width") == "160"
