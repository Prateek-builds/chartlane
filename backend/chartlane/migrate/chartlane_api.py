# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Small HTTP client for the ChartLane Server API used by server migration."""

from typing import Any, Dict, Iterable, List, Optional
import secrets

import httpx


class ChartLaneError(Exception):
    """An error response returned by ChartLane Server."""

    def __init__(self, status: int, message: Any):
        self.status = int(status)
        self.message = str(message)
        super().__init__(self.message)


class ChartLaneClient:
    """ChartLane Server client.

    The supplied client owns the session cookies. In particular, signing in
    therefore also authenticates subsequent requests made through ``http``.
    """

    def __init__(self, http: httpx.Client):
        self.http = http
        self.http.headers.update({"X-ChartLane-Client": "web"})

    def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        response = self.http.request(method, "/api/server" + path, **kwargs)
        if response.status_code >= 400:
            detail: Any = None
            try:
                payload = response.json()
                if isinstance(payload, dict):
                    detail = payload.get("detail")
                    if detail is None:
                        detail = payload.get("message")
            except ValueError:
                pass
            if detail is None:
                detail = response.text
            if not detail:
                detail = response.reason_phrase or ("HTTP %s" % response.status_code)
            raise ChartLaneError(response.status_code, detail)
        return response

    @staticmethod
    def _collection(kind: str) -> str:
        aliases = {
            "project": "projects",
            "projects": "projects",
            "workbook": "workbooks",
            "workbooks": "workbooks",
            "datasource": "datasources",
            "datasources": "datasources",
        }
        try:
            return aliases[kind.lower()]
        except (KeyError, AttributeError):
            raise ValueError("unknown ChartLane item kind: %s" % kind)

    @staticmethod
    def _same_parent(actual: Any, expected: Any) -> bool:
        if actual == expected:
            return True
        if actual is None or expected is None:
            return False
        return str(actual) == str(expected)

    def sign_in(self, username: str, password: str) -> Dict[str, Any]:
        response = self._request(
            "POST", "/auth/signin",
            json={"username": username, "password": password},
        )
        return response.json()

    def projects(self) -> List[Dict[str, Any]]:
        projects = self._request("GET", "/projects").json()
        # ChartLane's display paths use "Parent / Child"; migration paths use "/".
        for project in projects:
            path = project.get("path")
            if path:
                project["path"] = str(path).replace(" / ", "/")
        return projects

    def ensure_project(
        self,
        path: str,
        content_permissions: str = "managed_by_owner",
        description: str = "",
    ) -> int:
        parts = [part for part in path.split("/") if part]
        if not parts:
            raise ValueError("project path must not be empty")

        known = self.projects()
        parent_id: Any = None
        for index, name in enumerate(parts):
            project = next(
                (
                    item for item in known
                    if item.get("name") == name
                    and self._same_parent(item.get("parentId"), parent_id)
                ),
                None,
            )
            if project is None:
                is_leaf = index == len(parts) - 1
                body = {
                    "name": name,
                    "parentId": parent_id,
                    "description": description if is_leaf else "",
                    "contentPermissions": (
                        content_permissions if is_leaf else "managed_by_owner"
                    ),
                }
                project = self._request("POST", "/projects", json=body).json()
                known.append(project)
            parent_id = project["id"]
        return parent_id

    def users(self) -> List[Dict[str, Any]]:
        return self._request("GET", "/users").json()

    def groups(self) -> List[Dict[str, Any]]:
        return self._request("GET", "/groups").json()

    def ensure_group(self, name: str) -> int:
        for group in self.groups():
            if group.get("name") == name:
                return group["id"]
        return self._request("POST", "/groups", json={"name": name}).json()["id"]

    def set_group_members(self, group_id: int, user_ids: Iterable[int]) -> None:
        self._request(
            "PUT", "/groups/%s/members" % group_id,
            json={"userIds": list(user_ids)},
        )

    def ensure_user(
        self,
        username: str,
        display_name: str,
        email: Optional[str],
        site_role: str,
        password: Optional[str] = None,
    ) -> int:
        wanted = username.casefold()
        for user in self.users():
            if str(user.get("username", "")).casefold() == wanted:
                return user["id"]
        body = {
            "username": username,
            "displayName": display_name,
            "email": email,
            "password": secrets.token_urlsafe(24) if password is None else password,
            "siteRole": site_role,
        }
        return self._request("POST", "/users", json=body).json()["id"]

    def set_permissions(
        self, kind: str, item_id: int, rules: List[Dict[str, Any]]
    ) -> None:
        collection = self._collection(kind)
        self._request(
            "PUT", "/%s/%s/permissions" % (collection, item_id),
            json={"rules": rules},
        )

    def set_default_permissions(
        self, project_id: int, kind: str, rules: List[Dict[str, Any]]
    ) -> None:
        collection = self._collection(kind)
        if collection not in ("workbooks", "datasources"):
            raise ValueError("default permissions are for workbooks or datasources")
        self._request(
            "PUT", "/projects/%s/default-permissions/%s" % (project_id, collection),
            json={"rules": rules},
        )

    def publish(
        self, kind: str, project_id: int, name: str, content: Any, **extra: Any
    ) -> Dict[str, Any]:
        collection = self._collection(kind)
        if collection not in ("workbooks", "datasources"):
            raise ValueError("only workbooks and datasources can be published")
        body = {"name": name, "projectId": project_id, "content": content}
        body.update(extra)
        return self._request(
            "POST", "/%s/publish" % collection, json=body
        ).json()

    def set_owner(self, kind: str, item_id: int, owner_id: int) -> None:
        collection = self._collection(kind)
        if collection not in ("workbooks", "datasources"):
            raise ValueError("only workbooks and datasources have content owners")
        self._request(
            "PATCH", "/%s/%s" % (collection, item_id),
            json={"ownerId": owner_id},
        )

    def set_project_owner(self, project_id: int, owner_id: int) -> None:
        self._request(
            "PATCH", "/projects/%s" % project_id,
            json={"ownerId": owner_id},
        )

    def certify(self, datasource_id: int, certified: bool, note: str) -> None:
        self._request(
            "POST", "/datasources/%s/certify" % datasource_id,
            json={"certified": certified, "note": note},
        )

    def schedules(self) -> List[Dict[str, Any]]:
        """Return the ChartLane schedules visible to the signed-in user."""
        return self._request("GET", "/schedules").json()

    def create_schedule(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Create a schedule; duplicate names surface as a 409 ChartLaneError."""
        return self._request("POST", "/schedules", json=body).json()

    def tasks(
        self, kind: Optional[str] = None, target_id: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        """List tasks, optionally filtered by kind and target id."""
        params: Dict[str, Any] = {}
        if kind is not None:
            params["kind"] = kind
        if target_id is not None:
            params["targetId"] = target_id
        return self._request("GET", "/tasks", params=params).json()

    def create_task(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Create an extract refresh, subscription, or data alert task."""
        return self._request("POST", "/tasks", json=body).json()

    def delete(self, kind: str, item_id: int) -> None:
        """DELETE /workbooks/{id} or /datasources/{id} (kind: workbooks|datasources)."""
        self._request("DELETE", "/%s/%s" % (kind, item_id))
