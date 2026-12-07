# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for translating unexpected query driver failures into safe responses."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import chartlane.api.query_runner as query_runner


def _run_with_failure(monkeypatch, error):
    def fail_run_sheet(*args, **kwargs):
        raise error

    monkeypatch.setattr(query_runner, "run_sheet", fail_run_sheet)
    monkeypatch.setattr(
        query_runner.chartlane.jobs.stores, "get_extract_store", lambda: None
    )

    caller = SimpleNamespace(viewer=None)
    workbook = {"datasources": []}
    sheet = {"datasource": "sales"}
    datasource = {
        "kind": "exasol",
        "connection": {
            "host": "db.internal.example",
            "database": "SALES",
        },
    }
    return query_runner.run_query(
        caller, workbook, sheet, None, None, datasource
    )


def _assert_friendly_bad_gateway(error):
    assert error.status_code == 502
    assert isinstance(error.detail, str)
    assert error.detail.strip()


def test_os_error_becomes_friendly_bad_gateway(monkeypatch):
    error = OSError("[Errno 61] Connection refused password=secret")

    with pytest.raises(HTTPException) as caught:
        _run_with_failure(monkeypatch, error)

    _assert_friendly_bad_gateway(caught.value)
    assert "password=secret" not in caught.value.detail
    assert "secret" not in caught.value.detail


def test_driver_module_error_becomes_friendly_bad_gateway(monkeypatch):
    ExaError = type(
        "ExaError",
        (Exception,),
        {"__module__": "pyexasol.exceptions"},
    )
    error = ExaError("getaddrinfo failed")

    with pytest.raises(HTTPException) as caught:
        _run_with_failure(monkeypatch, error)

    _assert_friendly_bad_gateway(caught.value)


def test_unrelated_error_propagates_unchanged(monkeypatch):
    error = ValueError("bad formula")

    with pytest.raises(ValueError) as caught:
        _run_with_failure(monkeypatch, error)

    assert caught.value is error
    assert str(caught.value) == "bad formula"
