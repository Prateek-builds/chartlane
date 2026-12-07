# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Run scheduled jobs with leases, retries, and graceful shutdown."""

import argparse
import importlib
import json
import os
import signal
import socket
import threading
import time
from datetime import datetime
from typing import Any, Callable, Dict, Optional, Sequence

from sqlalchemy.orm import Session

from chartlane.jobs import queue, scheduler
from chartlane.jobs.handlers import PermanentFailure, get_handlers
from chartlane.jobs.models import JobRow
from chartlane.server.models import utcnow


def _log(
    event: str,
    job: Optional[JobRow] = None,
    status: Optional[str] = None,
) -> None:
    """Write one structured event to stdout."""
    job_id = None
    kind = None
    if job is not None:
        job_id = job.id
        kind = job.kind
        if status is None:
            status = job.status
    print(
        json.dumps(
            {
                "ts": utcnow().isoformat(),
                "event": event,
                "jobId": job_id,
                "kind": kind,
                "status": status,
            }
        ),
        flush=True,
    )


def _default_on_final_failure(session: Session, job: JobRow) -> None:
    """Send the final-failure alert when the optional alerts module exists."""
    try:
        alerts = importlib.import_module("chartlane.jobs.alerts")
    except ModuleNotFoundError as exc:
        if exc.name == "chartlane.jobs.alerts":
            return
        raise
    alerts.job_failed(session, job)


class Worker:
    """Claim and execute jobs from the queue."""

    def __init__(
        self,
        factory: Callable[[], Session],
        worker_id: Optional[str] = None,
        kinds: Optional[Sequence[str]] = None,
        handlers: Optional[Dict[str, Callable[[Session, JobRow], dict]]] = None,
        lease_seconds: int = 300,
        on_final_failure: Optional[Callable[[Session, JobRow], Any]] = None,
    ) -> None:
        self.factory = factory
        self.worker_id = worker_id or "%s-%d" % (
            socket.gethostname(),
            os.getpid(),
        )
        if isinstance(kinds, str):
            self.kinds = [kinds]
        else:
            self.kinds = list(kinds) if kinds is not None else None
        self.handlers = get_handlers() if handlers is None else handlers
        self.lease_seconds = lease_seconds
        self.on_final_failure = (
            _default_on_final_failure
            if on_final_failure is None
            else on_final_failure
        )
        self._stop = threading.Event()

    def _notify_final_failure(self, session: Session, job: JobRow) -> None:
        """Run the callback without allowing it to break job processing."""
        try:
            self.on_final_failure(session, job)
            session.commit()
        except Exception:
            session.rollback()
            _log("final_failure_callback_error", job, status="failed")

    def run_once(self, now: Optional[datetime] = None) -> bool:
        """Perform queue maintenance and run at most one job."""
        session = self.factory()
        try:
            scheduler.tick(session, now=now)
            session.commit()

            queue.reclaim_stale(session, now=now)
            session.commit()

            try:
                maintenance = importlib.import_module(
                    "chartlane.jobs.maintenance"
                )
            except ModuleNotFoundError as exc:
                if exc.name != "chartlane.jobs.maintenance":
                    _log("purge_error", status="failed")
                maintenance = None
            except Exception:
                _log("purge_error", status="failed")
                maintenance = None

            if maintenance is not None:
                try:
                    maintenance.ensure_daily_purge(session, now)
                    # Custom registries must not be left with maintenance jobs
                    # they cannot execute.
                    if "purge" in self.handlers:
                        session.commit()
                    else:
                        session.rollback()
                except Exception:
                    session.rollback()
                    _log("purge_error", status="failed")

            job = queue.claim(
                session,
                self.worker_id,
                kinds=self.kinds,
                now=now,
                lease_seconds=self.lease_seconds,
            )
            # The claim must survive a rollback caused by a broken handler.
            session.commit()

            if job is None:
                _log("idle")
                return False

            _log("claimed", job)
            try:
                handler = self.handlers.get(job.kind)
                if handler is None:
                    raise PermanentFailure(
                        "unknown job kind: %s" % job.kind
                    )
                result = handler(session, job)
                queue.complete(session, job, result=result, now=now)
                session.commit()
            except Exception as exc:
                error = str(exc)
                retry = not isinstance(exc, PermanentFailure)
                session.rollback()

                # Start a clean transaction even if the handler failed midway
                # through a flush. The claimed row itself was committed above.
                session.refresh(job)
                queue.fail(
                    session,
                    job,
                    error,
                    now=now,
                    retry=retry,
                )
                session.commit()

                if job.status == "failed":
                    self._notify_final_failure(session, job)
                    _log("failed", job)
                else:
                    _log("retry", job)
            else:
                _log("succeeded", job)
            return True
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def _stop_requested(self, stop: Any) -> bool:
        if self._stop.is_set():
            return True
        if stop is None:
            return False
        is_set = getattr(stop, "is_set", None)
        if callable(is_set):
            return bool(is_set())
        if callable(stop):
            return bool(stop())
        return bool(stop)

    def run_forever(self, poll_seconds: float = 5, stop: Any = None) -> None:
        """Run until stopped, sleeping between idle queue polls."""
        if poll_seconds < 0:
            raise ValueError("poll_seconds must not be negative")

        previous_handlers = {}

        def request_stop(signum: int, frame: Any) -> None:
            self._stop.set()
            setter = getattr(stop, "set", None)
            if callable(setter):
                setter()

        for sig in (signal.SIGTERM, signal.SIGINT):
            try:
                previous = signal.getsignal(sig)
                signal.signal(sig, request_stop)
            except (ValueError, OSError):
                # Signal handlers can only be installed in the main thread.
                continue
            previous_handlers[sig] = previous

        try:
            while not self._stop_requested(stop):
                ran_job = self.run_once()
                if self._stop_requested(stop):
                    break
                if not ran_job:
                    time.sleep(poll_seconds)
        finally:
            for sig, previous in previous_handlers.items():
                try:
                    signal.signal(sig, previous)
                except (ValueError, OSError):
                    pass


def main(argv: Optional[Sequence[str]] = None) -> int:
    """Command-line entry point for a ChartLane job worker."""
    parser = argparse.ArgumentParser(description="Run ChartLane background jobs.")
    parser.add_argument(
        "--once",
        action="store_true",
        help="run at most one job and exit",
    )
    parser.add_argument(
        "--kinds",
        default=None,
        help="comma-separated job kinds to claim",
    )
    parser.add_argument(
        "--poll",
        type=float,
        default=5.0,
        help="seconds to sleep after an idle poll",
    )
    parser.add_argument(
        "--worker-id",
        default=None,
        help="identifier recorded in job leases",
    )
    args = parser.parse_args(argv)

    kinds = None
    if args.kinds is not None:
        kinds = [
            kind.strip()
            for kind in args.kinds.split(",")
            if kind.strip()
        ]

    from chartlane.server.bootstrap import get_session_factory

    worker = Worker(
        get_session_factory(),
        worker_id=args.worker_id,
        kinds=kinds,
    )
    if args.once:
        worker.run_once()
        return 0

    worker.run_forever(poll_seconds=args.poll)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
