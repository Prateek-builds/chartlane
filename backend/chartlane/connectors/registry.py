# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Connector factory registry and connection construction."""

from typing import Callable, Dict, Mapping, Optional

from chartlane.connectors.base import ConnectionSpec, Connector, ConnectorError
from chartlane.connectors.fake import FakeConnector
from chartlane.connectors.secrets import resolve_secret
from chartlane.identity import ViewerContext


ConnectorFactory = Callable[
    [ConnectionSpec, Dict[str, str], Optional[ViewerContext]], Connector
]

_FACTORIES: Dict[str, ConnectorFactory] = {}


def register(kind: str, factory: ConnectorFactory) -> None:
    """Register or replace the factory for a connector kind."""

    _FACTORIES[kind] = factory


_LAZY_KINDS = ("trino", "exasol", "mysql", "postgres", "duckdb")


def create_connector(
    spec: ConnectionSpec,
    viewer: Optional[ViewerContext] = None,
    factory_overrides: Optional[Mapping[str, ConnectorFactory]] = None,
) -> Connector:
    """Create a connector, resolving credentials only when explicitly referenced."""

    if spec.kind not in _FACTORIES and spec.kind in _LAZY_KINDS:
        import importlib  # the connector module registers itself on import
        importlib.import_module("chartlane.connectors.%s_conn" % spec.kind)
    factories = dict(_FACTORIES)
    if factory_overrides is not None:
        factories.update(factory_overrides)

    factory = factories.get(spec.kind)
    if factory is None:
        raise ConnectorError("Unknown connector kind: %s" % spec.kind)

    credentials = resolve_secret(spec.secret_ref) if spec.secret_ref else {}
    return factory(spec, credentials, viewer)


def _fake_factory(
    spec: ConnectionSpec,
    credentials: Dict[str, str],
    viewer: Optional[ViewerContext],
) -> Connector:
    return FakeConnector(viewer=viewer)


register("fake", _fake_factory)
