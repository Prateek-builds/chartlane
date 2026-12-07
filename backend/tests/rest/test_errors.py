# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.rest import errors as e
from chartlane.server import errors as se


def test_constructors():
    n = e.not_found("workbook", 7)
    assert (n.status, n.code, n.summary) == (404, "404006", "Not Found") and "7" in n.detail
    assert e.not_found("datasource", 1).code == "404008" and e.not_found("user", 1).code == "404003" and e.not_found("group", 1).code == "404004"
    assert e.not_found("project", 1).code == "404002" and e.not_found("schedule", 1).code == "404009" and e.not_found("whatever", 1).code == "404000"
    assert e.conflict("workbook", "W").status == 409 and e.conflict("workbook", "W").code == "409006"
    assert e.conflict("group", "g").code == "409002" and e.conflict("project", "p").code == "409005" and e.conflict("user", "u").code == "409001"
    assert e.missing_attribute("name").code == "400002" and e.invalid_attribute("siteRole", "unknown").code == "400003"
    assert e.forbidden("no").status == 403 and e.forbidden("no").code == "403004"


def test_map_server_error():
    m = e.map_server_error(se.NotFound("not found"), "workbook")
    assert (m.status, m.code) == (404, "404006")
    assert e.map_server_error(se.Conflict("already exists"), "workbook").code == "409006"
    assert e.map_server_error(se.BadInput("bad"), None).code == "400000"
    assert e.map_server_error(se.Forbidden("nope")).status == 403
    assert e.map_server_error(se.Unauthorized("x")).code == "401002"


def test_translate_context_manager():
    with pytest.raises(e.RestError) as ex:
        with e.translate("group"):
            raise se.NotFound("not found")
    assert ex.value.code == "404004"
    with pytest.raises(e.RestError) as ex:
        with e.translate("group"):
            raise se.Conflict("exists")
    assert ex.value.code == "409002"
