# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.migrate.redirects import build_redirects, resolve


@pytest.fixture
def table():
    inv = {"site": {"id": "site-1", "contentUrl": "analytics"},
           "workbooks": [{"id": "w1", "name": "Retail Exasol", "contentUrl": "RetailExasol",
                          "views": [{"name": "Sales by Category", "viewUrlName": "SalesbyCategory"}, {"name": "Overview", "viewUrlName": "Overview"}]},
                         {"id": "w2", "name": "Not moved", "contentUrl": "NotMoved", "views": []}],
           "datasources": [{"id": "d1", "name": "Shared Sales", "contentUrl": "SharedSales"}]}
    return build_redirects(inv, {"workbooks": {"w1": 11}, "datasources": {"d1": 5}})


def test_table_contains_only_moved_items(table):
    assert table["site"] == "analytics"
    assert table["workbooks"] == {"retailexasol": {"id": 11, "name": "Retail Exasol", "tableauId": "w1",
                                                       "views": {"salesbycategory": "Sales by Category", "overview": "Overview"}}}
    assert table["datasources"] == {"sharedsales": {"id": 5, "name": "Shared Sales"}}


@pytest.mark.parametrize("url", [
    "/views/RetailExasol/SalesbyCategory",
    "https://tableau.example.com/views/RetailExasol/SalesbyCategory?:iid=1",
    "/t/analytics/views/RetailExasol/SalesbyCategory",
    "/#/views/RetailExasol/SalesbyCategory",
    "https://tableau.example.com/#/site/analytics/views/retailexasol/SalesbyCategory?:iid=2",
    "/views/RetailExasol/SalesbyCategory/MyCustomView",
    "/authoring/RetailExasol/SalesbyCategory",
])
def test_view_urls(table, url):
    assert resolve(table, url) == "/server/workbooks/11?view=Sales%20by%20Category"


def test_workbook_datasource_and_luid_urls(table):
    assert resolve(table, "/views/RetailExasol") == "/server/workbooks/11"
    assert resolve(table, "/#/workbooks/w1") == "/server/workbooks/11"
    assert resolve(table, "/#/datasources/SharedSales") == "/server/datasources/5"
    assert resolve(table, "/views/RetailExasol/Overview") == "/server/workbooks/11?view=Overview"


def test_unknown_and_wrong_site(table):
    assert resolve(table, "/views/Nope/X") is None and resolve(table, "/views/NotMoved/X") is None
    assert resolve(table, "/t/othersite/views/RetailExasol/Overview") is None
    assert resolve(table, "/views/RetailExasol/UnknownView") == "/server/workbooks/11"       # workbook is known: land on it
    assert resolve(table, "/something/else") is None and resolve(table, "") is None
