# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.rest import common as c


def test_paging_defaults_and_limits():
    assert c.parse_paging(None, None) == (100, 1)
    assert c.parse_paging("10", "3") == (10, 3)
    for bad in (("0", "1"), ("2000", "1"), ("10", "0"), ("x", "1"), ("10", "-1")):
        with pytest.raises(c.RestError) as e:
            c.parse_paging(*bad)
        assert e.value.status == 400 and e.value.code == "400000"


ALLOWED = {"name": "str", "size": "num", "updatedAt": "date", "tags": "list"}
ROWS = [
    {"name": "Sales", "size": 10, "updatedAt": "2024-01-05T00:00:00Z", "tags": ["a", "b"]},
    {"name": "sales plan", "size": 30, "updatedAt": "2024-03-01T00:00:00Z", "tags": ["b"]},
    {"name": "Costs", "size": 20, "updatedAt": "2023-12-31T00:00:00Z", "tags": []},
]


def q(filter=None, sort=None, size=100, number=1):
    f = c.parse_filter(filter, ALLOWED) if filter else []
    s = c.parse_sort(sort, ALLOWED) if sort else []
    return c.apply_query(ROWS, f, s, size, number)


def names(rows):
    return [r["name"] for r in rows]


def test_filter_operators():
    assert names(q("name:eq:Sales")[0]) == ["Sales"]
    assert names(q("name:cieq:sales")[0]) == ["Sales"]
    assert names(q("name:neq:Sales")[0]) == ["Costs", "sales plan"] or sorted(names(q("name:neq:Sales")[0])) == ["Costs", "sales plan"]
    assert sorted(names(q("name:in:[Sales,Costs]")[0])) == ["Costs", "Sales"]
    assert sorted(names(q("size:gt:10")[0])) == ["Costs", "sales plan"]
    assert sorted(names(q("size:gte:20")[0])) == ["Costs", "sales plan"]
    assert names(q("size:lt:20")[0]) == ["Sales"]
    assert sorted(names(q("size:lte:20")[0])) == ["Costs", "Sales"]
    assert sorted(names(q("tags:has:b")[0])) == ["Sales", "sales plan"]
    assert names(q("updatedAt:gte:2024-01-01T00:00:00Z,size:gt:10")[0]) == ["sales plan"]


def test_filter_errors():
    for bad in ("nope:eq:x", "name:zz:x", "name:eq", "size:gt:abc", "name:in:a,b"):
        with pytest.raises(c.RestError) as e:
            c.parse_filter(bad, ALLOWED)
        assert e.value.status == 400


def test_sort_and_paging():
    rows, total = q(sort="name:asc")
    assert names(rows) == ["Costs", "Sales", "sales plan"] and total == 3
    assert names(q(sort="size:desc")[0]) == ["sales plan", "Costs", "Sales"]
    rows, total = q(sort="name:asc", size=2, number=2)
    assert names(rows) == ["sales plan"] and total == 3
    assert q(size=2, number=9)[0] == []
    with pytest.raises(c.RestError):
        c.parse_sort("nope:asc", ALLOWED)
    with pytest.raises(c.RestError):
        c.parse_sort("name:sideways", ALLOWED)


def test_paged_shape_uses_strings():
    out = c.paged("workbooks", "workbook", [{"id": "1"}], 5, 1, 1)
    assert out == {"pagination": {"pageNumber": "1", "pageSize": "1", "totalAvailable": "5"}, "workbooks": {"workbook": [{"id": "1"}]}}
    assert c.paged("tags", "tag", [], 0, 100, 1)["tags"] == {"tag": []}


def test_error_body_and_iso():
    assert c.error_body(404, "404000", "Not Found", "Workbook not found") == {"error": {"summary": "Not Found", "detail": "Workbook not found", "code": "404000"}}
    import datetime as dt
    assert c.iso(dt.datetime(2024, 5, 1, 10, 0, 0)) == "2024-05-01T10:00:00Z"
    assert c.iso(None) is None
