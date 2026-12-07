# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Server-session routes for the ChartLane Desktop sidecar."""

import tempfile
from typing import Union, Any, Dict, List, Optional
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import external_files, extract_pack, server_extras
from .publish_prep import prepare_workbook
from .server_client import ServerClient, ServerError
from .state import get_state


router = APIRouter()


class SignInBody(BaseModel):
    url: str
    user: str
    password: str
    site: str = "default"
    remember: bool = False


class OpenBody(BaseModel):
    kind: str
    id: Union[int, str]


class PublishBody(BaseModel):
    kind: str
    projectId: Union[int, str]
    name: str
    workbook: Dict[str, Any]
    overwrite: bool = False
    extractMode: str = "live"
    embedCredentials: bool = False
    description: str = ""
    tags: Optional[List[str]] = None
    permissions: str = "project"
    includeExternalFiles: bool = False


def _server_error(error: ServerError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=error.message)


def _bad_request(error: Exception) -> HTTPException:
    return HTTPException(status_code=400, detail=str(error))


def _credential_account(base_url: str) -> str:
    # Strip possible userinfo and retain the port to distinguish local servers.
    host = urlsplit(base_url).netloc.rsplit("@", 1)[-1]
    return "server:" + host


@router.post("/server/signin")
def signin(body: SignInBody) -> Any:
    state = get_state()
    if state.offline:
        raise HTTPException(status_code=503, detail="offline")

    client: Optional[ServerClient] = None
    try:
        client = ServerClient(body.url)
        me = client.signin(body.user, body.password, body.site)
    except ServerError as exc:
        if client is not None:
            client.close()
        raise _server_error(exc) from None
    except ValueError as exc:
        if client is not None:
            client.close()
        raise _bad_request(exc) from None
    except Exception:
        if client is not None:
            client.close()
        raise

    if body.remember:
        try:
            state.credentials.set(
                _credential_account(client.base_url),
                {
                    "user": body.user,
                    "password": body.password,
                    "site": body.site,
                },
            )
        except Exception:
            client.close()
            raise HTTPException(
                status_code=500, detail="credential storage failed"
            ) from None

    previous = state.client
    state.client = client
    state.server_info = {
        "url": client.base_url,
        "user": body.user,
        "site": body.site,
    }
    if previous is not None:
        previous.close()
    return me


@router.post("/server/signout")
def signout() -> Dict[str, bool]:
    state = get_state()
    client = state.server()
    try:
        client.signout()
    except ServerError as exc:
        raise _server_error(exc) from None
    finally:
        if state.client is client:
            state.client = None
            state.server_info = None
        client.close()
    return {"ok": True}


@router.get("/server/projects")
def projects() -> Any:
    client = get_state().server()
    try:
        return client.projects()
    except ServerError as exc:
        raise _server_error(exc) from None


@router.get("/server/items")
def items(
    kind: str, projectId: Optional[str] = None, q: Optional[str] = None
) -> Any:
    client = get_state().server()
    try:
        return client.list_items(kind, project_id=projectId, query=q)
    except ServerError as exc:
        raise _server_error(exc) from None
    except ValueError as exc:
        raise _bad_request(exc) from None


@router.post("/server/open")
def open_item(body: OpenBody) -> Any:
    client = get_state().server()
    try:
        return client.get_content(body.kind, body.id)
    except ServerError as exc:
        raise _server_error(exc) from None
    except ValueError as exc:
        raise _bad_request(exc) from None


@router.post("/server/publish")
def publish(body: PublishBody) -> Dict[str, Any]:
    client = get_state().server()
    try:
        plan = prepare_workbook(
            body.workbook,
            embed_credentials=body.embedCredentials,
            extract_mode=body.extractMode,
        )
        content = plan.content
        warnings = list(plan.warnings)

        if body.includeExternalFiles and body.kind == "workbooks":
            with tempfile.TemporaryDirectory(
                prefix="chartlane-publish-"
            ) as tempdir:
                files = extract_pack.collect_extracts(body.workbook, tempdir)
                content, external_warnings = (
                    external_files.attach_external_files(plan.content, files)
                )
            warnings.extend(external_warnings)

        response = client.publish(
            body.kind,
            body.projectId,
            body.name,
            content,
            overwrite=body.overwrite,
            description=body.description,
            tags=body.tags,
        )
    except ServerError as exc:
        raise _server_error(exc) from None
    except (TypeError, ValueError) as exc:
        raise _bad_request(exc) from None

    if isinstance(response, dict):
        result = dict(response)
    elif response is None:
        result = {}
    else:
        result = {"response": response}
    result["warnings"] = warnings

    if body.permissions != "project":
        try:
            groups = server_extras.list_groups(client)
            rules = server_extras.build_rules(
                body.permissions, body.kind, groups
            )
            item_id = result.get("id")
            if item_id is None:
                raise ValueError("publish response did not include an item id")
            server_extras.put_permissions(
                client, body.kind, item_id, rules
            )
        except ValueError as exc:
            result["warnings"].append(str(exc))
        except ServerError as exc:
            result["warnings"].append(
                "could not set permissions: {}".format(exc.message)
            )

    return result


__all__ = ["router"]
