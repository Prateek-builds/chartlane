# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create repository database backups and apply local retention."""

import argparse
import json
import os
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional

from sqlalchemy.engine import URL, make_url


_DEFAULT_KEEP = 14
_TIMESTAMP_FORMAT = "%Y%m%dT%H%M%SZ"


class BackupError(RuntimeError):
    """A backup failure that can be reported without a traceback."""


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Back up the ChartLane repository database and prune old backups."
    )
    parser.add_argument(
        "--out",
        required=True,
        help="directory in which the backup file will be written",
    )
    parser.add_argument(
        "--keep",
        type=int,
        default=_DEFAULT_KEEP,
        help="number of newest backups to retain (default: 14)",
    )
    return parser


def _new_target(directory: Path, suffix: str) -> Path:
    """Choose a timestamped name, avoiding collisions within the same second."""
    started = datetime.now(timezone.utc)
    for offset in range(86400):
        timestamp = started + timedelta(seconds=offset)
        candidate = directory / (
            "chartlane-" + timestamp.strftime(_TIMESTAMP_FORMAT) + suffix
        )
        if not candidate.exists():
            return candidate
    raise BackupError("could not allocate a unique backup file name")


def _backup_sqlite(url: URL, target: Path) -> None:
    # SQLAlchemy uses an empty database component for an in-memory SQLite URL.
    database = url.database or ":memory:"
    if database != ":memory:" and not os.path.exists(database):
        raise BackupError(
            "SQLite source database does not exist: {}".format(database)
        )

    source = sqlite3.connect(database)
    try:
        destination = sqlite3.connect(str(target))
        try:
            source.backup(destination)
            destination.commit()
        finally:
            destination.close()
    finally:
        source.close()


def _backup_postgres(url: URL, target: Path) -> None:
    cmd = ["pg_dump", "--format=custom", "--file", str(target)]
    if url.host:
        cmd.extend(["--host", url.host])
    if url.port is not None:
        cmd.extend(["--port", str(url.port)])
    if url.username:
        cmd.extend(["--username", url.username])
    if url.database:
        cmd.extend(["--dbname", url.database])

    env = os.environ.copy()
    if url.password is None:
        env.pop("PGPASSWORD", None)
    else:
        env["PGPASSWORD"] = url.password

    result = subprocess.run(
        cmd,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if result.returncode != 0:
        stderr = getattr(result, "stderr", b"")
        if isinstance(stderr, bytes):
            detail = stderr.decode("utf-8", errors="replace").strip()
        elif stderr:
            detail = str(stderr).strip()
        else:
            detail = ""
        message = "pg_dump exited with status {}".format(result.returncode)
        if detail:
            message += ": " + detail
        raise BackupError(message)


def _apply_retention(directory: Path, keep: int) -> None:
    backups = sorted(
        (path for path in directory.glob("chartlane-*") if path.is_file()),
        key=lambda path: path.name,
        reverse=True,
    )
    for old_backup in backups[keep:]:
        old_backup.unlink()


def _remove_partial_backup(target: Path) -> None:
    try:
        target.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        # Preserve the original failure; a partial file may require manual cleanup.
        pass


def _log_failure(exc: Exception, secret: Optional[str]) -> None:
    error = str(exc) or exc.__class__.__name__
    if secret:
        error = error.replace(secret, "<redacted>")
    record = {
        "ts": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "level": "ERROR",
        "logger": "chartlane.ops.backup",
        "message": "backup failed",
        "error": error,
    }
    print(
        json.dumps(record, ensure_ascii=False, sort_keys=True),
        file=sys.stderr,
        flush=True,
    )


def main(argv: Optional[List[str]] = None) -> int:
    args = _build_parser().parse_args(argv)
    target = None
    backup_complete = False
    secret = None

    try:
        if args.keep < 1:
            raise BackupError("--keep must be at least 1")

        output_directory = Path(args.out)
        output_directory.mkdir(parents=True, exist_ok=True)

        raw_url = os.environ.get("CHARTLANE_DB_URL")
        if not raw_url:
            raise BackupError("CHARTLANE_DB_URL is not set")

        try:
            url = make_url(raw_url)
        except Exception as exc:
            # Do not include the raw URL: it may contain a password.
            raise BackupError(
                "invalid CHARTLANE_DB_URL ({})".format(exc.__class__.__name__)
            )

        secret = url.password
        backend = url.get_backend_name()
        if backend == "sqlite":
            target = _new_target(output_directory, ".sqlite")
            _backup_sqlite(url, target)
        elif backend in ("postgresql", "postgres"):
            target = _new_target(output_directory, ".dump")
            _backup_postgres(url, target)
        else:
            raise BackupError(
                "unsupported repository database backend: {}".format(backend)
            )

        backup_complete = True
        _apply_retention(output_directory, args.keep)
        return 0
    except Exception as exc:
        if target is not None and not backup_complete:
            _remove_partial_backup(target)
        _log_failure(exc, secret)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
