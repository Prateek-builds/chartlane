# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
"""M14c: imported data sources are registered (published) so an imported workbook can run."""
from tests.importer.conftest import needs_hyper
from chartlane.importer.convert import import_bytes
from chartlane.importer.register import register_data_sources
from .conftest import corpus_bytes

import pytest as _pytest_hyper
from chartlane.importer import hyper as _hyper_mod

needs_hyper = _pytest_hyper.mark.skipif(
    not _hyper_mod.available(), reason="tableauhyperapi is not available on this platform (no linux/arm64 wheel)"
)


class Fakes:
    def __init__(self, fail_on=None):
        self.published, self.stored, self.next, self.fail_on = [], [], 100, fail_on

    def publish(self, name, content, connection_type):
        if self.fail_on and self.fail_on in name:
            raise RuntimeError("publish refused")
        self.next += 1
        self.published.append((name, content, connection_type, self.next))
        return self.next

    def store(self, ds_id, path):
        self.stored.append((ds_id, path))


def run(name, tmp_path, prefix="", **kw):
    wb = import_bytes(corpus_bytes(name), name, out_dir=str(tmp_path))["workbook"]
    f = Fakes(**kw)
    entries = register_data_sources(wb, f.publish, f.store, name_prefix=prefix)
    return wb, f, entries


@needs_hyper
def test_extract_registers_as_extract_source_and_stores_the_parquet(tmp_path):
    pytest.importorskip("tableauhyperapi")          # needs Tableau's Hyper API to convert the extract
    wb, f, entries = run("extract_sales.twbx", tmp_path)
    assert entries == []
    (name, content, ctype, ds_id), = f.published
    assert name == "Sales Extract" and ctype == "extract"
    assert content["datasource"] == {"name": "Sales Extract", "kind": "extract", "extract": {"enabled": True, "mode": "full"}}
    assert content["importer"]["name"] == "Sales Extract" and "fields" in content["importer"]
    assert f.stored == [(ds_id, wb["datasources"][0]["extract"]["parquet"])] and f.stored[0][1].endswith(".parquet")
    assert wb["datasources"][0]["published"] == {"id": ds_id, "name": "Sales Extract"}


def test_live_source_keeps_connection_without_secrets_and_reports_credentials_needed(tmp_path):
    wb, f, entries = run("postgres_join.twb", tmp_path, prefix="Wb - ")
    (name, content, ctype, ds_id), = f.published
    assert name == "Wb - events + users" and ctype == "postgres" and f.stored == []
    d = content["datasource"]
    assert d["kind"] == "postgres" and d["connection"]["secret_ref"] is None and d["custom_sql"].startswith("SELECT * FROM public.events")
    assert [(e["kind"], e["name"], e["status"], e["code"]) for e in entries] == [("datasource", "events + users", "amber", "credentials_needed")]
    assert "credentials" in entries[0]["message"].lower()
    assert wb["datasources"][0]["published"] == {"id": ds_id, "name": "events + users"}


def test_unregisterable_sources_stay_inline_and_are_reported(tmp_path):
    wb, f, entries = run("published_consumer.twb", tmp_path)
    assert f.published == [] and "published" in wb["datasources"][0] and wb["datasources"][0]["published"].get("id") is None
    assert [(e["status"], e["code"]) for e in entries] == [("amber", "datasource_not_registered")]
    assert "cannot be moved" in entries[0]["message"] or "published" in entries[0]["message"]


def test_publish_failure_is_reported_not_raised(tmp_path):
    wb, f, entries = run("postgres_join.twb", tmp_path, fail_on="events")
    assert [(e["status"], e["code"]) for e in entries] == [("amber", "datasource_not_registered")] and "refused" in entries[0]["message"]
    assert "id" not in (wb["datasources"][0].get("published") or {})


def test_already_registered_sources_are_left_alone(tmp_path):
    wb = import_bytes(corpus_bytes("postgres_join.twb"), "postgres_join.twb", out_dir=str(tmp_path))["workbook"]
    wb["datasources"][0]["published"] = {"id": 5, "name": "x"}
    f = Fakes()
    assert register_data_sources(wb, f.publish, f.store) == [] and f.published == []


def test_several_sources_each_registered_once(tmp_path):
    wb, f, entries = run("relationships_blend.twb", tmp_path)
    assert [p[0] for p in f.published] == ["Orders + Returns", "Targets (CSV in Exasol)"]
    assert [d["published"]["id"] for d in wb["datasources"]] == [101, 102]
    assert [e["code"] for e in entries] == ["credentials_needed", "credentials_needed"]
