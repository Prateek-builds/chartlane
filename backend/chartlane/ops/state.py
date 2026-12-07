# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Small pieces of process-wide operational state."""

# Liveness remains available while draining; readiness checks use this flag to
# remove the process from service before it exits.
draining = False


def begin_drain() -> None:
    """Mark the process as draining and therefore not ready for new work."""
    global draining
    draining = True
