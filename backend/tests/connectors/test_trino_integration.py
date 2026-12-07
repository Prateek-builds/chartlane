# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Runs against a real Trino (docker/trino/docker-compose.yml). Skipped when Trino is not reachable."""
import os
import urllib.parse
import urllib.request

import pytest

from chartlane.connectors.base import ConnectionSpec
from chartlane.connectors.registry import create_connector
from chartlane.identity import ViewerContext

URL = os.environ.get("CHARTLANE_TEST_TRINO_URL", "http://localhost:8080")


def _up():
    try:
        urllib.request.urlopen(URL + "/v1/info", timeout=2).read()
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _up(), reason="Trino is not running (docker compose -f docker/trino/docker-compose.yml up -d)")

p = urllib.parse.urlparse(URL)
SPEC = ConnectionSpec(kind="trino", host=p.hostname or "localhost", port=p.port or 8080, database="tpch", schema="tiny",
                      identity="impersonate", options={"http_scheme": "http"})


def conn(viewer):
    return create_connector(SPEC, viewer=viewer)


def test_query_runs_as_the_viewer():
    for name in ("ann.lee", "bob"):
        c = conn(ViewerContext(username=name))
        res = c.execute("SELECT current_user AS u")
        assert res.rows == [[name]]
        c.close()


def test_tpch_data_and_schema():
    c = conn(ViewerContext(username="ann"))
    res = c.execute("SELECT count(*) AS n FROM nation")
    assert res.rows == [[25]]
    names = {t.name for t in c.tables("tiny")}
    assert {"nation", "orders", "customer"} <= names
    c.close()


def test_rendered_dialect_sql_executes_on_trino():
    from chartlane.compiler.dialects import render
    sql = render("SELECT regionkey, COUNT(*) AS n, MAX(name) AS m FROM nation GROUP BY regionkey ORDER BY regionkey DESC", "trino", limit=3)
    c = conn(ViewerContext(username="ann"))
    res = c.execute(sql)
    assert len(res.rows) == 3 and res.rows[0][0] == 4
    c.close()


def test_without_viewer_nothing_runs():
    from chartlane.connectors.pools import IdentityRequired
    with pytest.raises(IdentityRequired):
        conn(None).execute("SELECT 1")
