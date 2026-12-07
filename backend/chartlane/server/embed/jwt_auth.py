# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""JWT verification and replay protection for embedded ChartLane views."""

from datetime import datetime
from typing import Optional, Tuple

import jwt
from sqlalchemy.orm import Session

from chartlane.server.models import Site, SiteUser, User

from . import store


_ERROR_MESSAGE = "Invalid embedding token"
_EMBED_SCOPE = "chartlane:views:embed"
_MAX_TOKEN_LIFETIME = 600


class EmbedAuthError(Exception):
    """Raised when an embedding token cannot be authenticated."""


def verify_token(
    db: Session, token: str, origin: Optional[str]
) -> Tuple[User, Site, store.ConnectedApp]:
    """Verify a connected-app JWT and return its user, site, and app.

    All validation failures deliberately have the same public error. Replay
    entries and app usage timestamps are flushed, but never committed here.
    """
    try:
        header = jwt.get_unverified_header(token)
        if not isinstance(header, dict) or header.get("alg") != "HS256":
            raise ValueError("Unsupported JWT header")

        app_id = header.get("kid")
        if not isinstance(app_id, str) or not app_id:
            raise ValueError("Missing connected app identifier")

        app = (
            db.query(store.ConnectedApp)
            .filter(
                store.ConnectedApp.id == app_id,
                store.ConnectedApp.enabled.is_(True),
            )
            .first()
        )
        if app is None:
            raise ValueError("Connected app is unavailable")

        claims = jwt.decode(
            token,
            store.app_secret(app),
            algorithms=["HS256"],
            audience="chartlane",
            leeway=0,
            options={
                "require": ["exp", "iat", "sub", "iss", "aud"],
            },
        )
        if not isinstance(claims, dict):
            raise ValueError("Invalid JWT claims")

        if claims.get("iss") != app.id or claims.get("aud") != "chartlane":
            raise ValueError("Invalid JWT issuer or audience")

        username = claims.get("sub")
        if not isinstance(username, str) or not username:
            raise ValueError("Invalid JWT subject")

        exp = claims.get("exp")
        iat = claims.get("iat")
        if (
            isinstance(exp, bool)
            or isinstance(iat, bool)
            or not isinstance(exp, (int, float))
            or not isinstance(iat, (int, float))
        ):
            raise ValueError("Invalid JWT numeric dates")
        if exp - iat > _MAX_TOKEN_LIFETIME:
            raise ValueError("JWT lifetime exceeds ten minutes")

        jti = claims.get("jti")
        if not isinstance(jti, str) or not jti or len(jti) > 255:
            raise ValueError("Invalid JWT identifier")

        token_scopes = claims.get("scp")
        app_scopes = app.scopes
        if not isinstance(token_scopes, list) or not isinstance(
            app_scopes, list
        ):
            raise ValueError("Invalid JWT scopes")
        if _EMBED_SCOPE not in token_scopes:
            raise ValueError("Embedding scope is missing")
        if any(
            not isinstance(scope, str) or scope not in app_scopes
            for scope in token_scopes
        ):
            raise ValueError("JWT scopes exceed the connected app scopes")

        site_content_url = claims.get("site", "default")
        if not isinstance(site_content_url, str) or not site_content_url:
            raise ValueError("Invalid JWT site")

        site = db.query(Site).filter(Site.id == app.site_id).first()
        if site is None or site.content_url != site_content_url:
            raise ValueError("Connected app does not belong to the JWT site")

        if origin is not None and not store.origin_allowed(
            origin, app.allowed_domains or []
        ):
            raise ValueError("Embedding origin is not allowed")

        user_query = (
            db.query(User)
            .join(SiteUser, SiteUser.user_id == User.id)
            .filter(
                SiteUser.site_id == site.id,
                User.username == username,
                User.active.is_(True),
                SiteUser.site_role != "Unlicensed",
            )
        )

        domain = claims.get("domain")
        if domain is not None:
            if not isinstance(domain, str) or not domain:
                raise ValueError("Invalid JWT user domain")
            user_query = user_query.filter(User.domain == domain)

        user = user_query.order_by(User.id).first()
        if user is None:
            raise ValueError("No licensed active user matches the JWT")

        store.purge_expired(db)
        existing_replay = (
            db.query(store.EmbedReplay)
            .filter(store.EmbedReplay.jti == jti)
            .first()
        )
        if existing_replay is not None:
            raise ValueError("JWT has already been used")

        db.add(
            store.EmbedReplay(
                jti=jti,
                expires_at=datetime.utcfromtimestamp(exp),
            )
        )
        app.last_used_at = datetime.utcnow()
        db.flush()

        return user, site, app
    except Exception as exc:
        raise EmbedAuthError(_ERROR_MESSAGE) from exc
