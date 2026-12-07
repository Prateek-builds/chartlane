# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.convert import import_bytes
from chartlane.importer.server_register import datasource_publish_content
from .conftest import corpus_bytes


def imported(name):
    """What rest/publish._datasource_content hands over: the first importer data source plus the workbook calcs."""
    wb = import_bytes(corpus_bytes(name), name)["workbook"]
    if not wb["datasources"]:
        return {}
    return dict(wb["datasources"][0], calcs=wb["calcs"])


def test_live_datasource_file_publishes_with_an_engine_description():
    c = datasource_publish_content(imported("shared_source.tds"))
    assert c["datasource"]["kind"] == "exasol" and c["datasource"]["custom_sql"].startswith("SELECT o.region")
    assert c["datasource"]["connection"]["secret_ref"] is None and c["importer"]["name"] == "shared_source"
    assert [x["name"] for x in c["calcs"]] == ["Amount per Order"]


def test_extract_or_unmovable_sources_fall_back_to_none():
    assert datasource_publish_content(imported("extract_sales.twb")) is None
    assert datasource_publish_content(imported("published_consumer.twb")) is None
    assert datasource_publish_content({}) is None
