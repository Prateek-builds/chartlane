# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Cross-process file locking and DuckDB lock-conflict retries."""

import errno
import os
import random
import threading
import time
from pathlib import Path
from typing import Callable, Dict, Optional, TypeVar


class FileLock:
    """A thread-safe, re-entrant lock backed by an exclusive flock."""

    def __init__(self, path):
        self.path = Path(path)
        self._lock = threading.RLock()
        self._depth = 0
        self._fd: Optional[int] = None
        self._owner: Optional[int] = None

    def acquire(self, timeout: float = 60.0) -> None:
        deadline = time.monotonic() + timeout
        message = f"could not lock {self.path} within {timeout}s"

        if not self._lock.acquire(timeout=timeout):
            raise TimeoutError(message)

        try:
            if self._depth:
                self._depth += 1
                return

            import fcntl

            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(str(self.path), os.O_RDWR | os.O_CREAT, 0o644)
            try:
                while True:
                    try:
                        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except OSError as exc:
                        if exc.errno not in (errno.EACCES, errno.EAGAIN):
                            raise
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            raise TimeoutError(message) from None
                        time.sleep(min(0.02, remaining))
            except BaseException:
                os.close(fd)
                raise

            self._fd = fd
            self._depth = 1
            self._owner = threading.get_ident()
        except BaseException:
            self._lock.release()
            raise

    def release(self) -> None:
        if self._owner != threading.get_ident() or self._depth == 0:
            raise RuntimeError("lock is not held by this thread")

        try:
            self._depth -= 1
            if self._depth == 0:
                import fcntl

                fd = self._fd
                assert fd is not None
                self._fd = None
                self._owner = None
                try:
                    fcntl.flock(fd, fcntl.LOCK_UN)
                finally:
                    os.close(fd)
        finally:
            self._lock.release()

    def __enter__(self) -> "FileLock":
        self.acquire()
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self.release()


_locks: Dict[str, FileLock] = {}
_locks_guard = threading.Lock()


def lock_for(path) -> FileLock:
    """Return the process-wide FileLock for a resolved path."""
    resolved = str(Path(path).expanduser().resolve())
    with _locks_guard:
        lock = _locks.get(resolved)
        if lock is None:
            lock = FileLock(resolved)
            _locks[resolved] = lock
        return lock


def is_lock_conflict(exc) -> bool:
    text = str(exc).lower()
    return any(
        marker in text
        for marker in (
            "could not set lock",
            "conflicting lock",
            "database is locked",
        )
    )


T = TypeVar("T")


def retry_on_conflict(
    fn: Callable[[], T],
    attempts: int = 40,
    delay: float = 0.05,
    max_delay: float = 0.5,
) -> T:
    if attempts < 1:
        raise ValueError("attempts must be at least 1")

    for attempt in range(attempts):
        try:
            return fn()
        except Exception as exc:
            if not is_lock_conflict(exc) or attempt == attempts - 1:
                raise
            time.sleep(delay + random.uniform(0, delay / 2))
            delay = min(delay * 2, max_delay)

    raise AssertionError("unreachable")
