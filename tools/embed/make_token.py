#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create an HS256 JWT for a ChartLane connected app."""

import argparse
import time
import uuid

import jwt


MAX_TTL_SECONDS = 600
DEFAULT_TTL_SECONDS = 300
EMBED_SCOPE = "chartlane:views:embed"


def make_token(app_id, secret, user, site="default", ttl=DEFAULT_TTL_SECONDS):
    """Return a connected-app token, limiting its lifetime to ten minutes."""
    lifetime = int(ttl)
    if lifetime < 0:
        raise ValueError("ttl must be non-negative")
    lifetime = min(lifetime, MAX_TTL_SECONDS)

    issued_at = int(time.time())
    claims = {
        "iss": app_id,
        "aud": "chartlane",
        "sub": user,
        "iat": issued_at,
        "exp": issued_at + lifetime,
        "jti": uuid.uuid4().hex,
        "scp": [EMBED_SCOPE],
        "site": site,
    }
    encoded = jwt.encode(
        claims,
        secret,
        algorithm="HS256",
        headers={"kid": app_id},
    )
    # PyJWT 1.x returned bytes; PyJWT 2.x returns str.
    if isinstance(encoded, bytes):
        return encoded.decode("ascii")
    return encoded


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Sign a ChartLane connected-app embedding token."
    )
    parser.add_argument("--app-id", required=True, help="Connected app id (JWT kid/iss).")
    parser.add_argument("--secret", required=True, help="Connected app plaintext secret.")
    parser.add_argument("--user", required=True, help="ChartLane username for the sub claim.")
    parser.add_argument("--site", default="default", help="Site content_url (default: default).")
    parser.add_argument(
        "--ttl",
        type=int,
        default=DEFAULT_TTL_SECONDS,
        help="Lifetime in seconds; values above 600 are clamped to 600.",
    )
    args = parser.parse_args(argv)

    try:
        token = make_token(
            app_id=args.app_id,
            secret=args.secret,
            user=args.user,
            site=args.site,
            ttl=args.ttl,
        )
    except ValueError as exc:
        parser.error(str(exc))

    print(token)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
