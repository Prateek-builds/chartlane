# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create a sanitized workbook payload for publishing to a ChartLane Server."""

import copy
import os
import re
from dataclasses import dataclass
from typing import Any, Dict, List
from urllib.parse import urlsplit


@dataclass
class PublishPlan:
    content: Dict[str, Any]
    warnings: List[str]
    datasource_names: List[str]


def _is_sensitive_key(key: Any) -> bool:
    if not isinstance(key, str):
        return False
    compact = re.sub(r"[^a-z0-9]", "", key.casefold())
    if compact in {"passwd", "pwd", "secretkey", "passwordhash"}:
        return True
    # Suffixes cover common forms such as client_secret and accessToken,
    # while deliberately preserving secretRef, tokenType, and passwordPrompt.
    return compact.endswith(("password", "secret", "token"))


def _contains_sensitive_key(node: Any) -> bool:
    if isinstance(node, dict):
        for key, value in node.items():
            if _is_sensitive_key(key) or _contains_sensitive_key(value):
                return True
    elif isinstance(node, (list, tuple)):
        return any(_contains_sensitive_key(item) for item in node)
    return False


def _scrub_secrets(node: Any) -> None:
    """Remove credential values in place without including them in messages."""
    if isinstance(node, dict):
        for key in list(node):
            if _is_sensitive_key(key):
                del node[key]
            else:
                _scrub_secrets(node[key])
    elif isinstance(node, (list, tuple)):
        for item in node:
            _scrub_secrets(item)


def _is_local_path(value: Any) -> bool:
    if isinstance(value, os.PathLike):
        return True
    if isinstance(value, dict):
        # Already-detached paths are remote descriptors. A local descriptor
        # still needs detaching even if its actual path is held elsewhere.
        return value.get("local") is True
    if not isinstance(value, str):
        return False
    text = value.strip()
    if not text:
        return False
    lowered = text.casefold()
    if lowered.startswith(("file:", "duckdb:", "sqlite:")):
        return True
    # Check Windows paths before URI parsing: urlsplit sees "C:" as a scheme.
    if re.match(r"^[a-zA-Z]:", text) or text.startswith(("/", "\\")):
        return True
    try:
        scheme = urlsplit(text).scheme
    except ValueError:
        # An invalid URI is safer to detach than to publish as a local path.
        return True
    # HTTP(S), S3, database URLs, and other explicit schemes are remote.
    # Scheme-less values include relative paths and plain filenames.
    return not scheme


def _detach_local_paths(node: Any) -> bool:
    found = False
    if isinstance(node, dict):
        for key, value in list(node.items()):
            is_path = isinstance(key, str) and key.casefold() in {"path", "file"}
            if is_path and _is_local_path(value):
                node[key] = {"local": False}
                found = True
            else:
                child_found = _detach_local_paths(value)
                found = found or child_found
    elif isinstance(node, (list, tuple)):
        for item in node:
            child_found = _detach_local_paths(item)
            found = found or child_found
    return found


def _datasources(content: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = content.get("datasources")
    if isinstance(raw, (list, tuple)):
        values = raw
    elif isinstance(raw, dict):
        values = list(raw.values())
    else:
        return []
    return [item for item in values if isinstance(item, dict)]


def _datasource_name(datasource: Dict[str, Any], index: int) -> str:
    for key in ("name", "id"):
        value = datasource.get(key)
        if value is not None and not isinstance(value, (dict, list, tuple)):
            text = str(value)
            if text.strip():
                return text
    return "datasource %d" % (index + 1)


def prepare_workbook(
    workbook: Dict[str, Any],
    *,
    embed_credentials: bool,
    extract_mode: str,
) -> PublishPlan:
    """Return a deep-copied workbook with local paths and secrets removed.

    Datasources requiring an extract upload are marked with ``needsUpload``
    and listed in the returned plan. When ``embed_credentials`` is true, a
    datasource that contained credentials receives a prompt-only secretRef;
    raw credentials are removed in both modes.
    """
    if not isinstance(workbook, dict):
        raise TypeError("workbook must be a dictionary")
    if extract_mode not in ("live", "extract"):
        raise ValueError("extract_mode must be 'live' or 'extract'")

    content = copy.deepcopy(workbook)
    warnings: List[str] = []
    datasource_names: List[str] = []
    credential_datasources: List[Dict[str, Any]] = []

    for index, datasource in enumerate(_datasources(content)):
        if _contains_sensitive_key(datasource):
            credential_datasources.append(datasource)

        needs_upload = _detach_local_paths(datasource)
        # Preserve upload information when preparing an already-sanitized plan.
        needs_upload = needs_upload or datasource.get("needsUpload") is True
        if needs_upload:
            datasource["needsUpload"] = True
            name = _datasource_name(datasource, index)
            datasource_names.append(name)
            if extract_mode == "live":
                warnings.append(
                    "Datasource '%s' uses local files and cannot be published "
                    "as a live connection; upload an extract instead." % name
                )
            else:
                warnings.append(
                    "Datasource '%s' uses local files; upload its extract "
                    "with the workbook." % name
                )

    _scrub_secrets(content)
    if embed_credentials:
        for datasource in credential_datasources:
            datasource["secretRef"] = {"prompt": True}

    return PublishPlan(content, warnings, datasource_names)


__all__ = ["PublishPlan", "prepare_workbook"]
