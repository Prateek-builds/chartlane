# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import site users from Tableau-compatible CSV multipart requests."""
import csv
import io
import secrets
import string
from typing import Any, Dict, List, Tuple

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import admin

from .common import RestError, rest_current, site_guard
from .errors import missing_attribute, translate
from .publish import _multipart_parts, _part_bytes, _read_body


router = APIRouter()

_MAX_IMPORT_ROWS = 10000
_PASSWORD_ALPHABET = string.ascii_letters + string.digits


def _random_password() -> str:
    return "".join(secrets.choice(_PASSWORD_ALPHABET) for _ in range(24))


def _bad_csv(detail: str) -> RestError:
    return RestError(400, "400000", "Bad Request", detail)


def _parse_csv(data: bytes) -> List[Tuple[int, List[str]]]:
    """Return data records and their physical CSV line numbers."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise _bad_csv("The user import CSV must be UTF-8 encoded.") from None

    reader = csv.reader(io.StringIO(text), strict=True)
    records: List[Tuple[int, List[str]]] = []
    first_record = True

    try:
        for row in reader:
            line = reader.line_num
            if not row or not any(value.strip() for value in row):
                continue

            if first_record:
                first_record = False
                if row[0].strip().casefold() == "username":
                    continue

            records.append((line, row))
            if len(records) > _MAX_IMPORT_ROWS:
                raise RestError(
                    413,
                    "413000",
                    "Request too large",
                    "A user import cannot contain more than 10000 rows.",
                )
    except csv.Error as exc:
        raise _bad_csv("Malformed user import CSV: %s" % exc) from None

    return records


def _site_role(license_level: str, admin_level: str, publishing: str) -> str:
    license_name = license_level.strip().casefold()
    site_admin = admin_level.strip().casefold() == "site"
    can_publish = publishing.strip().casefold() in ("true", "yes", "1")

    if license_name == "creator":
        return "SiteAdministratorCreator" if site_admin else "Creator"
    if license_name == "explorer":
        if site_admin:
            return "SiteAdministratorExplorer"
        return "ExplorerCanPublish" if can_publish else "Explorer"
    if license_name == "viewer":
        return "Viewer"
    if license_name == "unlicensed":
        return "Unlicensed"
    raise ValueError("Unknown license level '%s'" % license_level.strip())


def _failure(line: int, username: str, exc: Exception) -> Dict[str, str]:
    if isinstance(exc, RestError):
        message = exc.detail
    else:
        message = str(exc).strip() or exc.__class__.__name__
    return {
        "line": str(line),
        "username": username,
        "error": message,
    }


@router.post("/sites/{site_id}/users/import", status_code=200)
async def import_site_users(
    site_id: str,
    request: Request,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Create or update users independently for each CSV data row."""
    site_guard(cur, site_id)

    # Besides supplying the existing-user roster, this service call performs
    # the administrator authorization check before the upload is processed.
    with translate("user"):
        roster = admin.list_users(db, cur.principal)

    body = await _read_body(request)
    parts = _multipart_parts(request.headers.get("content-type", ""), body)
    csv_part = parts.get("tableau_user_import")
    if csv_part is None:
        raise missing_attribute("tableau_user_import")

    records = _parse_csv(_part_bytes(csv_part))
    existing = {row["username"]: row for row in roster}

    added = 0
    updated = 0
    failures: List[Dict[str, str]] = []

    for line, raw_values in records:
        values = [value.strip() for value in raw_values]
        username = values[0] if values else ""

        try:
            if len(values) != 7:
                raise ValueError(
                    "Expected 7 CSV columns but found %d" % len(values)
                )

            (
                username,
                password,
                display_name,
                license_level,
                admin_level,
                publishing,
                email,
            ) = values
            if not username:
                raise ValueError("Username is required")

            role = _site_role(license_level, admin_level, publishing)
            email_value = email or None

            if username in existing:
                target = existing[username]
                # A savepoint makes a failed password reset or update atomic
                # without rolling back users imported by earlier rows.
                with db.begin_nested():
                    with translate("user"):
                        row = admin.update_user(
                            db,
                            cur.principal,
                            int(target["id"]),
                            {
                                "displayName": display_name,
                                "email": email_value,
                                "siteRole": role,
                            },
                        )
                        if password:
                            admin.reset_password(
                                db,
                                cur.principal,
                                int(target["id"]),
                                password,
                            )
                existing[username] = row
                updated += 1
            else:
                with db.begin_nested():
                    with translate("user"):
                        row = admin.create_user(
                            db,
                            cur.principal,
                            username,
                            display_name,
                            email_value,
                            password or _random_password(),
                            role,
                        )
                # A repeated name later in the file now refers to a site user.
                existing[username] = row
                added += 1
        except Exception as exc:
            # Row validation and service failures are reported in the result;
            # they must not prevent subsequent independent rows from running.
            failures.append(_failure(line, username, exc))

    return {
        "importResult": {
            "added": str(added),
            "updated": str(updated),
            "failed": str(len(failures)),
            "failures": {"failure": failures},
        }
    }
