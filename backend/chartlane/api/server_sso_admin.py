# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Server-administrator routes for configuring single sign-on."""

from typing import Any, Dict, List

from fastapi import Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server.capabilities import SITE_ROLES
from chartlane.server.errors import Forbidden
from chartlane.server.sso import oidc, saml, store


router = make_router()


_SAML_CONFIG_KEYS = (
    "idpMetadataXml",
    "idpEntityId",
    "idpSsoUrl",
    "idpCertificate",
    "spEntityId",
    "publicUrl",
    "usernameAttribute",
    "nameAttribute",
    "emailAttribute",
    "groupsAttribute",
    "domain",
    "defaultRole",
    "label",
)

_OIDC_CONFIG_KEYS = (
    "discoveryUrl",
    "clientId",
    "clientSecret",
    "scopes",
    "usernameClaim",
    "nameClaim",
    "emailClaim",
    "groupsClaim",
    "domain",
    "defaultRole",
    "label",
    "publicUrl",
)

_CONFIG_KEYS = {
    "saml": _SAML_CONFIG_KEYS,
    "oidc": _OIDC_CONFIG_KEYS,
}

_REQUIRED_FIELDS = {
    "saml": ("idpSsoUrl", "idpCertificate"),
    "oidc": ("discoveryUrl", "clientId", "clientSecret"),
}


class SsoSettingsBody(BaseModel):
    enabled: bool
    config: Dict[str, Any]


class IdpMetadataBody(BaseModel):
    xml: str


class DiscoveryBody(BaseModel):
    url: str


def _require_server_admin(cur: Current) -> None:
    if not cur.user.server_admin:
        raise Forbidden("Server administrator required")


def _allowed_config(protocol: str, config: Dict[str, Any]) -> Dict[str, Any]:
    allowed = _CONFIG_KEYS[protocol]
    return {key: config[key] for key in allowed if key in config}


def _validate_default_role(config: Dict[str, Any]) -> None:
    role = config.get("defaultRole")
    if role is None or role == "":
        return
    if not isinstance(role, str) or role not in SITE_ROLES:
        raise HTTPException(status_code=400, detail="Invalid defaultRole")


def _present(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    return bool(value)


def _missing_fields(protocol: str, config: Dict[str, Any]) -> List[str]:
    return [
        field
        for field in _REQUIRED_FIELDS[protocol]
        if not _present(config.get(field))
    ]


def _require_configured(protocol: str, config: Dict[str, Any]) -> None:
    missing = _missing_fields(protocol, config)
    if missing:
        raise HTTPException(
            status_code=400,
            detail="Not configured: " + ", ".join(missing),
        )


def _public_setting(db: Session, protocol: str) -> Dict[str, Any]:
    setting = store.get_setting(db, protocol)
    if setting is not None:
        # get_setting deliberately returns only enabled and config. Supplying
        # the protocol avoids relying on public_view's shape-based inference.
        setting["protocol"] = protocol
    return store.public_view(setting)


def _save_and_public_view(
    db: Session,
    protocol: str,
    enabled: bool,
    config: Dict[str, Any],
    cur: Current,
) -> Dict[str, Any]:
    store.save_setting(
        db,
        protocol,
        enabled,
        config,
        user_id=getattr(cur.user, "id", None),
    )
    db.commit()
    return _public_setting(db, protocol)


@router.get("/auth/sso/providers")
def list_enabled_sso_providers(db: Session = Depends(get_db)):
    """Return the enabled providers offered by the sign-in page."""
    return {"providers": store.enabled_providers(db)}


@router.get("/admin/sso")
def get_sso_settings(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_server_admin(cur)
    return {
        "saml": _public_setting(db, "saml"),
        "oidc": _public_setting(db, "oidc"),
    }


@router.put("/admin/sso/saml")
def put_saml_settings(
    body: SsoSettingsBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_server_admin(cur)
    config = _allowed_config("saml", body.config)

    metadata_xml = config.get("idpMetadataXml")
    if metadata_xml:
        try:
            parsed = saml.parse_idp_metadata(metadata_xml)
            config.update(
                {
                    key: parsed[key]
                    for key in (
                        "idpEntityId",
                        "idpSsoUrl",
                        "idpCertificate",
                    )
                }
            )
        except Exception as exc:
            raise HTTPException(
                status_code=400, detail="Invalid IdP metadata"
            ) from exc

    _validate_default_role(config)
    if body.enabled:
        _require_configured("saml", config)

    # Keep idpMetadataXml in the saved configuration as well as the fields
    # parsed from it. save_setting replaces the configuration and handles any
    # secret retention itself.
    return _save_and_public_view(db, "saml", body.enabled, config, cur)


@router.put("/admin/sso/oidc")
def put_oidc_settings(
    body: SsoSettingsBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_server_admin(cur)
    config = _allowed_config("oidc", body.config)
    _validate_default_role(config)

    if body.enabled:
        # An omitted or empty secret means that save_setting will retain the
        # currently stored secret. Include that secret only in the validation
        # copy; the incoming configuration itself still replaces the old one.
        validation_config = dict(config)
        if not validation_config.get("clientSecret"):
            existing = store.get_setting(db, "oidc")
            if existing:
                existing_config = existing.get("config")
                if isinstance(existing_config, dict):
                    existing_secret = existing_config.get("clientSecret")
                    if existing_secret:
                        validation_config["clientSecret"] = existing_secret

        _require_configured("oidc", validation_config)
        try:
            oidc.discover(config["discoveryUrl"])
        except Exception as exc:
            raise HTTPException(
                status_code=400, detail="Discovery failed"
            ) from exc

    return _save_and_public_view(db, "oidc", body.enabled, config, cur)


@router.post("/admin/sso/saml/idp-metadata")
def parse_saml_idp_metadata(
    body: IdpMetadataBody,
    cur: Current = Depends(current),
):
    _require_server_admin(cur)
    try:
        return saml.parse_idp_metadata(body.xml)
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail="Invalid IdP metadata"
        ) from exc


@router.post("/admin/sso/oidc/discover")
def discover_oidc_provider(
    body: DiscoveryBody,
    cur: Current = Depends(current),
):
    _require_server_admin(cur)
    try:
        document = oidc.discover(body.url)
        return {
            "issuer": document["issuer"],
            "authorizationEndpoint": document["authorization_endpoint"],
            "tokenEndpoint": document["token_endpoint"],
            "jwksUri": document["jwks_uri"],
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Discovery failed") from exc
