# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Resolve connection credentials without exposing their values in errors."""

import json
import os
from typing import Dict, Mapping, Optional

from chartlane.connectors.base import SecretError


def resolve_secret(ref: str, env: Optional[Mapping[str, str]] = None) -> Dict[str, str]:
    """Resolve an ``env:PREFIX``, ``file:/path.json`` or ``store:<id>`` reference.

    Environment references read ``PREFIX_USER`` and ``PREFIX_PASSWORD``. File
    references read a JSON object containing string ``user`` and ``password``
    fields. Store references use the encrypted connection-secret table. Error
    messages deliberately omit both the reference and its values.
    """

    if not isinstance(ref, str) or not ref:
        raise SecretError("Secret reference must use env:, file: or store:")

    if ref.startswith("env:"):
        prefix = ref[4:]
        if not prefix:
            raise SecretError("Environment secret reference has no prefix")

        source = os.environ if env is None else env
        user = source.get(prefix + "_USER")
        password = source.get(prefix + "_PASSWORD")
        if not isinstance(user, str) or not isinstance(password, str):
            raise SecretError("Environment secret is incomplete")
        return {"user": user, "password": password}

    if ref.startswith("file:"):
        path = ref[5:]
        if not path:
            raise SecretError("Secret file reference has no path")

        try:
            with open(path, "r", encoding="utf-8") as handle:
                payload = json.load(handle)
        except (OSError, UnicodeError, ValueError):
            raise SecretError("Secret file could not be read") from None

        if not isinstance(payload, dict):
            raise SecretError("Secret file must contain a credential object")
        user = payload.get("user")
        password = payload.get("password")
        if not isinstance(user, str) or not isinstance(password, str):
            raise SecretError("Secret file credentials are incomplete")
        return {"user": user, "password": password}

    if ref.startswith("store:"):
        try:
            from chartlane.connectors import secretstore
            from chartlane.server import bootstrap

            session = bootstrap.get_session_factory()()
            try:
                return secretstore.get_secret(session, ref)
            finally:
                session.close()
        except Exception:
            raise SecretError("Secret could not be read") from None

    raise SecretError("Secret reference must use env:, file: or store:")
