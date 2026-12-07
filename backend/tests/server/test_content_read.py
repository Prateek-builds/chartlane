# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for the read-side published-content services."""
import json
from datetime import datetime
from types import SimpleNamespace

import pytest

from tests.server.conftest import (
    mkdatasource,
    mkuser,
    mkworkbook,
    set_rules,
)
from chartlane.server import models as m
from chartlane.server.content_common import KINDS
from chartlane.server.content_read import (
    download,
    get_content,
    list_revisions,
    thumbnail_svg,
)
from chartlane.server.errors import Forbidden, NotFound
from chartlane.server.thumbnail import svg_thumbnail


def cur_for(world, user):
    return SimpleNamespace(
        principal=world.p(user),
        site=world.site,
        user=user,
    )


def test_get_content_defaults_to_current_and_accepts_a_revision(db, world):
    first = {"name": "First", "sheets": {"One": {}}}
    second = {"name": "Second", "sheets": {"Two": {}}}
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        "Sales",
        world.carol,
        content=first,
    )
    db.add(
        m.WorkbookRevision(
            workbook_id=workbook.id,
            number=2,
            content=second,
            publisher_id=world.ada.id,
            size=200,
            comment="second version",
        )
    )
    workbook.current_revision = 2
    db.flush()
    cur = cur_for(world, world.carol)

    assert get_content(db, cur, KINDS["workbook"], workbook.id) == second
    assert (
        get_content(db, cur, KINDS["workbook"], workbook.id, revision=1)
        == first
    )
    assert (
        get_content(db, cur, KINDS["workbook"], workbook.id, revision=2)
        == second
    )

    with pytest.raises(NotFound) as caught:
        get_content(db, cur, KINDS["workbook"], workbook.id, revision=99)
    assert caught.value.detail == "revision not found"


def test_get_content_for_datasource_revisions(db, world):
    datasource = mkdatasource(
        db,
        world.site,
        world.sales,
        "Customers",
        world.carol,
    )
    second = {
        "name": "Customers",
        "connection": {"type": "postgres", "database": "analytics"},
    }
    db.add(
        m.DataSourceRevision(
            datasource_id=datasource.id,
            number=2,
            content=second,
            publisher_id=world.carol.id,
            size=300,
            comment="add connection",
        )
    )
    datasource.current_revision = 2
    db.flush()
    cur = cur_for(world, world.carol)

    assert get_content(db, cur, KINDS["datasource"], datasource.id) == second
    assert get_content(
        db,
        cur,
        KINDS["datasource"],
        datasource.id,
        revision=1,
    ) == {"name": "Customers"}

    with pytest.raises(NotFound) as caught:
        get_content(db, cur, KINDS["datasource"], datasource.id, revision=0)
    assert caught.value.detail == "revision not found"


def test_list_revisions_is_newest_first_with_publisher_names(db, world):
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        "History",
        world.carol,
    )
    third_publisher = mkuser(db, "third")
    second_time = datetime(2024, 2, 1, 12, 30, 15)
    third_time = datetime(2024, 3, 1, 9, 0, 0)
    second = m.WorkbookRevision(
        workbook_id=workbook.id,
        number=2,
        content={"name": "Second", "sheets": {}},
        publisher_id=world.ada.id,
        created_at=second_time,
        size=222,
        comment="second",
    )
    third = m.WorkbookRevision(
        workbook_id=workbook.id,
        number=3,
        content={"name": "Third", "sheets": {}},
        publisher_id=third_publisher.id,
        created_at=third_time,
        size=333,
        comment="third",
    )
    db.add_all([second, third])
    workbook.current_revision = 2
    db.flush()

    rows = list_revisions(
        db,
        cur_for(world, world.carol),
        KINDS["workbook"],
        workbook.id,
    )

    assert [row["number"] for row in rows] == [3, 2, 1]
    assert rows[0] == {
        "number": 3,
        "publisherId": third_publisher.id,
        "publisherName": "third",
        "createdAt": third_time.isoformat(),
        "size": 333,
        "comment": "third",
        "current": False,
    }
    assert rows[1] == {
        "number": 2,
        "publisherId": world.ada.id,
        "publisherName": "ada",
        "createdAt": second_time.isoformat(),
        "size": 222,
        "comment": "second",
        "current": True,
    }
    assert rows[2]["publisherId"] == world.carol.id
    assert rows[2]["publisherName"] == "carol"
    assert rows[2]["comment"] == ""
    assert rows[2]["current"] is False


def test_download_workbook_serializes_content_and_logs_event(db, world):
    content = {
        "name": "Café",
        "sheets": {},
        "note": "naïve 雪",
    }
    name = "Sales / Q1: final.v2 - draft_1"
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        name,
        world.carol,
        content=content,
    )

    filename, payload = download(
        db,
        cur_for(world, world.carol),
        KINDS["workbook"],
        workbook.id,
    )

    assert filename == "Sales _ Q1_ final.v2 - draft_1.chartlanewb.json"
    assert payload == json.dumps(
        content,
        indent=2,
        ensure_ascii=False,
    ).encode("utf-8")
    assert "Café" in payload.decode("utf-8")
    assert b"\\u00e9" not in payload

    event = db.query(m.UsageEvent).one()
    assert event.site_id == world.site.id
    assert event.user_id == world.carol.id
    assert event.item_type == "workbook"
    assert event.item_id == workbook.id
    assert event.action == "download"
    assert event.detail == {"name": name}


