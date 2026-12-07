# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""My Account: the signed-in user's name, email, time zone, language and start page."""
import re
from typing import Any, Dict
from zoneinfo import ZoneInfo, available_timezones

from sqlalchemy.orm import Session

from .errors import BadInput

START_PAGES = ("explore", "favorites", "recents", "subscriptions", "catalog")
LANGUAGES = ("en",)
DEFAULTS = {"timeZone": "UTC", "language": "en", "startPage": "explore"}
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def preferences_of(user) -> Dict[str, str]:
    stored = dict(user.preferences or {})
    return {key: stored.get(key) or default for key, default in DEFAULTS.items()}


def profile(user) -> Dict[str, Any]:
    return {
        "username": user.username,
        "displayName": user.display_name,
        "email": user.email,
        "authSource": user.auth_source,
        # name and email of users that sign in through LDAP or SSO come from the directory and are re-synced at every sign-in
        "identityManaged": user.auth_source != "local",
        "preferences": preferences_of(user),
        "options": {"startPages": list(START_PAGES), "languages": list(LANGUAGES)},
    }


def update_profile(db: Session, cur: Any, body: Any) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise BadInput("invalid body")
    user = cur.user
    managed = user.auth_source != "local"

    if "displayName" in body or "email" in body:
        if managed:
            raise BadInput("name and email are managed by your directory")
    if "displayName" in body:
        name = body["displayName"]
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 255:
            raise BadInput("name must be 1 to 255 characters")
        user.display_name = name.strip()
    if "email" in body:
        email = body["email"]
        if email in (None, ""):
            user.email = None
        elif isinstance(email, str) and len(email) <= 320 and _EMAIL.match(email.strip()):
            user.email = email.strip()
        else:
            raise BadInput("invalid email address")

    prefs = preferences_of(user)
    if "timeZone" in body:
        zone = body["timeZone"]
        if not isinstance(zone, str) or zone not in available_timezones():
            raise BadInput("unknown time zone")
        prefs["timeZone"] = zone
    if "language" in body:
        if body["language"] not in LANGUAGES:
            raise BadInput("unsupported language")
        prefs["language"] = body["language"]
    if "startPage" in body:
        if body["startPage"] not in START_PAGES:
            raise BadInput("unknown start page")
        prefs["startPage"] = body["startPage"]
    user.preferences = prefs
    db.flush()
    return profile(user)


def change_password(db: Session, cur: Any, body: Any) -> Dict[str, bool]:
    """My Account > Change password (local accounts): needs the current password; other sessions are signed out."""
    from . import security
    from .models import AuthSession

    if not isinstance(body, dict):
        raise BadInput("invalid body")
    user = cur.user
    if user.auth_source != "local":
        raise BadInput("Your password is managed by your organisation's directory")
    current, new = body.get("currentPassword"), body.get("newPassword")
    if not isinstance(current, str) or not security.verify_password(current, user.password_hash):
        raise BadInput("The current password is not correct")
    if not isinstance(new, str) or len(new) < 8:
        raise BadInput("Password must contain at least 8 characters")
    if new == current:
        raise BadInput("Choose a password that differs from the current one")
    user.password_hash = security.hash_password(new)
    user.failed_logins = 0
    user.locked_until = None
    for other in db.query(AuthSession).filter(AuthSession.user_id == user.id, AuthSession.id != cur.session.id).all():
        security.revoke_session(db, other.id)
    db.flush()
    return {"ok": True}
