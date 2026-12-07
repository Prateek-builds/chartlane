# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
"""M14c: REST publish of a Tableau file registers its data sources (published, extract copied into the store)."""
from tests.importer.conftest import needs_hyper
import os

from tests.rest.test_publish import SYN, mixed, wb_xml

import pytest as _pytest_hyper
from chartlane.importer import hyper as _hyper_mod

needs_hyper = _pytest_hyper.mark.skipif(
    not _hyper_mod.available(), reason="tableauhyperapi is not available on this platform (no linux/arm64 wheel)"
)


def publish(api, rest, source_site, filename, name):
    body, h = mixed(wb_xml(name, source_site["pid"]), "tableau_workbook", filename, (SYN / filename).read_bytes())
    r = rest.as_("admin").post(rest.url("/workbooks"), content=body, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def datasources(api):
    items = api.as_("admin").get("/api/server/datasources").json()
    return {i["name"]: i for i in (items["items"] if isinstance(items, dict) else items)}


@needs_hyper
def test_extract_workbook_registers_an_extract_data_source_with_its_parquet(api, rest, source_site):
    pytest.importorskip("tableauhyperapi")          # needs Tableau's Hyper API to convert the extract
    out = publish(api, rest, source_site, "extract_sales.twbx", "RegExtract")
    ds = datasources(api)["RegExtract - Sales Extract"]
    content = api.as_("admin").get("/api/server/workbooks/%s/content" % out["workbook"]["id"]).json()
    assert content["datasources"][0]["published"] == {"id": ds["id"], "name": "Sales Extract"}
    import chartlane.jobs.stores as stores
    store = stores.get_extract_store()
    assert store.exists(stores.extract_key(ds["id"]))
    assert out["importReport"]["status"] in ("green", "amber")


def test_live_workbook_registers_a_source_and_reports_credentials_needed(api, rest, source_site):
    out = publish(api, rest, source_site, "postgres_join.twb", "RegLive")
    ds = datasources(api)["RegLive - events + users"]
    assert ds["id"]
    content = api.as_("admin").get("/api/server/datasources/%s/content" % ds["id"]).json()
    assert content["datasource"]["kind"] == "postgres" and content["datasource"]["connection"]["secret_ref"] is None
    assert out["importReport"]["status"] == "amber" and out["importReport"]["counts"].get("amber", 0) >= 1


def test_republishing_overwrites_the_same_data_source(api, rest, source_site):
    publish(api, rest, source_site, "postgres_join.twb", "RegTwice")
    body, h = mixed(wb_xml("RegTwice", source_site["pid"]), "tableau_workbook", "postgres_join.twb", (SYN / "postgres_join.twb").read_bytes())
    r = rest.as_("admin").post(rest.url("/workbooks") + "?overwrite=true", content=body, headers=h)
    assert r.status_code in (200, 201), r.text
    assert len([n for n in datasources(api) if n.startswith("RegTwice")]) == 1
