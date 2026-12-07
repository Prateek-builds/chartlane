# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Allow the job worker to be started with ``python -m chartlane.jobs``."""

from chartlane.jobs.worker import main


if __name__ == "__main__":
    raise SystemExit(main())
