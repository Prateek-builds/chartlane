# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Local desktop routes for files, credentials, imports, and process state."""

import os
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from chartlane.desktop.files import FileFormatError, open_workbook, save_workbook
from chartlane.desktop.keychain import CredentialStoreError
from chartlane.desktop.state import get_state


router = APIRouter()


class PathRequest(BaseModel):
    path: str


class SaveWorkbookRequest(BaseModel):
    path: str
    workbook: Dict[str, Any]
    extracts: Optional[Dict[str, str]] = None


class CredentialRequest(BaseModel):
    user: str
    password: str = Field(..., repr=False)


class RefreshRequest(BaseModel):
    datasourceId: str


class OfflineRequest(BaseModel):
    offline: bool


def _version() -> str:
    try:
        import chartlane

        return str(getattr(chartlane, "__version__", "dev"))
    except ImportError:
        return "dev"


def _home(state: Any) -> Path:
    return Path(state.home).expanduser()


def _workbook_extract_dir(state: Any, path: str) -> str:
    stem = Path(path).stem or "workbook"
    return str(_home(state) / "extracts" / "workbooks" / stem)


@router.get("/status")
def status() -> Dict[str, Any]:
    state = get_state()
    server = None
    info = state.server_info
    if isinstance(info, dict) and info:
        # Copy only public fields; remembered credentials must never leak here.
        server = {
            "url": info.get("url"),
            "user": info.get("user"),
            "site": info.get("site") or "default",
        }
    return {
        "version": _version(),
        "home": str(state.home),
        "keychain": state.credentials.backend_name,
        "server": server,
        "offline": bool(state.offline),
    }


@router.post("/workbook/open")
def open_local_workbook(body: PathRequest) -> Dict[str, Any]:
    state = get_state()
    try:
        result = open_workbook(
            body.path, extract_dir=_workbook_extract_dir(state, body.path)
        )
    except FileFormatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="workbook not found") from None
    except OSError:
        raise HTTPException(
            status_code=400, detail="workbook could not be opened"
        ) from None

    state.recents.add(result.path)
    restored = 0
    if result.kind == "chartlanex":
        from .extract_pack import restore_extracts

        try:
            restored = restore_extracts(result.extracts)
        except (OSError, ValueError):
            restored = 0
    return {
        "workbook": result.workbook,
        "path": result.path,
        "kind": result.kind,
        "extracts": result.extracts,
        "restored": restored,
    }


@router.post("/workbook/save")
def save_local_workbook(body: SaveWorkbookRequest) -> Dict[str, str]:
    state = get_state()
    try:
        path = save_workbook(body.path, body.workbook, body.extracts)
    except FileFormatError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (OSError, ValueError):
        raise HTTPException(
            status_code=400, detail="workbook could not be saved"
        ) from None

    state.recents.add(path)
    return {"path": path}


@router.get("/recents")
def list_recents() -> Any:
    return get_state().recents.list()


@router.delete("/recents")
def clear_recents() -> Dict[str, bool]:
    get_state().recents.clear()
    return {"ok": True}


@router.post("/recents/remove")
def remove_recent(body: PathRequest) -> Dict[str, bool]:
    get_state().recents.remove(body.path)
    return {"ok": True}


@router.post("/tableau/open")
def open_tableau(body: PathRequest) -> Dict[str, Any]:
    state = get_state()
    source = Path(body.path).expanduser()
    stem = source.stem or "import"
    filename = os.path.basename(body.path) or source.name or "import"
    out_dir = _home(state) / "extracts" / "imported" / stem

    try:
        from chartlane.importer import convert, package
    except (ImportError, ValueError):
        raise HTTPException(
            status_code=400, detail="workbook importer is unavailable"
        ) from None

    try:
        out_dir.mkdir(parents=True, exist_ok=True)
        result = convert.import_path(
            body.path, out_dir=str(out_dir), filename=filename
        )
    except (package.PackageError, ValueError, ImportError, OSError) as exc:
        reason = str(exc).strip() or exc.__class__.__name__
        raise HTTPException(
            status_code=400,
            detail="Could not import %s: %s" % (filename, reason),
        ) from exc

    return {"workbook": result["workbook"], "report": result["report"]}


@router.put("/credentials/{account}")
def put_credential(account: str, body: CredentialRequest) -> Dict[str, bool]:
    state = get_state()
    try:
        state.credentials.set(
            account, {"user": body.user, "password": body.password}
        )
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="invalid credential") from None
    except CredentialStoreError:
        raise HTTPException(
            status_code=500, detail="credential store unavailable"
        ) from None
    return {"ok": True}


@router.get("/credentials/{account}")
def get_credential(account: str) -> Dict[str, Any]:
    state = get_state()
    try:
        secret = state.credentials.get(account)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid credential") from None
    except CredentialStoreError:
        raise HTTPException(
            status_code=500, detail="credential store unavailable"
        ) from None

    if secret is None:
        return {"exists": False, "user": None}
    user = secret.get("user")
    return {"exists": True, "user": user if isinstance(user, str) else None}


@router.delete("/credentials/{account}")
def delete_credential(account: str) -> Dict[str, bool]:
    state = get_state()
    try:
        state.credentials.delete(account)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid credential") from None
    except CredentialStoreError:
        raise HTTPException(
            status_code=500, detail="credential store unavailable"
        ) from None
    return {"ok": True}


@router.post("/extract/refresh")
def refresh_extract(body: RefreshRequest) -> Any:
    try:
        from chartlane.api.data import store
    except ImportError:
        raise HTTPException(
            status_code=501, detail="extract refresh is not available"
        ) from None

    refresh = getattr(store, "refresh", None)
    if not callable(refresh):
        raise HTTPException(
            status_code=501, detail="extract refresh is not available"
        )

    try:
        return refresh(body.datasourceId)
    except KeyError:
        raise HTTPException(status_code=404, detail="datasource not found") from None
    except Exception:
        # Do not propagate arbitrary backend exception text, which may contain
        # connection details or credential material.
        raise HTTPException(status_code=400, detail="extract refresh failed") from None


@router.post("/offline")
def set_offline(body: OfflineRequest) -> Dict[str, bool]:
    state = get_state()
    state.offline = body.offline
    return {"offline": bool(state.offline)}
