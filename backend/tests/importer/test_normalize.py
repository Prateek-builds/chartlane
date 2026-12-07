# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from lxml import etree

from chartlane.importer.convert import parse_xml
from chartlane.importer.normalize import normalize_fcp
from .conftest import corpus_root, dash_el

XML = b"""<w>
<a _.fcp.F.false...type='old' _.fcp.F.true...type-v2='new' _.fcp.G.true...x='1' x='0' _.fcp.G.false...y='2'/>
<_.fcp.F.false...relation name='legacy'/>
<_.fcp.F.true...relation type='collection'><relation name='t1'/></_.fcp.F.true...relation>
<_.fcp.H.false...only name='o'/>
<_.fcp.M.true...style-rule/>
<plain/>
</w>"""


def test_feature_prefixed_names_are_normalised():
    root = etree.fromstring(XML)
    normalize_fcp(root)
    assert [c.tag for c in root] == ["a", "relation-legacy", "relation", "only", "style-rule", "plain"]
    assert dict(root[0].attrib) == {"type": "old", "type-v2": "new", "x": "1", "y": "2"}
    assert root[1].get("name") == "legacy" and root[2].get("type") == "collection"


def test_idempotent_and_returns_root():
    root = etree.fromstring(XML)
    assert normalize_fcp(root) is root
    before = etree.tostring(root)
    normalize_fcp(root)
    assert etree.tostring(root) == before


def test_parse_xml_applies_it_and_is_hardened():
    root = parse_xml(XML)
    assert root[0].get("type-v2") == "new"
    import pytest
    from chartlane.importer.package import PackageError
    with pytest.raises(PackageError):
        parse_xml(b"<a><b></a>")


def test_real_file_root_zone_type_is_visible():
    root = corpus_root("filtering.twb")
    top = dash_el(root, "setTest").find("zones/zone")
    assert top.get("type-v2") == "layout-basic"
