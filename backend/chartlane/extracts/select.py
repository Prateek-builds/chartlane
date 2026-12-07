# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Choose between live data and a materialized Parquet extract."""

from dataclasses import dataclass
from typing import Optional

import duckdb

from chartlane.connectors.base import ConnectorError
from chartlane.data.engine import DuckDBEngine
from chartlane.extracts.store import ExtractStore


@dataclass
class SourceChoice:
    kind: str
    relation: Optional[str]


def _parquet_relation(path: str) -> str:
    escaped = path.replace("'", "''")
    return "read_parquet('%s')" % escaped


def choose_source(
    store: ExtractStore, ds_id: str, prefer: str = "auto"
) -> SourceChoice:
    if prefer not in ("auto", "extract", "live"):
        raise ValueError("prefer must be 'auto', 'extract', or 'live'")

    if prefer != "live" and store.exists(ds_id):
        return SourceChoice("extract", _parquet_relation(store.path(ds_id)))
    if prefer == "extract":
        raise ConnectorError("no extract is available for data source %r" % ds_id)
    return SourceChoice("live", None)


def open_extract_engine(store: ExtractStore, ds_id: str) -> DuckDBEngine:
    choice = choose_source(store, ds_id, prefer="extract")
    if choice.relation is None:
        raise ConnectorError("extract source has no relation")
    connection = duckdb.connect(":memory:")
    return DuckDBEngine(connection, choice.relation)
