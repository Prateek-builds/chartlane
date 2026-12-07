# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SAML 2.0 service-provider operations for ChartLane single sign-on."""

from __future__ import annotations

import datetime as dt
from typing import Any, Callable, Dict, List, Mapping, Optional, Tuple
from urllib.parse import urlsplit

from onelogin.saml2.auth import OneLogin_Saml2_Auth
from onelogin.saml2.idp_metadata_parser import OneLogin_Saml2_IdPMetadataParser
from onelogin.saml2.settings import OneLogin_Saml2_Settings
from onelogin.saml2.utils import OneLogin_Saml2_Utils

from chartlane.server.auth_providers import ExternalIdentity
from chartlane.server.sso import SsoError, mapping


_ACS_PATH = "/api/server/auth/sso/saml/acs"
_METADATA_PATH = "/api/server/auth/sso/saml/metadata"
_POST_BINDING = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"
_REDIRECT_BINDING = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect"
_EMAIL_NAMEID_FORMAT = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
_RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"


def acs_url(base: str) -> str:
    """Return the assertion consumer service URL for a public base URL."""
    return base.rstrip("/") + _ACS_PATH


def _metadata_url(base: str) -> str:
    return base.rstrip("/") + _METADATA_PATH


def _bare_certificate(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        return ""
    return OneLogin_Saml2_Utils.format_cert(value, heads=False).strip()


def parse_idp_metadata(xml: str) -> Dict[str, str]:
    """Extract the IdP connection fields needed by ChartLane from SAML metadata."""
    try:
        parsed = OneLogin_Saml2_IdPMetadataParser.parse(xml)
        idp = parsed.get("idp") or {}

        entity_id = idp.get("entityId")
        sso_service = idp.get("singleSignOnService") or {}
        if isinstance(sso_service, dict):
            sso_url = sso_service.get("url")
        else:
            sso_url = sso_service

        certificate = idp.get("x509cert")
        if not certificate:
            certificates = idp.get("x509certMulti") or {}
            signing_certificates = certificates.get("signing") or []
            if signing_certificates:
                certificate = signing_certificates[0]

        entity_id = entity_id.strip() if isinstance(entity_id, str) else ""
        sso_url = sso_url.strip() if isinstance(sso_url, str) else ""
        certificate = _bare_certificate(certificate)

        if not entity_id or not sso_url or not certificate:
            raise SsoError("bad_response")

        return {
            "idpEntityId": entity_id,
            "idpSsoUrl": sso_url,
            "idpCertificate": certificate,
        }
    except SsoError:
        raise
    except Exception as exc:
        raise SsoError("bad_response") from exc


def _settings(cfg: dict, base: str) -> dict:
    """Build python3-saml settings for ChartLane's service provider."""
    idp_entity_id = cfg.get("idpEntityId")
    idp_sso_url = cfg.get("idpSsoUrl")
    idp_certificate = cfg.get("idpCertificate")

    if not isinstance(idp_entity_id, str) or not idp_entity_id.strip():
        raise SsoError("not_configured")
    if not isinstance(idp_sso_url, str) or not idp_sso_url.strip():
        raise SsoError("not_configured")

    try:
        idp_certificate = _bare_certificate(idp_certificate)
    except Exception as exc:
        raise SsoError("not_configured") from exc
    if not idp_certificate:
        raise SsoError("not_configured")

    sp_entity_id = cfg.get("spEntityId") or _metadata_url(base)

    return {
        "strict": True,
        "debug": False,
        "sp": {
            "entityId": sp_entity_id,
            "assertionConsumerService": {
                "url": acs_url(base),
                "binding": _POST_BINDING,
            },
            "NameIDFormat": _EMAIL_NAMEID_FORMAT,
        },
        "idp": {
            "entityId": idp_entity_id.strip(),
            "singleSignOnService": {
                "url": idp_sso_url.strip(),
                "binding": _REDIRECT_BINDING,
            },
            "x509cert": idp_certificate,
        },
        "security": {
            "authnRequestsSigned": False,
            "wantAssertionsSigned": True,
            "wantMessagesSigned": False,
            "wantNameId": True,
            "rejectUnsolicitedResponsesWithInResponseTo": False,
            "signatureAlgorithm": _RSA_SHA256,
            "allowRepeatAttributeName": True,
            "wantAssertionsEncrypted": False,
        },
    }


def _request_data(base: str, saml_response: Optional[str] = None) -> dict:
    """Create the request representation expected by python3-saml."""
    try:
        acs = urlsplit(acs_url(base))
        scheme = acs.scheme.lower()
        if scheme not in ("http", "https") or not acs.hostname:
            raise SsoError("not_configured")

        is_https = scheme == "https"
        port = acs.port or (443 if is_https else 80)
        host = acs.hostname
        if ":" in host:
            host = "[" + host + "]"
    except SsoError:
        raise
    except Exception as exc:
        raise SsoError("not_configured") from exc

    return {
        "https": "on" if is_https else "off",
        "http_host": host,
        "script_name": acs.path or "/",
        "server_port": port,
        "get_data": {},
        "post_data": (
            {} if saml_response is None else {"SAMLResponse": saml_response}
        ),
    }


def _saml_settings(cfg: dict, base: str) -> OneLogin_Saml2_Settings:
    return OneLogin_Saml2_Settings(
        _settings(cfg, base),
        sp_validation_only=False,
    )


def _auth(
    cfg: dict,
    base: str,
    saml_response: Optional[str] = None,
) -> OneLogin_Saml2_Auth:
    return OneLogin_Saml2_Auth(
        _request_data(base, saml_response),
        _saml_settings(cfg, base),
    )


def sp_metadata_xml(cfg: dict, base: str) -> str:
    """Generate unsigned service-provider metadata XML."""
    try:
        settings = _saml_settings(cfg, base)
        metadata = settings.get_sp_metadata()
        if settings.get_errors() or not metadata:
            raise SsoError("not_configured")
        if isinstance(metadata, bytes):
            metadata = metadata.decode("utf-8")
        return metadata
    except SsoError:
        raise
    except Exception as exc:
        raise SsoError("not_configured") from exc


def start_login(cfg: dict, base: str, relay_state: str) -> Tuple[str, str]:
    """Build an AuthnRequest and return the IdP redirect and request ID."""
    try:
        auth = _auth(cfg, base)
        redirect_url = auth.login(return_to=relay_state)
        request_id = auth.get_last_request_id()
        if not redirect_url or not request_id:
            raise SsoError("bad_response")
        return redirect_url, request_id
    except SsoError:
        raise
    except Exception as exc:
        raise SsoError("not_configured") from exc


def _assertion_expiry(value: Any) -> dt.datetime:
    """Convert python3-saml's assertion expiry to a naive UTC datetime."""
    if value is None:
        raise SsoError("bad_response")

    if isinstance(value, dt.datetime):
        if value.tzinfo is not None:
            return value.astimezone(dt.timezone.utc).replace(tzinfo=None)
        return value

    try:
        if isinstance(value, bool):
            raise ValueError("invalid assertion expiry")
        return dt.datetime.utcfromtimestamp(float(value))
    except (TypeError, ValueError, OverflowError, OSError) as exc:
        raise SsoError("bad_response") from exc


def _attribute_values(
    attributes: Mapping[str, Any],
    attribute_name: Optional[str],
) -> List[Any]:
    if not attribute_name:
        return []
    values = attributes.get(attribute_name)
    if values is None:
        return []
    if isinstance(values, (list, tuple)):
        return list(values)
    return [values]


def _first_attribute(
    attributes: Mapping[str, Any],
    attribute_name: Optional[str],
) -> Any:
    values = _attribute_values(attributes, attribute_name)
    return values[0] if values else None


def process_response(
    cfg: dict,
    base: str,
    saml_response_b64: str,
    request_id: str,
    settings: Any,
    remember: Callable[[str, dt.datetime], bool],
) -> ExternalIdentity:
    """Validate a SAML response, reject replays, and map it to an identity."""
    try:
        auth = _auth(cfg, base, saml_response_b64)
        auth.process_response(request_id=request_id)

        if auth.get_errors() or not auth.is_authenticated():
            raise SsoError("bad_response")

        assertion_id = auth.get_last_assertion_id()
        if not assertion_id:
            raise SsoError("bad_response")

        expires_at = _assertion_expiry(
            auth.get_last_assertion_not_on_or_after()
        )
        if not remember(assertion_id, expires_at):
            raise SsoError("replay")

        attributes = auth.get_attributes() or {}
        username_attribute = cfg.get("usernameAttribute") or ""
        if username_attribute:
            username = _first_attribute(attributes, username_attribute)
        else:
            username = auth.get_nameid()

        full_name = _first_attribute(attributes, cfg.get("nameAttribute"))
        email = _first_attribute(attributes, cfg.get("emailAttribute"))
        groups = _attribute_values(attributes, cfg.get("groupsAttribute"))

        return mapping.build_identity(
            "saml",
            cfg,
            username,
            full_name,
            email,
            groups,
            settings,
        )
    except SsoError:
        raise
    except Exception as exc:
        raise SsoError("bad_response") from exc
