# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Small, session-aware HTTP client for a ChartLane Server."""

import json
from typing import Any, Dict, Optional
from urllib.parse import quote, urlsplit

import httpx


class ServerError(Exception):
    """An error response returned by ChartLane Server."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message
        self.conflict = status == 409


def normalize_url(url: str) -> str:
    value = (url or "").strip()
    if not value:
        raise ValueError("server URL is required")
    if "://" in value and not value.lower().startswith(("http://", "https://")):
        raise ValueError("server URL must use http or https")
    if not value.lower().startswith(("http://", "https://")):
        value = "https://" + value
    value = value.rstrip("/")
    parsed = urlsplit(value)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError("invalid server URL")
    return value


class ServerClient:
    def __init__(
        self, base_url: str, transport: Optional[httpx.BaseTransport] = None
    ):
        self.base_url = normalize_url(base_url)
        self._client = httpx.Client(
            base_url=self.base_url,
            transport=transport,
            timeout=30.0,
            headers={"X-ChartLane-Client": "web"},
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "ServerClient":
        return self

    def __exit__(self, exc_type: Any, exc: Any, traceback: Any) -> None:
        self.close()

    @staticmethod
    def _kind(kind: str) -> str:
        if kind not in ("workbooks", "datasources"):
            raise ValueError("kind must be 'workbooks' or 'datasources'")
        return kind

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        response = self._client.request(method, path, **kwargs)
        if not 200 <= response.status_code < 300:
            try:
                payload = response.json()
            except ValueError:
                payload = None
            detail = payload.get("detail") if isinstance(payload, dict) else None
            if detail is not None:
                message = (
                    detail
                    if isinstance(detail, str)
                    else json.dumps(detail, ensure_ascii=False)
                )
            else:
                message = response.text
            raise ServerError(response.status_code, message)
        if response.status_code == 204 or not response.content:
            return None
        return response.json()

    def signin(self, username: str, password: str, site: str = "default") -> dict:
        payload = self._request(
            "POST",
            "/api/server/auth/signin",
            json={"username": username, "password": password, "site": site},
        )
        if isinstance(payload, dict) and "me" in payload:
            return payload["me"]
        return payload

    def signout(self) -> None:
        self._request("POST", "/api/server/auth/signout")

    def me(self) -> dict:
        return self._request("GET", "/api/server/auth/me")

    def providers(self) -> Any:
        return self._request("GET", "/api/server/auth/providers")

    def projects(self) -> list:
        return self._request("GET", "/api/server/projects")

    def list_items(
        self,
        kind: str,
        project_id: Optional[str] = None,
        query: Optional[str] = None,
    ) -> list:
        params: Dict[str, Any] = {}
        if project_id is not None:
            params["projectId"] = project_id
        if query is not None:
            params["q"] = query
        return self._request(
            "GET", "/api/server/" + self._kind(kind), params=params
        )

    def publish(
        self,
        kind: str,
        project_id: str,
        name: str,
        content: Any,
        overwrite: bool = False,
        description: str = "",
        tags: Optional[list] = None,
        comment: str = "",
        connection_type: str = "",
    ) -> dict:
        body = {
            "projectId": project_id,
            "name": name,
            "content": content,
            "overwrite": overwrite,
            "description": description,
            "tags": tags if tags is not None else [],
            "comment": comment,
            "connectionType": connection_type,
        }
        return self._request(
            "POST", "/api/server/" + self._kind(kind) + "/publish", json=body
        )

    def get_content(self, kind: str, item_id: str) -> dict:
        path = "/api/server/{}/{}/content".format(
            self._kind(kind), quote(str(item_id), safe="")
        )
        return self._request("GET", path)

    def export_session(self) -> dict:
        return {
            "base_url": self.base_url,
            "cookies": dict(self._client.cookies),
        }

    @classmethod
    def from_session(
        cls,
        data: Dict[str, Any],
        transport: Optional[httpx.BaseTransport] = None,
    ) -> "ServerClient":
        base_url = data.get("base_url", data.get("url"))
        if not base_url:
            raise ValueError("session is missing base_url")
        client = cls(base_url, transport=transport)
        try:
            for name, value in data.get("cookies", {}).items():
                client._client.cookies.set(name, value)
        except Exception:
            client.close()
            raise
        return client
