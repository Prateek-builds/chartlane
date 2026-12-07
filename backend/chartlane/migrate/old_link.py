# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Public browser helpers for opening unmigrated Tableau links."""

from fastapi import APIRouter
from fastapi.responses import HTMLResponse, Response

router = APIRouter()

OLD_LINK_SCRIPT = """// location.hash is read in the browser because fragments never reach the server.
async function chartlaneOldLink(loc, fetchFn, base) {
  const url = loc.hash ? loc.hash.slice(1) : loc.pathname + loc.search;
  const response = await fetchFn(base + '/api/migrate/redirect?url=' + encodeURIComponent(url));
  if (!response.ok) {
    return false;
  }
  const body = await response.json();
  loc.replace(base + body.to);
  return true;
}
"""

OLD_LINK_PAGE = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Opening ...</title>
</head>
<body>
  <p id="opening">Opening ...</p>
  <p id="not-migrated" hidden>
    This Tableau link has not been migrated yet
    <a href="/server">Open ChartLane</a>
  </p>
  <script>
""" + OLD_LINK_SCRIPT + """
window.addEventListener('load', async function () {
  const opened = await chartlaneOldLink(window.location, fetch, '');
  if (!opened) {
    document.getElementById('opening').hidden = true;
    document.getElementById('not-migrated').hidden = false;
  }
});
  </script>
</body>
</html>
"""


@router.get("/api/migrate/old-link.js")
def old_link_script() -> Response:
    return Response(content=OLD_LINK_SCRIPT, media_type="application/javascript")


@router.get("/api/migrate/old-link")
def old_link_page() -> HTMLResponse:
    return HTMLResponse(content=OLD_LINK_PAGE)
