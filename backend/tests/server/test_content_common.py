# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for shared workbook and published data source content helpers."""
from types import SimpleNamespace

import pytest

from chartlane.server import access
from chartlane.server import content_common as cc
from chartlane.server import models as m
from chartlane.server.errors import BadInput, Forbidden, NotFound, TooLarge


SUMMARY_KEYS = {
    "id",
    "name",
    "description",
    "projectId",
    "projectPath",
    "ownerId",
    "ownerName",
    "updatedAt",
    "currentRevision",
    "tags",
    "viewCount",
    "favorite",
    "thumbnailUrl",
}
DATASOURCE_SUMMARY_KEYS = SUMMARY_KEYS | {
    "connectionType",
    "certified",
    "certificationNote",
    "certifiedById",
    "extract",          # M8b: extract freshness (None when no extract is configured)
}


def _cur(world, user):
    principal = world.p(user)
    assert principal is not None
    return SimpleNamespace(principal=principal, site=world.site)


def _make_workbook(db, world, name="Analysis", content=None, owner=None):
    owner = owner or world.carol
    if content is None:
        content = {"sheets": {}}
    workbook = m.Workbook(
        site_id=world.site.id,
        project_id=world.reports.id,
        name=name,
        description="",
        owner_id=owner.id,
        current_revision=1,
        tags=[],
        size=cc.json_size(content),
    )
    db.add(workbook)
    db.flush()
    db.add(
        m.WorkbookRevision(
            workbook_id=workbook.id,
            number=1,
            content=content,
            publisher_id=owner.id,
            size=cc.json_size(content),
            comment="",
        )
    )
    db.flush()
    return workbook


def _make_datasource(db, world, name="Warehouse", owner=None):
    owner = owner or world.carol
    datasource = m.DataSource(
        site_id=world.site.id,
        project_id=world.reports.id,
        name=name,
        description="",
        owner_id=owner.id,
        current_revision=1,
        connection_type="",
        certified=False,
        certification_note="",
        tags=[],
        size=10,
    )
    db.add(datasource)
    db.flush()
    db.add(
        m.DataSourceRevision(
            datasource_id=datasource.id,
            number=1,
            content={"name": name},
            publisher_id=owner.id,
            size=10,
            comment="",
        )
    )
    db.flush()
    return datasource


def test_kind_registry_and_paths():
    assert cc.MAX_CONTENT_BYTES == 50 * 1024 * 1024

    workbook = cc.kind_for_path("workbooks")
    assert workbook is cc.KINDS["workbook"]
    assert workbook.item is m.Workbook
    assert workbook.rev is m.WorkbookRevision
    assert workbook.rev_fk == "workbook_id"
    assert workbook.scope == "workbook"
    assert workbook.default_scope == "default_workbook"

    datasource = cc.kind_for_path("datasources")
    assert datasource is cc.KINDS["datasource"]
    assert datasource.item is m.DataSource
    assert datasource.rev is m.DataSourceRevision
    assert datasource.rev_fk == "datasource_id"
    assert datasource.scope == "datasource"
    assert datasource.default_scope == "default_datasource"

    with pytest.raises(KeyError):
        cc.kind_for_path("projects")


def test_validate_name_strips_and_checks_length():
    assert cc.validate_name("  Sales Report  ") == "Sales Report"
    assert cc.validate_name("x" * 255) == "x" * 255


@pytest.mark.parametrize(
    "name",
    [
        None,
        42,
        "",
        " \t ",
        "x" * 256,
        "bad\nname",
        "bad\x00name",
        "bad\u0085name",
    ],
)
def test_validate_name_rejects_invalid_values(name):
    with pytest.raises(BadInput) as caught:
        cc.validate_name(name)
    assert caught.value.detail == "invalid name"


def test_validate_tags_deduplicates_in_first_occurrence_order():
    assert cc.validate_tags([]) == []
    assert cc.validate_tags(["alpha", "beta", "alpha", "beta"]) == [
        "alpha",
        "beta",
    ]
    assert cc.validate_tags([" alpha ", "alpha"]) == ["alpha"]
    assert cc.validate_tags(["x" * 64]) == ["x" * 64]
    tags = ["tag-%d" % index for index in range(20)]
    assert cc.validate_tags(tags) == tags


@pytest.mark.parametrize(
    "tags",
    [
        None,
        "tag",
        ("tag",),
        [""],
        [" \t "],
        [1],
        ["ok", None],
        ["x" * 65],
        ["tag-%d" % index for index in range(21)],
    ],
)
def test_validate_tags_rejects_invalid_values(tags):
    with pytest.raises(BadInput):
        cc.validate_tags(tags)


def test_validate_content_accepts_valid_envelopes_and_json_size():
    workbook_content = {
        "sheets": {"Sheet 1": {"marks": {"type": "bar"}}},
        "dashboards": {},
        "order": ["Sheet 1"],
    }
    assert (
        cc.validate_content(cc.KINDS["workbook"], workbook_content)
        is workbook_content
    )

    datasource_content = {"connection": {"type": "duckdb"}}
    assert (
        cc.validate_content(cc.KINDS["datasource"], datasource_content)
        is datasource_content
    )
    assert cc.validate_content(cc.KINDS["datasource"], {}) == {}
    assert cc.json_size({"a": 1, "b": 2}) == len(b'{"a":1,"b":2}')


