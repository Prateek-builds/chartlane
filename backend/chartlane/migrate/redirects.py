# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Build and resolve Tableau-to-ChartLane URL redirects."""

from typing import Optional
from urllib.parse import quote, unquote, urlsplit


def build_redirects(inventory: dict, id_map: dict, site_content_url: Optional[str] = None) -> dict:
    """Build a redirect table containing only successfully migrated items."""
    moved = id_map or {}
    workbook_ids = moved.get("workbooks") or {}
    datasource_ids = moved.get("datasources") or {}
    site = site_content_url
    if site is None:
        site = (inventory.get("site") or {}).get("contentUrl")

    table = {"site": site, "workbooks": {}, "datasources": {}}
    for workbook in inventory.get("workbooks") or []:
        tableau_id = workbook.get("id")
        if tableau_id not in workbook_ids:
            continue
        content_url = workbook.get("contentUrl")
        if not content_url:
            continue
        views = {}
        for view in workbook.get("views") or []:
            view_url_name = view.get("viewUrlName")
            if view_url_name:
                views[str(view_url_name).lower()] = view.get("name") or ""
        table["workbooks"][str(content_url).lower()] = {
            "id": workbook_ids[tableau_id],
            "name": workbook.get("name") or "",
            "tableauId": tableau_id,
            "views": views,
        }

    for datasource in inventory.get("datasources") or []:
        tableau_id = datasource.get("id")
        if tableau_id not in datasource_ids:
            continue
        content_url = datasource.get("contentUrl")
        if not content_url:
            continue
        table["datasources"][str(content_url).lower()] = {
            "id": datasource_ids[tableau_id],
            "name": datasource.get("name") or "",
        }
    return table


def _route_parts(url: str) -> list:
    if not isinstance(url, str) or not url:
        return []
    try:
        parsed = urlsplit(url)
    except ValueError:
        return []

    route = parsed.path
    # Tableau's hash-based URLs keep their route, and sometimes their query,
    # in the fragment. A fragment on a normal path URL is not a route.
    if parsed.fragment and parsed.path in ("", "/"):
        route = parsed.fragment
    route = route.split("?", 1)[0]
    return [unquote(part) for part in route.split("/") if part]


def _workbook_url(workbook: dict, view_url_name: Optional[str] = None) -> str:
    base = "/server/workbooks/%s" % workbook["id"]
    if view_url_name is None:
        return base
    view_name = (workbook.get("views") or {}).get(view_url_name.lower())
    if view_name is None:
        # A known workbook is still a useful destination for an unknown view
        # or a custom view whose original sheet no longer exists.
        return base
    return base + "?view=" + quote(str(view_name))


def resolve(table: dict, url: str) -> Optional[str]:
    """Resolve a supported Tableau URL, returning None when it is unknown."""
    parts = _route_parts(url)
    if not parts:
        return None

    # Both /t/SITE/... and the hash-router's /site/SITE/... carry a site.
    if parts[0].lower() in ("t", "site"):
        if len(parts) < 2:
            return None
        expected_site = table.get("site")
        if expected_site is None or parts[1].lower() != str(expected_site).lower():
            return None
        parts = parts[2:]
    if not parts:
        return None

    kind = parts[0].lower()
    workbooks = table.get("workbooks") or {}

    if kind == "views":
        if len(parts) < 2 or len(parts) > 4:
            return None
        workbook = workbooks.get(parts[1].lower())
        if workbook is None:
            return None
        # A fourth segment is a Tableau custom-view name; the sheet in the
        # third segment remains the appropriate ChartLane destination.
        return _workbook_url(workbook, parts[2] if len(parts) >= 3 else None)

    if kind == "authoring":
        if len(parts) != 3:
            return None
        workbook = workbooks.get(parts[1].lower())
        return _workbook_url(workbook, parts[2]) if workbook is not None else None

    if kind == "workbooks" and len(parts) == 2:
        tableau_id = parts[1].lower()
        for workbook in workbooks.values():
            stored_id = workbook.get("tableauId")
            if stored_id is not None and str(stored_id).lower() == tableau_id:
                return _workbook_url(workbook)
        return None

    if kind == "datasources" and len(parts) == 2:
        datasource = (table.get("datasources") or {}).get(parts[1].lower())
        if datasource is not None:
            return "/server/datasources/%s" % datasource["id"]
    return None
