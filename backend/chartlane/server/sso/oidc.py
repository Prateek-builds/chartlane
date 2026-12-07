# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""OpenID Connect authorization-code sign-in with PKCE for ChartLane Server."""

import base64
import hashlib
import secrets
import urllib.parse
from typing import TYPE_CHECKING, Any, Dict, Tuple

import httpx
from authlib.jose import JsonWebKey, JsonWebToken

from . import SsoError, mapping

if TYPE_CHECKING:
    from chartlane.server.auth_providers import ExternalIdentity


_HTTP_TIMEOUT = 5.0
_DISCOVERY_FIELDS = (
    "issuer",
    "authorization_endpoint",
    "token_endpoint",
    "jwks_uri",
)

# Symmetric algorithms and "none" are deliberately not registered.  In
# particular, an RSA public key must never be usable as an HMAC secret.
jwt = JsonWebToken(
    [
        "RS256",
        "RS384",
        "RS512",
        "ES256",
        "ES384",
        "PS256",
    ]
)


def _valid_discovery_document(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    return all(
        isinstance(value.get(field), str) and bool(value.get(field).strip())
        for field in _DISCOVERY_FIELDS
    )


def _required_config(cfg: Any, name: str) -> str:
    if not isinstance(cfg, dict):
        raise SsoError("not_configured")
    value = cfg.get(name)
    if not isinstance(value, str) or not value:
        raise SsoError("not_configured")
    return value


def discover(url: str) -> dict:
    """Retrieve and minimally validate an OIDC discovery document."""
    try:
        response = httpx.get(url, timeout=_HTTP_TIMEOUT)
    except Exception as exc:
        raise SsoError("idp_unreachable") from exc

    if response.status_code < 200 or response.status_code >= 300:
        raise SsoError("idp_unreachable")

    try:
        document = response.json()
    except Exception as exc:
        raise SsoError("idp_unreachable") from exc

    if not _valid_discovery_document(document):
        raise SsoError("idp_unreachable")
    return document


def redirect_uri(base: str) -> str:
    """Return the public callback URL for the authorization-code flow."""
    return base.rstrip("/") + "/api/server/auth/sso/oidc/callback"


def _add_query(endpoint: str, params: Dict[str, str]) -> str:
    try:
        parts = urllib.parse.urlsplit(endpoint)
        # Parameters controlled by ChartLane replace any same-named parameters that
        # happened to be present in the discovered endpoint.
        query = [
            (key, value)
            for key, value in urllib.parse.parse_qsl(
                parts.query, keep_blank_values=True
            )
            if key not in params
        ]
        query.extend(params.items())
        return urllib.parse.urlunsplit(
            (
                parts.scheme,
                parts.netloc,
                parts.path,
                urllib.parse.urlencode(query),
                parts.fragment,
            )
        )
    except Exception as exc:
        raise SsoError("idp_unreachable") from exc


def start_login(
    cfg: dict, base: str, state: str
) -> Tuple[str, Dict[str, Any]]:
    """Build the IdP authorization URL and the server-side OIDC state data."""
    discovery_url = _required_config(cfg, "discoveryUrl")
    client_id = _required_config(cfg, "clientId")
    discovery = discover(discovery_url)

    scopes = cfg.get("scopes") or "openid profile email"
    if not isinstance(scopes, str):
        raise SsoError("not_configured")

    # 48 random bytes encode to exactly 64 unpadded base64url characters,
    # satisfying the PKCE verifier length and character requirements.
    code_verifier = secrets.token_urlsafe(48)
    nonce = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(code_verifier.encode("ascii")).digest()
    ).rstrip(b"=").decode("ascii")

    authorize_url = _add_query(
        discovery["authorization_endpoint"],
        {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri(base),
            "scope": scopes,
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        },
    )

    # Keeping the discovery document with the server-side state ties token
    # validation to the same metadata used when this login was initiated.
    state_data = {
        "codeVerifier": code_verifier,
        "nonce": nonce,
        "discovery": discovery,
    }
    return authorize_url, state_data


