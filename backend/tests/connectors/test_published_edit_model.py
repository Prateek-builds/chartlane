# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from copy import deepcopy

import duckdb

from tests.server.conftest import api, db  # noqa: F401
from chartlane.connectors import viewer_credentials  # noqa: F401


MODEL_PASSWORD = "MODEL-SECRET-PW"


def _database(tmp_path):
    path = str(tmp_path / "model.duckdb")
    con = duckdb.connect(path)
    con.execute(
        "CREATE TABLE customers AS SELECT * FROM "
        "(VALUES (1,'East'),(2,'West')) v(id,region)"
    )
    con.execute(
        "CREATE TABLE orders AS SELECT * FROM "
        "(VALUES (1,1,10.5),(2,2,20.0),(3,1,5.25)) "
        "v(id,customer_id,sales)"
    )
    con.close()
    return path


def _connection(database):
    return {
        "host": "",
        "port": 0,
        "database": database,
        "schema": "",
        "identity": "none",
        "initialSql": "",
        "options": {},
        "credentials": "embedded",
        "hasCredentials": False,
        "user": "",
    }


def _model():
    return {
        "tables": [
            {
                "id": "pt_orders",
                "name": "orders",
                "table": "orders",
                "connection": "c1",
            },
            {
                "id": "pt_customers",
                "name": "customers",
                "table": "customers",
                "connection": "c1",
            },
        ],
        "logical": [
            {
                "id": "lt_orders",
                "name": "Orders",
                "physical": {
                    "root": "pt_orders",
                    "joins": [],
                    "unions": [],
                },
            },
            {
                "id": "lt_customers",
                "name": "Customers",
                "physical": {
                    "root": "pt_customers",
                    "joins": [],
                    "unions": [],
                },
            },
        ],
        "relationships": [
            {
                "from": "lt_orders",
                "to": "lt_customers",
                "on": [
                    {"left": "customer_id", "op": "=", "right": "id"},
                ],
                "cardinality": {"from": "many", "to": "one"},
                "integrity": {"from": "all", "to": "some"},
            },
        ],
    }


def _draft(database, with_connection_credentials=False):
    model_connection = _connection(database)
    model_connection["kind"] = "duckdb"
    if with_connection_credentials:
        model_connection["user"] = "model_service"
        model_connection["password"] = MODEL_PASSWORD

    return {
        "kind": "duckdb",
        "connection": _connection(database),
        "table": "",
        "customSql": "",
        "parameters": [],
        "mode": "live",
        "extract": {"mode": "full", "key": ""},
        "filters": [],
        "model": _model(),
        "connections": {"c1": model_connection},
    }


def test_publish_get_edit_and_republish_model(api, tmp_path):
    database = _database(tmp_path)
    admin = api.as_("admin")
    project_id = api.project("Published model editing")
    new_draft = _draft(database, with_connection_credentials=True)
    original_model = deepcopy(new_draft["model"])

    created = admin.post(
        "/api/connect/published",
        json={
            "draft": new_draft,
            "projectId": project_id,
            "name": "Orders model",
            "comment": "initial model",
        },
    )
    assert created.status_code in (200, 201), created.text
    assert created.json()["revision"] == 1
    datasource_id = created.json()["id"]

    loaded_response = admin.get("/api/connect/published/%s" % datasource_id)
    assert loaded_response.status_code == 200, loaded_response.text
    loaded = loaded_response.json()["draft"]
    assert loaded["revision"] == 1
    assert loaded["model"] == original_model
    assert loaded["connections"]["c1"]["database"] == database
    assert loaded["connections"]["c1"]["hasCredentials"] is True
    assert "secret_ref" not in json.dumps(loaded)
    assert MODEL_PASSWORD not in json.dumps(loaded)

    content_path = "/api/server/datasources/%s/content" % datasource_id
    before_content = admin.get(content_path).json()
    secret_ref = before_content["connections"]["c1"]["secret_ref"]
    assert secret_ref.startswith("store:")

    changed_model = deepcopy(loaded["model"])
    changed_model["relationships"][0]["cardinality"] = {
        "from": "one",
        "to": "many",
    }
    loaded["model"] = changed_model

    revised = admin.post(
        "/api/connect/published/%s/revision" % datasource_id,
        json={"draft": loaded, "comment": "change relationship"},
    )
    assert revised.status_code == 200, revised.text
    assert revised.json() == {"id": datasource_id, "revision": 2}
    assert MODEL_PASSWORD not in revised.text

    again_response = admin.get("/api/connect/published/%s" % datasource_id)
    assert again_response.status_code == 200, again_response.text
    again = again_response.json()["draft"]
    assert again["revision"] == 2
    assert again["model"] == changed_model
    assert again["model"]["relationships"][0]["cardinality"] == {
        "from": "one",
        "to": "many",
    }
    assert again["connections"]["c1"]["database"] == database
    assert again["connections"]["c1"]["hasCredentials"] is True
    assert "secret_ref" not in json.dumps(again)
    assert MODEL_PASSWORD not in json.dumps(again)

    after_content = admin.get(content_path).json()
    assert after_content["model"] == changed_model
    assert after_content["connections"]["c1"]["secret_ref"] == secret_ref

    from chartlane.connectors.secrets import resolve_secret

    assert resolve_secret(secret_ref) == {
        "user": "model_service",
        "password": MODEL_PASSWORD,
    }


def test_invalid_model_revision_returns_422(api, tmp_path):
    database = _database(tmp_path)
    admin = api.as_("admin")
    project_id = api.project("Invalid published model")

    created = admin.post(
        "/api/connect/published",
        json={
            "draft": _draft(database),
            "projectId": project_id,
            "name": "Model validation",
            "comment": "initial model",
        },
    )
    assert created.status_code in (200, 201), created.text
    datasource_id = created.json()["id"]

    loaded = admin.get(
        "/api/connect/published/%s" % datasource_id
    ).json()["draft"]
    original_model = deepcopy(loaded["model"])
    loaded["model"] = {
        "tables": ["orders"],
        "logical": [],
        "relationships": [],
    }

    response = admin.post(
        "/api/connect/published/%s/revision" % datasource_id,
        json={"draft": loaded, "comment": "invalid model"},
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"]

    unchanged = admin.get(
        "/api/connect/published/%s" % datasource_id
    ).json()["draft"]
    assert unchanged["revision"] == 1
    assert unchanged["model"] == original_model
