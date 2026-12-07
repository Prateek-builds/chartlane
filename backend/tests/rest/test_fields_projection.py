# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""I2: Tableau's `fields=` query parameter on list and single-resource answers."""
from tests.rest.conftest import source_site, rest  # noqa: F401
from tests.server.conftest import api, db  # noqa: F401


def test_fields_projection_on_lists(api, rest, source_site):
    c = rest.as_("admin")
    full = c.get(rest.url("/workbooks")).json()["workbooks"]["workbook"][0]
    assert {"id", "name", "project", "owner", "createdAt"} <= set(full)
    r = c.get(rest.url("/workbooks?fields=id,name")).json()
    item = r["workbooks"]["workbook"][0]
    assert set(item) == {"id", "name"} and r["pagination"]["totalAvailable"] == "3"            # pagination untouched
    r = c.get(rest.url("/workbooks?fields=_default_")).json()["workbooks"]["workbook"][0]
    assert set(r) == set(full)
    r = c.get(rest.url("/workbooks?fields=_all_")).json()["workbooks"]["workbook"][0]
    assert set(r) >= set(full)
    r = c.get(rest.url("/workbooks?fields=name,project.name")).json()["workbooks"]["workbook"][0]
    assert set(r) == {"name", "project"} and set(r["project"]) == {"name"}                       # dotted path keeps only that child
    r = c.get(rest.url("/workbooks?fields=_default_,tags")).json()["workbooks"]["workbook"][0]
    assert set(r) >= set(full) | {"tags"}
    unknown = c.get(rest.url("/workbooks?fields=id,nonsense")).json()["workbooks"]["workbook"][0]
    assert set(unknown) == {"id"}                                                                # unknown names are ignored, never an error


def test_fields_projection_on_single_resources_and_with_filters(api, rest, source_site):
    c = rest.as_("admin")
    one = c.get(rest.url("/workbooks/%s?fields=id,name" % source_site["W1"])).json()["workbook"]
    assert set(one) == {"id", "name"}
    users = rest.as_("ada").get(rest.url("/users?fields=name,siteRole&filter=siteRole:eq:Viewer")).json()["users"]["user"]
    assert users and all(set(u) == {"name", "siteRole"} for u in users)
    ds = c.get(rest.url("/datasources?fields=name&sort=name:asc")).json()["datasources"]["datasource"]
    assert ds == [{"name": "DS"}]


def test_fields_projection_in_xml_too(api, rest, source_site):
    from lxml import etree
    r = rest.as_("admin").get(rest.url("/workbooks?fields=id,name"), headers={"Accept": "application/xml"})
    root = etree.fromstring(r.content)
    wb = root.find("{http://tableau.com/api}workbooks/{http://tableau.com/api}workbook")
    assert set(wb.attrib) == {"id", "name"} and len(wb) == 0