def finish_login(
    cfg: dict,
    base: str,
    code: str,
    state_data: dict,
    settings: Any,
) -> "ExternalIdentity":
    """Exchange an authorization code and validate the resulting ID token."""
    discovery_url = _required_config(cfg, "discoveryUrl")
    client_id = _required_config(cfg, "clientId")
    client_secret = _required_config(cfg, "clientSecret")

    if not isinstance(code, str) or not code:
        raise SsoError("bad_response")
    if not isinstance(state_data, dict):
        raise SsoError("bad_response")

    code_verifier = state_data.get("codeVerifier")
    expected_nonce = state_data.get("nonce")
    if (
        not isinstance(code_verifier, str)
        or not code_verifier
        or not isinstance(expected_nonce, str)
        or not expected_nonce
    ):
        raise SsoError("bad_response")

    discovery = state_data.get("discovery")
    if not _valid_discovery_document(discovery):
        discovery = discover(discovery_url)

    form = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri(base),
        "code_verifier": code_verifier,
        "client_id": client_id,
        "client_secret": client_secret,
    }

    try:
        token_response = httpx.post(
            discovery["token_endpoint"],
            data=form,
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
            timeout=_HTTP_TIMEOUT,
        )
    except Exception as exc:
        raise SsoError("idp_unreachable") from exc

    # An HTTP error from the token endpoint (invalid grant, bad client secret,
    # PKCE mismatch, replayed code, and so on) is a failed IdP response, not a
    # connectivity failure.
    if token_response.status_code < 200 or token_response.status_code >= 300:
        raise SsoError("bad_response")

    try:
        token_data = token_response.json()
    except Exception as exc:
        raise SsoError("bad_response") from exc

    if not isinstance(token_data, dict):
        raise SsoError("bad_response")
    id_token = token_data.get("id_token")
    if not isinstance(id_token, str) or not id_token:
        raise SsoError("bad_response")

    try:
        jwks_response = httpx.get(
            discovery["jwks_uri"], timeout=_HTTP_TIMEOUT
        )
    except Exception as exc:
        raise SsoError("idp_unreachable") from exc

    if jwks_response.status_code < 200 or jwks_response.status_code >= 300:
        raise SsoError("bad_response")

    claims_options = {
        "iss": {
            "essential": True,
            "values": [discovery["issuer"]],
        },
        "aud": {
            "essential": True,
            "values": [client_id],
        },
        "exp": {"essential": True},
        "nonce": {
            "essential": True,
            "value": expected_nonce,
        },
    }

    try:
        jwks = jwks_response.json()
        if not isinstance(jwks, dict) or not isinstance(jwks.get("keys"), list):
            raise ValueError("Invalid JWKS document")

        keys = JsonWebKey.import_key_set(jwks)
        claims = jwt.decode(
            id_token,
            keys,
            claims_options=claims_options,
        )
        claims.validate()
    except Exception as exc:
        raise SsoError("bad_response") from exc

    # Authlib validates issuer, audience and expiry from claims_options.  These
    # explicit checks also cover audience arrays and nonce consistently across
    # supported Authlib versions (nonce is not a registered JWT claim).
    if claims.get("iss") != discovery["issuer"]:
        raise SsoError("bad_response")

    audience = claims.get("aud")
    if isinstance(audience, str):
        audience_valid = audience == client_id
    elif isinstance(audience, (list, tuple)):
        audience_valid = client_id in audience
    else:
        audience_valid = False
    if not audience_valid:
        raise SsoError("bad_response")

    if "exp" not in claims:
        raise SsoError("bad_response")
    if claims.get("nonce") != expected_nonce:
        raise SsoError("bad_response")

    try:
        username_claim = cfg.get("usernameClaim") or "preferred_username"
        name_claim = cfg.get("nameClaim") or "name"
        email_claim = cfg.get("emailClaim") or "email"
        groups_claim = cfg.get("groupsClaim") or "groups"

        return mapping.build_identity(
            "oidc",
            cfg,
            claims.get(username_claim),
            claims.get(name_claim),
            claims.get(email_claim),
            claims.get(groups_claim),
            settings,
        )
    except SsoError:
        raise
    except Exception as exc:
        raise SsoError("bad_response") from exc
