# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Unit tests for site limit normalization and quota checks."""
import pytest

from chartlane.server import limits as site_limits
from chartlane.server.errors import BadInput, Conflict, TooLarge
from chartlane.server.models import (
    DataSource,
    Project,
    Site,
    SiteUser,
    User,
    Workbook,
)


def _limits(**values):
    result = {key: None for key in site_limits.LIMIT_KEYS}
    result.update(values)
    return result


def _site(db, world):
    if isinstance(world, dict):
        site = world.get("site")
    else:
        site = getattr(world, "site", None)
    if not isinstance(site, Site):
        site = db.query(Site).order_by(Site.id).first()
    assert site is not None
    return site


def _new_project(db, site):
    owner = db.query(User).order_by(User.id).first()
    if owner is None:
        owner = User(username="limits-owner", display_name="Limits Owner")
        db.add(owner)
        db.flush()
    project = Project(
        site_id=site.id,
        name="Limit checks",
        owner_id=owner.id,
    )
    db.add(project)
    db.flush()
    return project


@pytest.mark.parametrize(
    "raw, expected",
    [
        ({}, _limits()),
        ({"maxWorkbooks": 2}, _limits(maxWorkbooks=2)),
        (
            {
                "maxWorkbooks": None,
                "maxDatasources": 3,
                "maxUsers": 4,
                "maxContentMb": 5,
            },
            _limits(maxDatasources=3, maxUsers=4, maxContentMb=5),
        ),
        ({"maxContentMb": None}, _limits(maxContentMb=None)),
    ],
)
def test_normalize_limits_valid(raw, expected):
    normalized = site_limits.normalize_limits(raw)
    assert normalized == expected
    assert set(normalized) == set(site_limits.LIMIT_KEYS)


@pytest.mark.parametrize(
    "raw",
    [
        None,
        [],
        "limits",
        1,
        {"unknown": 1},
        {"maxWorkbooks": 1, "unknown": None},
    ],
)
def test_normalize_limits_rejects_invalid_objects_and_keys(raw):
    with pytest.raises(BadInput) as caught:
        site_limits.normalize_limits(raw)
    assert caught.value.detail == "invalid limits"


@pytest.mark.parametrize("key", site_limits.LIMIT_KEYS)
@pytest.mark.parametrize(
    "value", [True, False, 1.0, 1.5, "1", "unlimited", 0, -3]
)
def test_normalize_limits_rejects_invalid_values(key, value):
    with pytest.raises(BadInput) as caught:
        site_limits.normalize_limits({key: value})
    assert caught.value.detail == "invalid limits"


def test_get_limits_defaults_and_partial_settings(db, world):
    site = _site(db, world)

    for settings in ({}, {"other": 1}, {"limits": {}}, {"limits": None}):
        site.settings = settings
        assert site_limits.get_limits(site) == _limits()

    site.settings = {
        "other": {"preserved": True},
        "limits": {"maxWorkbooks": 7, "maxUsers": 2},
    }
    assert site_limits.get_limits(site) == _limits(maxWorkbooks=7, maxUsers=2)
    assert site.settings["other"] == {"preserved": True}


def test_check_new_item_uses_site_wide_counts(db, world):
    site = _site(db, world)
    workbook_count = (
        db.query(Workbook).filter(Workbook.site_id == site.id).count()
    )
    datasource_count = (
        db.query(DataSource).filter(DataSource.site_id == site.id).count()
    )
    workbook_limit = workbook_count + 1
    datasource_limit = datasource_count + 1
    site.settings = {
        "limits": {
            "maxWorkbooks": workbook_limit,
            "maxDatasources": datasource_limit,
        }
    }

    site_limits.check_new_item(db, site.id, "workbook")
    site_limits.check_new_item(db, site.id, "datasource")

    project = _new_project(db, site)
    db.add(
        Workbook(
            site_id=site.id,
            project_id=project.id,
            name="Limited workbook",
            owner_id=project.owner_id,
        )
    )
    db.add(
        DataSource(
            site_id=site.id,
            project_id=project.id,
            name="Limited datasource",
            owner_id=project.owner_id,
        )
    )
    db.flush()

    with pytest.raises(Conflict) as caught:
        site_limits.check_new_item(db, site.id, "workbook")
    assert caught.value.detail == (
        "site limit reached: at most %d workbooks" % workbook_limit
    )

    with pytest.raises(Conflict) as caught:
        site_limits.check_new_item(db, site.id, "datasource")
    assert caught.value.detail == (
        "site limit reached: at most %d datasources" % datasource_limit
    )

    site.settings = {
        "limits": {
            "maxWorkbooks": workbook_limit + 1,
            "maxDatasources": datasource_limit + 1,
        }
    }
    site_limits.check_new_item(db, site.id, "workbook")
    site_limits.check_new_item(db, site.id, "datasource")


def test_check_content_size_accepts_site_or_id_and_enforces_strictly(db, world):
    site = _site(db, world)
    site.settings = {"limits": {"maxContentMb": 1}}
    one_mb = 1024 * 1024

    site_limits.check_content_size(site.id, db, one_mb - 1)
    site_limits.check_content_size(site.id, db, one_mb)
    site_limits.check_content_size(site, db, one_mb)

    with pytest.raises(TooLarge) as caught:
        site_limits.check_content_size(site, db, one_mb + 1)
    assert caught.value.detail == "content exceeds the site limit of 1 MB"

    site.settings = {"limits": {"maxContentMb": None}}
    site_limits.check_content_size(site.id, db, 100 * one_mb)


def test_check_new_user_counts_site_memberships(db, world):
    site = _site(db, world)
    before = db.query(SiteUser).filter(SiteUser.site_id == site.id).count()
    user_limit = before + 1
    site.settings = {"limits": {"maxUsers": user_limit}}

    site_limits.check_new_user(db, site.id)

    user = User(
        username="limits-extra-%d-%d" % (site.id, before),
        display_name="Limits Extra",
    )
    db.add(user)
    db.flush()
    db.add(
        SiteUser(site_id=site.id, user_id=user.id, site_role="Viewer")
    )
    db.flush()

    with pytest.raises(Conflict) as caught:
        site_limits.check_new_user(db, site.id)
    assert caught.value.detail == (
        "site limit reached: at most %d users" % user_limit
    )

    site.settings = {"limits": {"maxUsers": user_limit + 1}}
    site_limits.check_new_user(db, site.id)