@pytest.mark.parametrize(
    "content",
    [None, [], "workbook", {}, {"sheets": None}, {"sheets": []}],
)
def test_validate_workbook_content_requires_sheets_mapping(content):
    with pytest.raises(BadInput) as caught:
        cc.validate_content(cc.KINDS["workbook"], content)
    assert caught.value.detail == (
        "workbook content must be an object with a sheets mapping"
    )


@pytest.mark.parametrize("content", [None, [], "datasource", 1])
def test_validate_datasource_content_requires_object(content):
    with pytest.raises(BadInput):
        cc.validate_content(cc.KINDS["datasource"], content)


def test_validate_content_enforces_size_limit(monkeypatch):
    workbook_content = {"sheets": {}}

    monkeypatch.setattr(
        cc, "json_size", lambda content: cc.MAX_CONTENT_BYTES
    )
    assert (
        cc.validate_content(cc.KINDS["workbook"], workbook_content)
        is workbook_content
    )

    monkeypatch.setattr(
        cc, "json_size", lambda content: cc.MAX_CONTENT_BYTES + 1
    )
    with pytest.raises(TooLarge) as caught:
        cc.validate_content(cc.KINDS["workbook"], workbook_content)
    assert caught.value.detail == "content exceeds 50 MB"

    with pytest.raises(TooLarge):
        cc.validate_content(cc.KINDS["datasource"], {})


def test_load_item_distinguishes_not_found_from_forbidden(db, world):
    workbook = _make_workbook(db, world)
    kind = cc.KINDS["workbook"]

    owner_cur = _cur(world, world.carol)
    assert cc.load_item(
        db, owner_cur, kind, workbook.id, need="Write"
    ).id == workbook.id

    with pytest.raises(NotFound):
        cc.load_item(db, owner_cur, kind, workbook.id + 10000)

    viewer_cur = _cur(world, world.vic)
    with pytest.raises(NotFound) as caught:
        cc.load_item(db, viewer_cur, kind, workbook.id, need="Write")
    assert caught.value.detail == "not found"

    db.add(
        m.PermissionRule(
            site_id=world.site.id,
            scope="workbook",
            target_id=workbook.id,
            grantee_type="user",
            grantee_id=world.vic.id,
            capability="Read",
            mode="allow",
        )
    )
    db.flush()

    assert cc.load_item(
        db, viewer_cur, kind, workbook.id, need="Read"
    ).id == workbook.id
    with pytest.raises(Forbidden) as caught:
        cc.load_item(db, viewer_cur, kind, workbook.id, need="Write")
    assert caught.value.detail == "not allowed"


def test_rebuild_views_honours_order_and_replaces_old_rows(db, world):
    workbook = _make_workbook(db, world)
    db.add(
        m.WorkbookView(
            workbook_id=workbook.id,
            name="Stale",
            kind="sheet",
            position=99,
        )
    )
    db.flush()

    content = {
        "sheets": {"Alpha": {}, "Beta": {}, "Gamma": {}},
        "dashboards": {"Dash": {}, "Other": {}},
        "order": ["Dash", "Beta", "Missing", "Dash", 3],
    }
    cc.rebuild_views(db, workbook, content)

    views = (
        db.query(m.WorkbookView)
        .filter(m.WorkbookView.workbook_id == workbook.id)
        .order_by(m.WorkbookView.position, m.WorkbookView.id)
        .all()
    )
    assert [(view.name, view.kind, view.position) for view in views] == [
        ("Dash", "dashboard", 0),
        ("Beta", "sheet", 1),
        ("Alpha", "sheet", 2),
        ("Gamma", "sheet", 3),
        ("Other", "dashboard", 4),
    ]

    cc.rebuild_views(
        db,
        workbook,
        {
            "sheets": {"Only": {}},
            "dashboards": ["not", "a", "mapping"],
            "order": "not-a-list",
        },
    )
    views = (
        db.query(m.WorkbookView)
        .filter(m.WorkbookView.workbook_id == workbook.id)
        .all()
    )
    assert [(view.name, view.kind, view.position) for view in views] == [
        ("Only", "sheet", 0)
    ]

    cc.rebuild_views(db, workbook, None)
    assert (
        db.query(m.WorkbookView)
        .filter(m.WorkbookView.workbook_id == workbook.id)
        .count()
        == 0
    )


