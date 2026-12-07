# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tableau Server REST 3.25 client used by the server migration."""
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx


class TableauError(Exception):
    """An HTTP or client-side Tableau request failure."""

    def __init__(self, status: int, message: str):
        self.status = int(status)
        self.message = message
        super().__init__(message)


def _as_list(value: Any) -> List[Any]:
    if value is None:
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        return [value]
    return []


def _items(data: Dict[str, Any], key: str, subkey: str) -> List[Dict[str, Any]]:
    container = data.get(key) or {}
    if not isinstance(container, dict):
        return []
    return _as_list(container.get(subkey))


def _nested_id(value: Any) -> Optional[str]:
    return value.get("id") if isinstance(value, dict) else None


def _integer(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _boolean(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in ("true", "1", "yes")
    return bool(value)


def _tags(item: Dict[str, Any]) -> List[str]:
    tags = item.get("tags") or {}
    if not isinstance(tags, dict):
        return []
    return [tag["label"] for tag in _as_list(tags.get("tag"))
            if isinstance(tag, dict) and tag.get("label") is not None]


class TableauClient:
    _RETRY_STATUSES = frozenset((429, 500, 502, 503, 504))

    def __init__(self, http: httpx.Client, api_version: str = "3.25", page_size: int = 100,
                 retries: int = 3, backoff: float = 0.5, sleep=time.sleep):
        self.http = http
        self.api_version = api_version
        self.page_size = int(page_size)
        if self.page_size < 1:
            raise ValueError("page_size must be positive")
        self.retries = int(retries)
        if self.retries < 0:
            raise ValueError("retries must be non-negative")
        self.backoff = float(backoff)
        self.sleep = sleep
        self.site_id: Optional[str] = None
        self.site_content_url: Optional[str] = None
        self._token: Optional[str] = None
        self._credentials: Optional[Tuple[str, str, str]] = None

    def _retry_delay(self, response: httpx.Response, attempt: int) -> float:
        retry_after = response.headers.get("Retry-After")
        if retry_after is not None:
            try:
                return float(retry_after)
            except (TypeError, ValueError):
                pass
        return self.backoff * 2 ** attempt

    @staticmethod
    def _error(response: httpx.Response) -> TableauError:
        try:
            body = response.json()
        except (TypeError, ValueError):
            body = None
        error = body.get("error") if isinstance(body, dict) else None
        if not isinstance(error, dict):
            error = {}
        summary, detail = error.get("summary"), error.get("detail")
        if summary and detail and str(summary) != str(detail):
            message = "%s: %s" % (summary, detail)
        else:
            message = str(summary or detail or "") or response.text
        return TableauError(response.status_code, message)

    def _request(self, method: str, path: str, _allow_reauth: bool = True,
                 **kwargs: Any) -> httpx.Response:
        base_headers = dict(kwargs.pop("headers", {}) or {})
        attempt = 0
        reauthenticated = False
        while True:
            headers = dict(base_headers)
            headers["Accept"] = "application/json"
            if self._token:
                headers["X-Tableau-Auth"] = self._token
            try:
                response = self.http.request(method, path, headers=headers, **kwargs)
            except httpx.TransportError as exc:
                if attempt < self.retries:
                    self.sleep(self.backoff * 2 ** attempt)
                    attempt += 1
                    continue
                message = str(exc) or exc.__class__.__name__
                raise TableauError(0, message) from exc
            if 200 <= response.status_code < 300:
                return response
            if (response.status_code == 401 and _allow_reauth and not reauthenticated
                    and self._credentials is not None):
                reauthenticated = True
                self.sign_in(*self._credentials)
                continue
            if response.status_code in self._RETRY_STATUSES and attempt < self.retries:
                self.sleep(self._retry_delay(response, attempt))
                attempt += 1
                continue
            raise self._error(response)

    def _json(self, path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        return self._request("GET", path, params=params).json()

    def _site(self, suffix: str) -> str:
        if not self._token or not self.site_id:
            raise TableauError(400, "not signed in")
        return "/api/%s/sites/%s/%s" % (self.api_version, self.site_id, suffix)

    def _server(self, suffix: str) -> str:
        if not self._token:
            raise TableauError(400, "not signed in")
        return "/api/%s/%s" % (self.api_version, suffix)

    def _paged(self, path: str, key: str, subkey: str,
               params: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        result: List[Dict[str, Any]] = []
        page = 1
        while True:
            query = dict(params or {})
            query.update({"pageSize": self.page_size, "pageNumber": page})
            data = self._json(path, query)
            chunk = _items(data, key, subkey)
            result.extend(chunk)
            pagination = data.get("pagination")
            total_raw = pagination.get("totalAvailable") if isinstance(pagination, dict) else None
            try:
                total = int(total_raw)
            except (TypeError, ValueError):
                break
            if len(result) >= total or not chunk:
                break
            page += 1
        return result

    def sign_in(self, token_name: str, token_secret: str,
                site_content_url: str = "") -> Dict[str, Any]:
        payload = {"credentials": {
            "personalAccessTokenName": token_name,
            "personalAccessTokenSecret": token_secret,
            "site": {"contentUrl": site_content_url},
        }}
        data = self._request("POST", "/api/%s/auth/signin" % self.api_version,
                             _allow_reauth=False, json=payload).json()
        credentials = data.get("credentials") or {}
        site = credentials.get("site") or {}
        user = credentials.get("user") or {}
        self._token = credentials.get("token")
        self.site_id = site.get("id")
        self.site_content_url = site.get("contentUrl") or ""
        self._credentials = (token_name, token_secret, site_content_url)
        return {"siteId": self.site_id, "userId": user.get("id"),
                "siteContentUrl": self.site_content_url}

    def sign_out(self) -> None:
        try:
            if self._token:
                self._request("POST", "/api/%s/auth/signout" % self.api_version)
        finally:
            self._token = None
            self.site_id = None
            self.site_content_url = None
            self._credentials = None

    @staticmethod
    def _user(item: Dict[str, Any]) -> Dict[str, Any]:
        return {"id": item.get("id"), "name": item.get("name") or "",
                "fullName": item.get("fullName") or "", "siteRole": item.get("siteRole") or ""}

    def sites(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._server("sites"), "sites", "site")
        return [{"id": s.get("id"), "name": s.get("name") or "",
                 "contentUrl": s.get("contentUrl") or ""} for s in rows]

    def projects(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("projects"), "projects", "project")
        return [{"id": p.get("id"), "name": p.get("name") or "",
                 "description": p.get("description") or "", "parentId": p.get("parentProjectId"),
                 "ownerId": _nested_id(p.get("owner")),
                 "contentPermissions": p.get("contentPermissions")} for p in rows]

    def users(self) -> List[Dict[str, Any]]:
        return [self._user(u) for u in self._paged(self._site("users"), "users", "user")]

    def groups(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("groups"), "groups", "group")
        return [{"id": g.get("id"), "name": g.get("name") or ""} for g in rows]

    def group_users(self, group_id: str) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("groups/%s/users" % group_id), "users", "user")
        return [self._user(u) for u in rows]

    def workbooks(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("workbooks"), "workbooks", "workbook")
        return [{"id": w.get("id"), "name": w.get("name") or "",
                 "contentUrl": w.get("contentUrl") or "", "description": w.get("description") or "",
                 "projectId": _nested_id(w.get("project")), "ownerId": _nested_id(w.get("owner")),
                 "tags": _tags(w), "size": _integer(w.get("size")),
                 "createdAt": w.get("createdAt"), "updatedAt": w.get("updatedAt")} for w in rows]

    def datasources(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("datasources"), "datasources", "datasource")
        return [{"id": d.get("id"), "name": d.get("name") or "",
                 "contentUrl": d.get("contentUrl") or "", "description": d.get("description") or "",
                 "projectId": _nested_id(d.get("project")), "ownerId": _nested_id(d.get("owner")),
                 "tags": _tags(d), "type": d.get("type"), "certified": _boolean(d.get("isCertified")),
                 "createdAt": d.get("createdAt"), "updatedAt": d.get("updatedAt")} for d in rows]

    def datasource_connections(self, id: str) -> List[Dict[str, Any]]:
        path = self._site("datasources/%s/connections" % id)
        try:
            data = self._json(path)
        except TableauError as exc:
            if exc.status != 404:
                raise
            # Some servers use 404 for an existing source with no connection collection.
            if any(d.get("id") == id for d in self.datasources()):
                return []
            raise
        rows = _items(data, "connections", "connection")
        return [{"id": c.get("id"), "type": c.get("type"),
                 "serverAddress": c.get("serverAddress"), "serverPort": c.get("serverPort"),
                 "userName": c.get("userName")} for c in rows]

    def views(self, workbook_id: str) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("workbooks/%s/views" % workbook_id), "views", "view",
                           {"includeUsageStatistics": "true"})
        result = []
        for view in rows:
            content_url = view.get("contentUrl") or ""
            url_name = (content_url.rstrip("/").rsplit("/", 1)[-1]
                        if content_url else view.get("viewUrlName") or "")
            usage = view.get("usage") or {}
            count = usage.get("totalViewCount", view.get("viewCount"))
            result.append({"id": view.get("id"), "name": view.get("name") or "",
                           "contentUrl": content_url, "viewUrlName": url_name,
                           "viewCount": _integer(count)})
        return result

    def schedules(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._server("schedules"), "schedules", "schedule")
        result = []
        for schedule in rows:
            details = schedule.get("frequencyDetails") or {}
            intervals = details.get("intervals") or {}
            interval_rows = _as_list(intervals.get("interval") if isinstance(intervals, dict) else None)
            result.append({"id": schedule.get("id"), "name": schedule.get("name") or "",
                           "state": schedule.get("state"), "type": schedule.get("type"),
                           "frequency": schedule.get("frequency"),
                           "priority": _integer(schedule.get("priority")),
                           "nextRunAt": schedule.get("nextRunAt"), "start": details.get("start"),
                           "end": details.get("end"), "intervals": interval_rows})
        return result

    def extract_tasks(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("tasks/extractRefreshes"), "tasks", "task")
        result = []
        for wrapper in rows:
            task = wrapper.get("extractRefresh", wrapper) or {}
            result.append({"id": task.get("id"), "type": task.get("type"),
                           "priority": _integer(task.get("priority")),
                           "scheduleId": _nested_id(task.get("schedule")),
                           "workbookId": _nested_id(task.get("workbook")),
                           "datasourceId": _nested_id(task.get("datasource"))})
        return result

    def subscriptions(self) -> List[Dict[str, Any]]:
        rows = self._paged(self._site("subscriptions"), "subscriptions", "subscription")
        result = []
        for subscription in rows:
            content = subscription.get("content") or {}
            result.append({"id": subscription.get("id"), "subject": subscription.get("subject") or "",
                           "message": subscription.get("message") or "",
                           "attachImage": _boolean(subscription.get("attachImage")),
                           "attachPdf": _boolean(subscription.get("attachPdf")),
                           "contentType": (content.get("type") or "").lower(),
                           "contentId": content.get("id"),
                           "scheduleId": _nested_id(subscription.get("schedule")),
                           "userId": _nested_id(subscription.get("user"))})
        return result

    @staticmethod
    def _rules(data: Dict[str, Any]) -> List[Dict[str, Any]]:
        permissions = data.get("permissions") or {}
        result = []
        for rule in _as_list(permissions.get("granteeCapabilities")):
            if not isinstance(rule, dict):
                continue
            grantee_type = "user" if isinstance(rule.get("user"), dict) else "group"
            grantee = rule.get(grantee_type)
            if not isinstance(grantee, dict):
                continue
            capabilities_node = rule.get("capabilities") or {}
            capabilities = {}
            for capability in _as_list(capabilities_node.get("capability")):
                if isinstance(capability, dict) and capability.get("name") is not None:
                    capabilities[capability["name"]] = capability.get("mode")
            result.append({"granteeType": grantee_type, "granteeId": grantee.get("id"),
                           "capabilities": capabilities})
        return result

    def permissions(self, kind: str, item_id: str) -> List[Dict[str, Any]]:
        return self._rules(self._json(self._site("%s/%s/permissions" % (kind, item_id))))

    def default_permissions(self, project_id: str, kind: str) -> List[Dict[str, Any]]:
        path = self._site("projects/%s/default-permissions/%s" % (project_id, kind))
        return self._rules(self._json(path))

    def _download(self, kind: str, item_id: str, include_extract: bool) -> bytes:
        response = self._request("GET", self._site("%s/%s/content" % (kind, item_id)),
                                 params={"includeExtract": "True" if include_extract else "False"})
        return response.content

    def download_workbook(self, id: str, include_extract: bool = False) -> bytes:
        return self._download("workbooks", id, include_extract)

    def download_datasource(self, id: str, include_extract: bool = False) -> bytes:
        return self._download("datasources", id, include_extract)

    def view_data_csv(self, view_id: str, filters: Optional[Dict[str, Any]] = None,
                      max_age: Optional[int] = None) -> str:
        params: Dict[str, Any] = {}
        for field, value in (filters or {}).items():
            params["vf_%s" % field] = value
        if max_age is not None:
            params["maxAge"] = max_age
        response = self._request("GET", self._site("views/%s/data" % view_id), params=params)
        return response.text
