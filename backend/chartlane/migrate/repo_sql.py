# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Read-only Tableau repository queries used by the work-side migration tools."""

import re
from typing import Any, Dict

from sqlalchemy import text


READ_ONLY_SQL: Dict[str, str] = {
    "repository_usage": """
SELECT
    s.url_namespace AS site_url_namespace,
    w.repository_url AS workbook_repository_url,
    COUNT(DISTINCT vs.user_id) AS users,
    SUM(vs.nviews) AS views,
    MAX(vs.time) AS last_viewed
FROM _views_stats AS vs
JOIN _views AS v ON v.id = vs.view_id
JOIN _workbooks AS w ON w.id = v.workbook_id
JOIN _sites AS s ON s.id = w.site_id
WHERE vs.time >= :since
GROUP BY s.url_namespace, w.repository_url
ORDER BY s.url_namespace, w.repository_url
""".strip(),
}

_COMMENTS = re.compile(r"--[^\r\n]*|/\*.*?\*/", re.DOTALL)
_START = re.compile(r"^\s*(?:SELECT|WITH)\b", re.IGNORECASE)
_FORBIDDEN = re.compile(
    r"\b(?:insert|update|delete|drop|alter|create|grant|revoke|copy|"
    r"truncate|merge|call|exec|execute)\b",
    re.IGNORECASE,
)


def assert_read_only(sql: str) -> None:
    """Validate that *sql* is one comment-free, read-only SELECT/WITH statement."""
    if not isinstance(sql, str):
        raise ValueError("SQL must be a string")
    cleaned = _COMMENTS.sub("", sql)
    if ";" in cleaned:
        raise ValueError("read-only SQL must not contain semicolons")
    if not _START.match(cleaned):
        raise ValueError("read-only SQL must start with SELECT or WITH")
    match = _FORBIDDEN.search(cleaned)
    if match:
        raise ValueError("forbidden SQL keyword: %s" % match.group(0))


def fetch_usage(engine: Any, since: str) -> Dict[str, Dict[str, Any]]:
    """Return workbook usage since an ISO date, keyed by site/workbook URL."""
    sql = READ_ONLY_SQL["repository_usage"]
    assert_read_only(sql)
    usage: Dict[str, Dict[str, Any]] = {}

    with engine.begin() as connection:
        if connection.dialect.name == "postgresql":
            connection.execute(text("SET TRANSACTION READ ONLY"))
        rows = connection.execute(text(sql), {"since": since}).mappings()
        for row in rows:
            key = "%s/%s" % (
                row["site_url_namespace"],
                row["workbook_repository_url"],
            )
            last_viewed = row["last_viewed"]
            usage[key] = {
                "views": int(row["views"] or 0),
                "users": int(row["users"] or 0),
                "lastViewed": "" if last_viewed is None else str(last_viewed),
            }
    return usage
