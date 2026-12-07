# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

import chartlane.api.workbooks as workbooks


@pytest.fixture
def client(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setattr(
        workbooks,
        "DEMO_SAMPLE",
        tmp_path / "repo-demo-not-installed.json",
    )
    app = FastAPI()
    app.include_router(workbooks.router)
    with TestClient(app) as test_client:
        yield test_client


def _workbook_url(name: str) -> str:
    return "/api/workbooks/" + quote(name, safe="")


def test_workbook_crud_listing_and_pretty_storage(
    client: TestClient, tmp_path: Path
) -> None:
    name = "Sales 2024-Q1_final.v1"
    payload = {
        "title": "Revenue café",
        "sheets": [
            {"name": "Overview", "rows": []},
            {
                "name": "Details",
                "rows": [],
                "nested": {"active": True, "value": None},
            },
        ],
        "parameters": [{"name": "Top N", "value": 10}],
    }

    response = client.put(_workbook_url(name), json=payload)
    assert response.status_code == 200
    assert response.json() == payload

    path = tmp_path / "workbooks" / (name + ".json")
    assert path.is_file()
    assert path.read_text(encoding="utf-8") == (
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    )

    response = client.get(_workbook_url(name))
    assert response.status_code == 200
    assert response.json() == payload

    modified_time = 1_700_000_000
    os.utime(path, (modified_time, modified_time))

    response = client.get("/api/workbooks")
    assert response.status_code == 200
    listing = response.json()
    assert len(listing) == 1
    assert set(listing[0]) == {"name", "updated", "sheets"}
    assert listing[0]["name"] == name
    assert listing[0]["sheets"] == 2
    assert listing[0]["updated"] == datetime.fromtimestamp(
        modified_time, tz=timezone.utc
    ).isoformat()

    response = client.delete(_workbook_url(name))
    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert not path.exists()

    assert client.get(_workbook_url(name)).status_code == 404
    assert client.get("/api/workbooks").json() == []


def test_missing_workbook_returns_404(client: TestClient) -> None:
    response = client.get("/api/workbooks/missing")
    assert response.status_code == 404
    assert response.json()["detail"] == "Workbook not found"

    response = client.delete("/api/workbooks/missing")
    assert response.status_code == 404
    assert response.json()["detail"] == "Workbook not found"


@pytest.mark.parametrize(
    "name",
    [".hidden", "bad/name", "bad\\name", "bad:name", "bad*name"],
)
def test_invalid_workbook_names_return_400(
    client: TestClient, name: str
) -> None:
    response = client.put(_workbook_url(name), json={"sheets": []})
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid workbook name"


def test_empty_and_path_traversal_names_are_rejected() -> None:
    for name in ("", "..", "../outside", "folder/../../outside"):
        with pytest.raises(HTTPException) as exc_info:
            workbooks._validate_name(name)
        assert exc_info.value.status_code == 400


def test_listing_copies_demo_workbook_when_available(
    client: TestClient, tmp_path: Path, monkeypatch
) -> None:
    source = tmp_path / "repo-sample.json"
    document = {
        "title": "Sample",
        "sheets": {
            "Overview": {"rows": []},
            "Details": {"columns": []},
        },
    }
    source.write_text(json.dumps(document), encoding="utf-8")
    monkeypatch.setattr(workbooks, "DEMO_SAMPLE", source)

    response = client.get("/api/workbooks")
    assert response.status_code == 200

    destination = tmp_path / "workbooks" / "sample.json"
    assert destination.is_file()
    assert destination.read_bytes() == source.read_bytes()

    listing = response.json()
    assert len(listing) == 1
    assert listing[0]["name"] == "sample"
    assert listing[0]["sheets"] == 2
    assert datetime.fromisoformat(listing[0]["updated"]).tzinfo is not None


def test_chartlane_home_is_read_at_call_time(
    client: TestClient, tmp_path: Path, monkeypatch
) -> None:
    first_home = tmp_path / "first-home"
    second_home = tmp_path / "second-home"

    monkeypatch.setenv("CHARTLANE_HOME", str(first_home))
    response = client.put(
        "/api/workbooks/first", json={"sheets": []}
    )
    assert response.status_code == 200

    monkeypatch.setenv("CHARTLANE_HOME", str(second_home))
    assert client.get("/api/workbooks/first").status_code == 404

    response = client.put(
        "/api/workbooks/second", json={"sheets": [{"name": "One"}]}
    )
    assert response.status_code == 200

    assert (first_home / "workbooks" / "first.json").is_file()
    assert not (first_home / "workbooks" / "second.json").exists()
    assert (second_home / "workbooks" / "second.json").is_file()
    assert not (second_home / "workbooks" / "first.json").exists()
