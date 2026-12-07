# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import copy
import json

import pytest

from chartlane.desktop.publish_prep import PublishPlan, prepare_workbook


def _assert_raw_values_absent(plan, values):
    rendered = repr(plan)
    for value in values:
        assert value not in rendered


def test_local_files_are_detached_without_mutating_the_workbook(tmp_path):
    csv_file = tmp_path / "sales.csv"
    csv_file.write_text("Region,Sales\nWest,10\n", encoding="utf-8")
    extract_file = tmp_path / "sales.parquet"
    extract_file.write_bytes(b"fake parquet")
    raw_password = "fake-password-never-publish"
    raw_token = "fake-token-never-publish"
    workbook = {
        "name": "Local analysis",
        "datasources": [
            {
                "id": "ds_local",
                "name": "Local sales",
                "path": str(csv_file),
                "connection": {
                    "file": extract_file.as_uri(),
                    "username": "analyst",
                    "password": raw_password,
                },
            }
        ],
        "sheets": {
            "Sales": {"filters": [{"token": raw_token, "field": "Region"}]}
        },
    }
    original = copy.deepcopy(workbook)

    plan = prepare_workbook(
        workbook, embed_credentials=False, extract_mode="extract"
    )

    assert isinstance(plan, PublishPlan)
    assert workbook == original
    assert plan.content is not workbook
    datasource = plan.content["datasources"][0]
    assert datasource["path"] == {"local": False}
    assert datasource["connection"]["file"] == {"local": False}
    assert datasource["connection"]["username"] == "analyst"
    assert "password" not in datasource["connection"]
    assert datasource["needsUpload"] is True
    assert "secretRef" not in datasource
    assert plan.datasource_names == ["Local sales"]
    assert len(plan.warnings) == 1
    assert "Local sales" in plan.warnings[0]
    assert "upload" in plan.warnings[0].lower()
    assert str(csv_file) not in " ".join(plan.warnings)
    assert plan.content["sheets"]["Sales"]["filters"] == [{"field": "Region"}]
    _assert_raw_values_absent(plan, [raw_password, raw_token])
    json.dumps(plan.content)


@pytest.mark.parametrize(
    "value",
    [
        "data/input.csv",
        "./data/input.csv",
        "../input.csv",
        "/absolute/input.csv",
        r"C:\data\input.csv",
        "C:/data/input.csv",
        r"\\server\share\input.csv",
        "file:///tmp/input.csv",
        {"local": True},
    ],
)
def test_local_path_syntaxes_are_recognized(value):
    workbook = {"datasources": [{"id": "ds", "name": "Files", "path": value}]}

    plan = prepare_workbook(
        workbook, embed_credentials=False, extract_mode="live"
    )

    datasource = plan.content["datasources"][0]
    assert datasource["path"] == {"local": False}
    assert datasource["needsUpload"] is True
    assert plan.datasource_names == ["Files"]
    assert len(plan.warnings) == 1
    assert "live" in plan.warnings[0].lower()
    assert "extract" in plan.warnings[0].lower()


def test_remote_and_empty_paths_are_preserved():
    workbook = {
        "datasources": [
            {
                "id": "remote",
                "name": "Remote data",
                "path": "https://files.example/data.csv",
                "file": "s3://bucket/data.parquet",
                "nested": [
                    {"path": "https://example.invalid/a"},
                    {"path": {"local": False}},
                    {"file": None},
                    {"file": 42},
                    {"path": ""},
                ],
            }
        ],
        "metadata": {"path": "/outside/a/datasource/is/not/changed"},
    }

    plan = prepare_workbook(
        workbook, embed_credentials=False, extract_mode="live"
    )

    assert plan.content == workbook
    assert plan.content is not workbook
    assert plan.datasource_names == []
    assert plan.warnings == []


