# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Public SAML and OpenID Connect single sign-on routes."""

import logging
from typing import Any, Dict, Optional

from fastapi import Depends, Form, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from chartlane.api.server_auth import open_session, set_session_cookie
from chartlane.api.server_deps import get_db, make_router
from chartlane.server import models, provisioning
from chartlane.server.config import get_settings
from chartlane.server.errors import Forbidden, Unauthorized
from chartlane.server.sso import SsoError, mapping, oidc, saml, store


router = make_router()
logger = logging.getLogger(__name__)


def _fail(code: str) -> RedirectResponse:
    logger.warning('sso failed: %s', code)
    return RedirectResponse(
        "/server#/signin?sso_error={}".format(code),
        status_code=303,
    )


def _commit_fail(db: Session, code: str) -> Response:
    """Persist consumed state or provisioning changes before failing."""
    db.commit()
    return _fail(code)


def _enabled_config(db: Session, protocol: str) -> Dict[str, Any]:
    setting = store.get_setting(db, protocol)
    if setting is None or not setting.get("enabled"):
        raise SsoError("disabled")
    if not store.public_view(setting).get("configured"):
        raise SsoError("not_configured")

    config = setting.get("config")
    if not isinstance(config, dict):
        raise SsoError("not_configured")
    return config


def _find_site(db: Session, content_url: Any) -> models.Site:
    if not isinstance(content_url, str) or not content_url:
        raise SsoError("bad_state")
    site = (
        db.query(models.Site)
        .filter_by(content_url=content_url)
        .one_or_none()
    )
    if site is None:
        raise SsoError("bad_state")
    return site


def _replace_state_data(
    db: Session,
    token: str,
    data: Dict[str, Any],
) -> None:
    row = db.query(store.SsoState).filter_by(id=token).one_or_none()
    if row is None:
        raise SsoError("bad_state")
    row.data = data
    db.flush()


def _complete_signin(
    db: Session,
    request: Request,
    identity: Any,
    state_data: Dict[str, Any],
    settings: Any,
) -> Response:
    site = _find_site(db, state_data.get("site"))
    user = provisioning.sync_identity(db, identity, site.id, settings)
    _, token = open_session(db, request, user, site, settings)

    next_url = store.safe_next(state_data.get("next"))
    db.commit()
    response = RedirectResponse(next_url, status_code=303)
    set_session_cookie(response, token, settings)
    return response


@router.get("/auth/sso/providers")
def sso_providers(db: Session = Depends(get_db)):
    return {"providers": store.enabled_providers(db)}


@router.get("/auth/sso/saml/metadata")
def saml_metadata(
    request: Request,
    db: Session = Depends(get_db),
):
    try:
        setting = store.get_setting(db, "saml")
        if setting is None or not store.public_view(setting).get("configured"):
            return Response(status_code=404)

        config = setting.get("config")
        if not isinstance(config, dict):
            return Response(status_code=404)
        base = store.public_base_url(config, str(request.base_url))
        metadata = saml.sp_metadata_xml(config, base)
        return Response(content=metadata, media_type="application/xml")
    except Exception:
        return Response(status_code=404)


@router.get("/auth/sso/saml/login")
def saml_login(
    request: Request,
    site: str = "default",
    next: Optional[str] = None,
    db: Session = Depends(get_db),
):
    try:
        store.purge_expired(db)
        config = _enabled_config(db, "saml")
        _find_site(db, site)

        next_url = store.safe_next(next)
        token = store.create_state(
            db,
            "saml",
            {"site": site, "next": next_url},
        )
        base = store.public_base_url(config, str(request.base_url))
        redirect_url, request_id = saml.start_login(config, base, token)
        _replace_state_data(
            db,
            token,
            {
                "site": site,
                "next": next_url,
                "requestId": request_id,
            },
        )

        db.commit()
        return RedirectResponse(redirect_url, status_code=302)
    except SsoError as exc:
        return _commit_fail(db, exc.code)
    except Exception:
        return _commit_fail(db, "bad_response")


@router.post("/auth/sso/saml/acs")
def saml_acs(
    request: Request,
    SAMLResponse: Optional[str] = Form(None),
    RelayState: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    try:
        state_data = store.consume_state(db, "saml", RelayState or "")
        # State consumption must survive every subsequent validation failure.
        db.commit()
        if state_data is None:
            raise SsoError("bad_state")

        settings = get_settings()
        config = _enabled_config(db, "saml")
        if not SAMLResponse:
            raise SsoError("bad_response")

        request_id = state_data.get("requestId")
        if not isinstance(request_id, str) or not request_id:
            raise SsoError("bad_response")

        base = store.public_base_url(config, str(request.base_url))
        identity = saml.process_response(
            config,
            base,
            SAMLResponse,
            request_id,
            settings,
            lambda assertion_id, expires_at: store.remember_assertion(
                db, assertion_id, expires_at
            ),
        )
        return _complete_signin(db, request, identity, state_data, settings)
    except SsoError as exc:
        return _commit_fail(db, exc.code)
    except Unauthorized:
        return _commit_fail(db, "inactive")
    except Forbidden:
        return _commit_fail(db, "not_licensed")
    except Exception:
        return _commit_fail(db, "bad_response")


@router.get("/auth/sso/oidc/login")
def oidc_login(
    request: Request,
    site: str = "default",
    next: Optional[str] = None,
    db: Session = Depends(get_db),
):
    try:
        store.purge_expired(db)
        config = _enabled_config(db, "oidc")
        _find_site(db, site)

        next_url = store.safe_next(next)
        token = store.create_state(
            db,
            "oidc",
            {"site": site, "next": next_url},
        )
        base = store.public_base_url(config, str(request.base_url))
        authorize_url, protocol_data = oidc.start_login(config, base, token)

        state_data = dict(protocol_data)
        state_data.update({"site": site, "next": next_url})
        _replace_state_data(db, token, state_data)

        db.commit()
        return RedirectResponse(authorize_url, status_code=302)
    except SsoError as exc:
        return _commit_fail(db, exc.code)
    except Exception:
        return _commit_fail(db, "bad_response")


@router.get("/auth/sso/oidc/callback")
def oidc_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    db: Session = Depends(get_db),
):
    try:
        state_data = store.consume_state(db, "oidc", state or "")
        # Consume the state even when the IdP returned an error or the code is
        # missing, so neither response can be retried with the same state.
        db.commit()
        if state_data is None:
            raise SsoError("bad_state")
        if error is not None or not code:
            raise SsoError("bad_response")

        settings = get_settings()
        config = _enabled_config(db, "oidc")
        base = store.public_base_url(config, str(request.base_url))
        identity = oidc.finish_login(
            config,
            base,
            code,
            state_data,
            settings,
        )
        return _complete_signin(db, request, identity, state_data, settings)
    except SsoError as exc:
        return _commit_fail(db, exc.code)
    except Unauthorized:
        return _commit_fail(db, "inactive")
    except Forbidden:
        return _commit_fail(db, "not_licensed")
    except Exception:
        return _commit_fail(db, "bad_response")