def test_download_datasource_uses_extension_and_selected_revision(db, world):
    datasource = mkdatasource(
        db,
        world.site,
        world.sales,
        "Data/Source",
        world.carol,
    )
    second = {"name": "New definition", "value": "雪"}
    db.add(
        m.DataSourceRevision(
            datasource_id=datasource.id,
            number=2,
            content=second,
            publisher_id=world.carol.id,
            size=200,
            comment="new definition",
        )
    )
    datasource.current_revision = 2
    db.flush()
    cur = cur_for(world, world.carol)

    old_filename, old_payload = download(
        db,
        cur,
        KINDS["datasource"],
        datasource.id,
        revision=1,
    )
    current_filename, current_payload = download(
        db,
        cur,
        KINDS["datasource"],
        datasource.id,
    )

    assert old_filename == "Data_Source.chartlaneds.json"
    assert current_filename == "Data_Source.chartlaneds.json"
    assert old_payload == json.dumps(
        {"name": "Data/Source"},
        indent=2,
        ensure_ascii=False,
    ).encode("utf-8")
    assert current_payload == json.dumps(
        second,
        indent=2,
        ensure_ascii=False,
    ).encode("utf-8")

    events = db.query(m.UsageEvent).order_by(m.UsageEvent.id).all()
    assert len(events) == 2
    assert all(event.item_type == "datasource" for event in events)
    assert all(event.item_id == datasource.id for event in events)
    assert all(event.action == "download" for event in events)


def test_download_unknown_revision_does_not_log_an_event(db, world):
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        "No such revision",
        world.carol,
    )

    with pytest.raises(NotFound) as caught:
        download(
            db,
            cur_for(world, world.carol),
            KINDS["workbook"],
            workbook.id,
            revision=10,
        )

    assert caught.value.detail == "revision not found"
    assert db.query(m.UsageEvent).count() == 0


def test_download_requires_export_xml(db, world):
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        "Restricted export",
        world.carol,
    )
    set_rules(
        db,
        world.site,
        "workbook",
        workbook.id,
        ("user", world.erin.id, "Read"),
    )
    cur = cur_for(world, world.erin)

    assert get_content(db, cur, KINDS["workbook"], workbook.id)["name"] == (
        "Restricted export"
    )
    assert len(list_revisions(db, cur, KINDS["workbook"], workbook.id)) == 1
    with pytest.raises(Forbidden) as caught:
        download(db, cur, KINDS["workbook"], workbook.id)
    assert caught.value.status == 403

    set_rules(
        db,
        world.site,
        "workbook",
        workbook.id,
        ("user", world.erin.id, "Read"),
        ("user", world.erin.id, "ExportXml"),
    )
    filename, _ = download(db, cur, KINDS["workbook"], workbook.id)
    assert filename == "Restricted export.chartlanewb.json"


def test_unreadable_content_is_not_found_for_every_operation(db, world):
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        "Private",
        world.carol,
    )
    cur = cur_for(world, world.vic)
    operations = [
        lambda: get_content(db, cur, KINDS["workbook"], workbook.id),
        lambda: list_revisions(db, cur, KINDS["workbook"], workbook.id),
        lambda: download(db, cur, KINDS["workbook"], workbook.id),
        lambda: thumbnail_svg(db, cur, KINDS["workbook"], workbook.id),
    ]

    for operation in operations:
        with pytest.raises(NotFound) as caught:
            operation()
        assert caught.value.detail == "not found"


def test_workbook_thumbnail_uses_current_revision_content(db, world):
    first = {
        "name": "First title",
        "sheets": {"Sheet": {"marks": {"type": "bar"}}},
    }
    second = {
        "name": "Second title",
        "sheets": {"Sheet": {"marks": {"type": "line"}}},
    }
    workbook = mkworkbook(
        db,
        world.site,
        world.sales,
        "Thumbnail",
        world.carol,
        content=first,
    )
    db.add(
        m.WorkbookRevision(
            workbook_id=workbook.id,
            number=2,
            content=second,
            publisher_id=world.carol.id,
            size=200,
            comment="",
        )
    )
    workbook.current_revision = 2
    db.flush()

    result = thumbnail_svg(
        db,
        cur_for(world, world.carol),
        KINDS["workbook"],
        workbook.id,
    )

    assert result == svg_thumbnail(second)
    assert result != svg_thumbnail(first)
    assert "Second title" in result


def test_datasource_thumbnail_uses_item_name_and_empty_sheets(db, world):
    datasource = mkdatasource(
        db,
        world.site,
        world.sales,
        "Data <Source>",
        world.carol,
    )
    db.add(
        m.DataSourceRevision(
            datasource_id=datasource.id,
            number=2,
            content={"name": "Revision title"},
            publisher_id=world.carol.id,
            size=100,
            comment="",
        )
    )
    datasource.current_revision = 2
    db.flush()

    result = thumbnail_svg(
        db,
        cur_for(world, world.carol),
        KINDS["datasource"],
        datasource.id,
    )

    assert result == svg_thumbnail(
        {"name": datasource.name, "sheets": {}}
    )
    assert result.startswith("<svg")
    assert result.endswith("</svg>")
