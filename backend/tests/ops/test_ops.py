# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import io
import json
import logging

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.ops import health, metrics, state
from chartlane.ops.logging import JsonFormatter, configure_logging
from chartlane.ops.middleware import RequestMetricsMiddleware


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    metrics.reset()
    state.draining = False
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite://")
    yield
    state.draining = False


def make_app():
    app = FastAPI()
    app.add_middleware(RequestMetricsMiddleware)
    app.include_router(health.router)

    @app.get("/items/{item_id}")
    def item(item_id: int):
        return {"id": item_id}

    @app.get("/boom")
    def boom():
        raise RuntimeError("x")

    return app


def test_healthz_and_readyz_ok():
    c = TestClient(make_app())
    assert c.get("/healthz").json() == {"status": "ok"}
    r = c.get("/readyz")
    assert r.status_code == 200 and r.json()["checks"]["database"] == "ok"


def test_readyz_503_when_database_down(monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "postgresql+psycopg2://u:p@127.0.0.1:1/none")
    r = TestClient(make_app()).get("/readyz")
    assert r.status_code == 503 and r.json()["status"] == "not ready"
    assert r.json()["checks"]["database"] != "ok"
    assert "p@" not in r.text  # no credentials in the answer


def test_readyz_503_while_draining_but_healthz_stays_ok():
    c = TestClient(make_app())
    state.begin_drain()
    assert c.get("/readyz").status_code == 503
    assert c.get("/healthz").status_code == 200


def test_metrics_text_after_requests():
    c = TestClient(make_app())
    c.get("/items/1"); c.get("/items/2"); c.get("/nope")
    body = c.get("/metrics")
    assert body.headers["content-type"].startswith("text/plain")
    t = body.text
    assert 'chartlane_http_requests_total{method="GET",route="/items/{item_id}",status="200"} 2' in t
    assert 'route="unmatched"' in t
    assert 'chartlane_http_request_seconds_bucket{method="GET",route="/items/{item_id}",le="+Inf"} 2' in t
    assert 'chartlane_http_request_seconds_count{method="GET",route="/items/{item_id}"} 2' in t
    assert "# TYPE chartlane_http_request_seconds histogram" in t
    assert "/healthz" not in t


def test_query_metrics_and_queue_depth():
    metrics.observe_query("trino", 0.3, True)
    metrics.observe_query("trino", 3.0, False)
    metrics.set_queue_depth_provider(lambda: 7)
    t = metrics.render()
    assert 'chartlane_queries_total{connector="trino",outcome="ok"} 1' in t
    assert 'chartlane_queries_total{connector="trino",outcome="error"} 1' in t
    assert 'chartlane_query_seconds_bucket{connector="trino",le="0.5"} 1' in t
    assert 'chartlane_query_seconds_sum{connector="trino"} 3.3' in t
    assert "chartlane_job_queue_depth 7" in t
    metrics.set_queue_depth_provider(lambda: 1 / 0)
    assert "chartlane_job_queue_depth 0" in metrics.render()


def test_label_escaping():
    metrics.observe_query('we"ird\\x\n', 0.1, True)
    assert 'connector="we\\"ird\\\\x\\n"' in metrics.render()


def test_request_id_header_echo_and_generated():
    c = TestClient(make_app())
    assert c.get("/items/1", headers={"X-Request-ID": "abc123"}).headers["x-request-id"] == "abc123"
    assert len(c.get("/items/1").headers["x-request-id"]) >= 16


def test_json_formatter_and_access_log():
    stream = io.StringIO()
    h = logging.StreamHandler(stream)
    h.setFormatter(JsonFormatter())
    lg = logging.getLogger("chartlane.access")
    lg.addHandler(h); lg.setLevel(logging.INFO)
    try:
        c = TestClient(make_app())
        c.get("/items/5"); c.get("/healthz")
    finally:
        lg.removeHandler(h)
    lines = [json.loads(x) for x in stream.getvalue().splitlines()]
    assert len(lines) == 1  # health probes are not logged
    rec = lines[0]
    assert rec["method"] == "GET" and rec["path"] == "/items/5" and rec["status"] == 200
    assert rec["level"] == "INFO" and rec["logger"] == "chartlane.access" and "ts" in rec and rec["request_id"]
    assert isinstance(rec["ms"], (int, float))


def test_json_formatter_exception_and_extra():
    rec = logging.LogRecord("x", logging.ERROR, __file__, 1, "bad %s", ("thing",), None)
    rec.tenant = "t1"
    try:
        raise ValueError("oops")
    except ValueError:
        import sys
        rec.exc_info = sys.exc_info()
    out = json.loads(JsonFormatter().format(rec))
    assert out["message"] == "bad thing" and out["tenant"] == "t1" and "ValueError" in out["exception"]


def test_configure_logging_idempotent():
    configure_logging("INFO", json_logs=True)
    n = len(logging.getLogger().handlers)
    configure_logging("INFO", json_logs=True)
    assert len(logging.getLogger().handlers) == n == 1
    logging.getLogger().handlers.clear()


def test_unhandled_error_counts_500():
    c = TestClient(make_app(), raise_server_exceptions=False)
    assert c.get("/boom").status_code == 500
    assert 'route="/boom",status="500"} 1' in metrics.render()