def test_embed_credentials_adds_prompt_reference_but_never_raw_secrets():
    secrets = {
        "password": "fake-db-password",
        "secret": "fake-client-secret",
        "token": "fake-access-token",
        "other": "fake-workbook-token",
    }
    workbook = {
        "datasources": [
            {
                "id": "warehouse",
                "name": "Warehouse",
                "connection": {
                    "host": "db.example",
                    "username": "reporting",
                    "password": secrets["password"],
                    "client_secret": secrets["secret"],
                    "accessToken": secrets["token"],
                },
            },
            {
                "id": "plain",
                "name": "Plain",
                "connection": {"host": "other.example"},
            },
        ],
        "metadata": {
            "TOKEN": secrets["other"],
            "nested": [{"Secret": "another-fake-secret"}],
            "keep": [{"value": 3}],
        },
        "safe": {
            "secretRef": {"prompt": False},
            "tokenType": "Bearer",
            "passwordPrompt": "ask",
        },
    }
    original = copy.deepcopy(workbook)

    plan = prepare_workbook(
        workbook, embed_credentials=True, extract_mode="live"
    )

    assert workbook == original
    datasource = plan.content["datasources"][0]
    assert datasource["connection"] == {
        "host": "db.example",
        "username": "reporting",
    }
    assert datasource["secretRef"] == {"prompt": True}
    assert "secretRef" not in plan.content["datasources"][1]
    assert plan.content["metadata"] == {
        "nested": [{}],
        "keep": [{"value": 3}],
    }
    assert plan.content["safe"] == workbook["safe"]
    assert plan.warnings == []
    _assert_raw_values_absent(
        plan, list(secrets.values()) + ["another-fake-secret"]
    )


def test_credentials_are_removed_without_embedding_or_adding_reference():
    workbook = {
        "datasources": [
            {
                "id": "ds",
                "credentials": {
                    "user": "analyst",
                    "PASSWORD": "fake-password",
                    "refresh-token": "fake-refresh-token",
                    "secretKey": "fake-secret-key",
                },
            }
        ],
        "nested": [{"passwd": "fake-passwd"}, {"pwd": "fake-pwd"}],
    }

    plan = prepare_workbook(
        workbook, embed_credentials=False, extract_mode="extract"
    )

    datasource = plan.content["datasources"][0]
    assert datasource["credentials"] == {"user": "analyst"}
    assert "secretRef" not in datasource
    assert plan.content["nested"] == [{}, {}]
    _assert_raw_values_absent(
        plan,
        [
            "fake-password",
            "fake-refresh-token",
            "fake-secret-key",
            "fake-passwd",
            "fake-pwd",
        ],
    )


def test_pathlike_values_mapping_datasources_and_idempotency(tmp_path):
    data_file = tmp_path / "input.duckdb"
    data_file.touch()
    workbook = {
        "datasources": {
            "primary": {
                "id": "primary",
                "file": data_file,
                "password": "fake-password",
            }
        }
    }

    first = prepare_workbook(
        workbook, embed_credentials=True, extract_mode="extract"
    )
    second = prepare_workbook(
        first.content, embed_credentials=True, extract_mode="extract"
    )

    datasource = first.content["datasources"]["primary"]
    assert datasource["file"] == {"local": False}
    assert datasource["needsUpload"] is True
    assert datasource["secretRef"] == {"prompt": True}
    assert first.datasource_names == ["primary"]
    assert second.content == first.content
    assert second.warnings == first.warnings
    assert second.datasource_names == first.datasource_names
    assert isinstance(workbook["datasources"]["primary"]["file"], type(data_file))
    json.dumps(first.content)


def test_non_datasource_changes_are_deep_copies():
    workbook = {"name": "Book", "nested": {"items": [{"value": 1}]}}

    plan = prepare_workbook(
        workbook, embed_credentials=True, extract_mode="live"
    )
    plan.content["nested"]["items"][0]["value"] = 2
    plan.content["nested"]["items"].append({"value": 3})

    assert workbook["nested"]["items"] == [{"value": 1}]
    assert plan.datasource_names == []
    assert plan.warnings == []


def test_invalid_arguments_are_rejected():
    with pytest.raises(ValueError, match="live.*extract"):
        prepare_workbook({}, embed_credentials=False, extract_mode="snapshot")
    with pytest.raises(TypeError, match="dictionary"):
        prepare_workbook([], embed_credentials=False, extract_mode="live")
