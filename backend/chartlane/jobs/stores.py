# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Filesystem configuration for extract refresh jobs."""

import os

from chartlane.extracts.store import ExtractStore


def extract_root() -> str:
    """Return the extract storage directory, creating it when necessary."""
    root = os.environ.get("CHARTLANE_EXTRACT_DIR")
    if not root:
        home = os.environ.get("CHARTLANE_HOME")
        if not home:
            home = os.path.join(os.path.expanduser("~"), ".chartlane")
        root = os.path.join(home, "extracts", "store")

    root = os.path.abspath(os.path.expanduser(root))
    os.makedirs(root, exist_ok=True)
    return root


def get_extract_store() -> ExtractStore:
    """Create an extract store rooted at the configured directory."""
    return ExtractStore(extract_root())


def extract_key(datasource_id: int) -> str:
    """Return the extract-store key used by the published query path."""
    return "published-%d" % datasource_id