def test_workbook_summary_and_detail(db, world):
    content = {
        "sheets": {"Alpha": {}, "Beta": {}},
        "dashboards": {"Dash": {}},
        "order": ["Dash", "Beta"],
    }
    workbook = _make_workbook(db, world, content=content)
    workbook.description = "Weekly analysis"
    workbook.tags = ["sales", "weekly"]
    workbook.current_revision = 2
    db.add(
        m.WorkbookRevision(
            workbook_id=workbook.id,
            number=2,
            content=content,
            publisher_id=world.carol.id,
            size=cc.json_size(content),
            comment="updated",
        )
    )

    visible = _make_datasource(db, world, name="Certified")
    visible.certified = True
    hidden = _make_datasource(db, world, name="Private", owner=world.lee)
    db.add_all(
        [
            m.WorkbookDataSource(
                workbook_id=workbook.id,
                datasource_id=visible.id,
            ),
            m.WorkbookDataSource(
                workbook_id=workbook.id,
                datasource_id=hidden.id,
            ),
        ]
    )
    db.add(
        m.Favorite(
            user_id=world.carol.id,
            site_id=world.site.id,
            item_type="workbook",
            item_id=workbook.id,
            position=0,
        )
    )
    db.flush()
    cc.rebuild_views(db, workbook, content)

    cur = _cur(world, world.carol)
    kind = cc.KINDS["workbook"]
    serialized = cc.summary(db, cur, kind, workbook)

    assert set(serialized) == SUMMARY_KEYS
    assert serialized["id"] == workbook.id
    assert serialized["name"] == "Analysis"
    assert serialized["description"] == "Weekly analysis"
    assert serialized["projectId"] == world.reports.id
    assert serialized["projectPath"] == "Sales / Reports"
    assert serialized["ownerId"] == world.carol.id
    assert serialized["ownerName"] == world.carol.display_name
    assert serialized["updatedAt"] == workbook.updated_at.isoformat()
    assert serialized["currentRevision"] == 2
    assert serialized["tags"] == ["sales", "weekly"]
    assert serialized["viewCount"] == 3
    assert serialized["favorite"] is True
    assert serialized["thumbnailUrl"] == (
        "/api/server/workbooks/%s/thumbnail?rev=%s" % (workbook.id, workbook.current_revision)
    )

    assert cc.summary(db, cur, kind, workbook, favorites=set())[
        "favorite"
    ] is False
    assert cc.summary(
        db, cur, kind, workbook, favorites={workbook.id}
    )["favorite"] is True

    serialized_detail = cc.detail(db, cur, kind, workbook)
    assert set(serialized_detail) == SUMMARY_KEYS | {
        "capabilities",
        "revisions",
        "views",
        "usesDatasources",
    }
    assert serialized_detail["capabilities"] == sorted(
        access.capabilities(db, cur.principal, "workbook", workbook)
    )
    assert serialized_detail["revisions"] == 2
    assert serialized_detail["views"] == [
        {"name": "Dash", "kind": "dashboard", "position": 0, "tags": []},
        {"name": "Beta", "kind": "sheet", "position": 1, "tags": []},
        {"name": "Alpha", "kind": "sheet", "position": 2, "tags": []},
    ]
    assert serialized_detail["usesDatasources"] == [
        {
            "id": visible.id,
            "name": "Certified",
            "certified": True,
            "accessible": True,
        },
        {
            "id": hidden.id,
            "name": "Private",
            "certified": False,
            "accessible": False,
        },
    ]


def test_datasource_summary_and_detail(db, world):
    datasource = _make_datasource(db, world, name="Warehouse")
    datasource.description = "Curated warehouse connection"
    datasource.tags = ["sql", "gold"]
    datasource.connection_type = "duckdb"
    datasource.certified = True
    datasource.certification_note = "Reviewed by Ada"
    datasource.certified_by_id = world.ada.id
    db.flush()

    cur = _cur(world, world.carol)
    kind = cc.KINDS["datasource"]
    serialized = cc.summary(db, cur, kind, datasource, favorites=set())

    assert set(serialized) == DATASOURCE_SUMMARY_KEYS
    assert serialized["id"] == datasource.id
    assert serialized["name"] == "Warehouse"
    assert serialized["description"] == "Curated warehouse connection"
    assert serialized["projectId"] == world.reports.id
    assert serialized["projectPath"] == "Sales / Reports"
    assert serialized["ownerId"] == world.carol.id
    assert serialized["ownerName"] == world.carol.display_name
    assert serialized["updatedAt"] == datasource.updated_at.isoformat()
    assert serialized["currentRevision"] == 1
    assert serialized["tags"] == ["sql", "gold"]
    assert serialized["viewCount"] == 0
    assert serialized["favorite"] is False
    assert serialized["thumbnailUrl"] == (
        "/api/server/datasources/%s/thumbnail" % datasource.id
    )
    assert serialized["connectionType"] == "duckdb"
    assert serialized["certified"] is True
    assert serialized["certificationNote"] == "Reviewed by Ada"
    assert serialized["certifiedById"] == world.ada.id

    serialized_detail = cc.detail(db, cur, kind, datasource)
    assert set(serialized_detail) == DATASOURCE_SUMMARY_KEYS | {
        "capabilities",
        "revisions",
    }
    assert serialized_detail["capabilities"] == sorted(
        access.capabilities(db, cur.principal, "datasource", datasource)
    )
    assert "Read" in serialized_detail["capabilities"]
    assert "Write" in serialized_detail["capabilities"]
    assert serialized_detail["revisions"] == 1
    assert "views" not in serialized_detail
    assert "usesDatasources" not in serialized_detail
