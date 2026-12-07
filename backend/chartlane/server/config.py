# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Environment-backed configuration for the ChartLane server."""
import logging
import os
import secrets
from dataclasses import dataclass, field
from typing import List, Optional

logger = logging.getLogger(__name__)

_generated_secret: Optional[str] = None
_TRUE_VALUES = {"1", "true", "yes", "on"}


@dataclass
class ServerSettings:
    db_url: str
    secret: str
    session_hours: int = 12
    cookie_secure: bool = False
    dev: bool = False
    admin_user: Optional[str] = None
    admin_password: Optional[str] = None
    auth_providers: List[str] = field(default_factory=lambda: ["local"])
    ldap_uri: Optional[str] = None
    ldap_user_dn_template: Optional[str] = None
    ldap_user_base: Optional[str] = None
    ldap_group_base: Optional[str] = None
    ldap_bind_dn: Optional[str] = None
    ldap_bind_password: Optional[str] = None
    ldap_default_role: str = "Viewer"
    ldap_domain: str = "ldap"
    ldap_nested: str = "recursive"
    ldap_auto_create_groups: bool = True


def _env_bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in _TRUE_VALUES


def _default_db_url() -> str:
    home = os.path.expanduser(os.environ.get("CHARTLANE_HOME") or "~/.chartlane")
    return "sqlite:///" + os.path.join(home, "server.db")


def _process_secret() -> str:
    global _generated_secret
    if _generated_secret is None:
        _generated_secret = secrets.token_urlsafe(48)
        logger.warning(
            "CHARTLANE_SECRET is not set; generated a random signing secret for this "
            "process. Existing sessions will not survive a restart."
        )
    return _generated_secret


def get_settings() -> ServerSettings:
    """Build settings from the current environment without caching env values."""
    dev = _env_bool("CHARTLANE_DEV", False)

    admin_user = os.environ.get("CHARTLANE_ADMIN_USER")
    admin_password = os.environ.get("CHARTLANE_ADMIN_PASSWORD")
    if dev:
        if admin_user is None:
            admin_user = "admin"
        if admin_password is None:
            admin_password = "admin"

    raw_providers = os.environ.get("CHARTLANE_AUTH", "local")
    auth_providers = [part.strip() for part in raw_providers.split(",") if part.strip()]
    if not auth_providers:
        auth_providers = ["local"]

    secret = os.environ.get("CHARTLANE_SECRET")
    if not secret:
        secret = _process_secret()

    return ServerSettings(
        db_url=os.environ.get("CHARTLANE_DB_URL") or _default_db_url(),
        secret=secret,
        session_hours=int(os.environ.get("CHARTLANE_SESSION_HOURS", "12")),
        cookie_secure=_env_bool("CHARTLANE_COOKIE_SECURE", False),
        dev=dev,
        admin_user=admin_user,
        admin_password=admin_password,
        auth_providers=auth_providers,
        ldap_uri=os.environ.get("CHARTLANE_LDAP_URI"),
        ldap_user_dn_template=os.environ.get("CHARTLANE_LDAP_USER_DN_TEMPLATE"),
        ldap_user_base=os.environ.get("CHARTLANE_LDAP_USER_BASE"),
        ldap_group_base=os.environ.get("CHARTLANE_LDAP_GROUP_BASE"),
        ldap_bind_dn=os.environ.get("CHARTLANE_LDAP_BIND_DN"),
        ldap_bind_password=os.environ.get("CHARTLANE_LDAP_BIND_PASSWORD"),
        ldap_default_role=os.environ.get("CHARTLANE_LDAP_DEFAULT_ROLE", "Viewer"),
        ldap_domain=os.environ.get("CHARTLANE_LDAP_DOMAIN", "ldap"),
        ldap_nested=os.environ.get("CHARTLANE_LDAP_NESTED", "recursive"),
        ldap_auto_create_groups=_env_bool("CHARTLANE_LDAP_AUTO_CREATE_GROUPS", True),
    )
