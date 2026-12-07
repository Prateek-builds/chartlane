# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Collision-free datasource identities for Parquet-backed tables."""
from typing import Any, Dict, List, Tuple

from .store_tables import list_tables
from .store_util import _new_identity


def _free_identity(
    name: str, records: List[Dict[str, Any]]
) -> Tuple[str, str]:
    """Return an identity unused by the registry and published tables."""
    datasource_id, table_name = _new_identity(name, records)
    k = 2
    while table_name in list_tables():
        datasource_id, table_name = _new_identity(
            name + " " + str(k), records
        )
        k += 1
    return datasource_id, table_name
