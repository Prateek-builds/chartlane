# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from chartlane.data.filelock import (
    FileLock,
    is_lock_conflict,
    lock_for,
    retry_on_conflict,
)


def test_reentrant_in_one_thread(tmp_path):
    path = tmp_path / "nested" / "directory" / "test.lock"
    lock = FileLock(path)

    with lock:
        assert path.exists()
        with lock:
            pass
        lock.acquire(timeout=0.1)
        lock.release()

    # The descriptor was closed by the outermost release, so it can be reused.
    with lock:
        pass


def test_four_threads_exclude_each_other(tmp_path):
    path = tmp_path / "counter.lock"
    lock = lock_for(path)
    assert lock_for(path) is lock

    counter = [0]
    errors = []

    def worker():
        try:
            for _ in range(200):
                with lock:
                    old_value = counter[0]
                    time.sleep(0)
                    counter[0] = old_value + 1
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert not errors
    assert counter[0] == 800


def test_second_process_times_out_then_succeeds(tmp_path):
    path = tmp_path / "process.lock"
    backend_root = Path(__file__).resolve().parents[2]
    env = os.environ.copy()
    existing_pythonpath = env.get("PYTHONPATH")
    env["PYTHONPATH"] = (
        str(backend_root)
        if not existing_pythonpath
        else str(backend_root) + os.pathsep + existing_pythonpath
    )
    script = (
        "import sys\n"
        "from chartlane.data.filelock import FileLock\n"
        "lock = FileLock(sys.argv[1])\n"
        "try:\n"
        "    lock.acquire(timeout=0.3)\n"
        "except TimeoutError:\n"
        "    sys.exit(23)\n"
        "else:\n"
        "    lock.release()\n"
    )

    def run_child():
        return subprocess.run(
            [sys.executable, "-c", script, str(path)],
            capture_output=True,
            text=True,
            timeout=10,
            env=env,
        )

    with FileLock(path):
        blocked = run_child()
        assert blocked.returncode == 23, blocked.stderr

    acquired = run_child()
    assert acquired.returncode == 0, acquired.stderr


def test_retry_on_conflict_retries_only_conflicts():
    calls = 0

    def flaky():
        nonlocal calls
        calls += 1
        if calls <= 2:
            raise Exception("Could not set lock on file x")
        return 5

    assert retry_on_conflict(flaky, delay=0, max_delay=0) == 5
    assert calls == 3

    value_error_calls = 0

    def invalid():
        nonlocal value_error_calls
        value_error_calls += 1
        raise ValueError("invalid value")

    with pytest.raises(ValueError, match="invalid value"):
        retry_on_conflict(invalid, delay=0)
    assert value_error_calls == 1


def test_retry_on_conflict_reraises_after_last_attempt():
    calls = 0

    def always_locked():
        nonlocal calls
        calls += 1
        raise Exception("Conflicting lock on database")

    with pytest.raises(Exception, match="Conflicting lock"):
        retry_on_conflict(always_locked, attempts=2, delay=0)
    assert calls == 2


@pytest.mark.parametrize(
    "message",
    [
        "Could not set lock on file x",
        "DuckDB error: CONFLICTING LOCK on database",
        "DATABASE IS LOCKED",
    ],
)
def test_is_lock_conflict(message):
    assert is_lock_conflict(Exception(message))


def test_is_lock_conflict_rejects_other_errors():
    assert not is_lock_conflict(Exception("connection refused"))
