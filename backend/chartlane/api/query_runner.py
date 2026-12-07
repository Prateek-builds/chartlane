# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Resolve sheet data sources and execute queries through the ChartLane engine."""
import errno
import logging
from typing import Dict, Optional

from fastapi import HTTPException

import chartlane.jobs.stores
from chartlane.api.server_guard import Caller, deny
from chartlane.connectors.base import ConnectorError, QueryCancelled, QueryTimeout
from chartlane.connectors.connect_common import (
    create_connector as _create_connector,
)
from chartlane.connectors.messages import (
    _AUTH_MARKERS,
    _CONNECT_MARKERS,
    friendly_error,
)
from chartlane.connectors.pools import IdentityRequired
from chartlane.data import run as _run_module
from chartlane.server import access, capabilities
from chartlane.server.config import get_settings
from chartlane.server.models import DataSource, DataSourceRevision

run_sheet = _run_module.run_sheet

# Ops instrumentation supports engine versions exposing create_connector as
# part of chartlane.data.run's public surface. Older engine versions only expose
# build_engine and run_sheet; provide the equivalent registry-backed factory
# so instrumentation and application startup remain compatible.
if not hasattr(_run_module, "create_connector"):
    _run_module.create_connector = _create_connector


_CONNECTION_MODULE_PREFIXES = (
    "pyexasol",
    "trino",
    "pymysql",
    "mysql",
    "psycopg2",
    "psycopg",
    "socket",
    "ssl",
    "urllib3",
    "requests",
)

_MISSING_EXTRACT_FILE_MARKERS = (
    "no such file",
    "not found",
    "does not exist",
    "missing",
    "enoent",
    "no extract is available",
)


def extract_unavailable_http(
    error: Exception, datasource: dict
) -> Optional[HTTPException]:
    """Translate an unavailable extract reader or extract file into HTTP 409."""
    if datasource.get("kind") != "extract":
        return None

    try:
        text = str(error)
    except Exception:
        text = error.__class__.__name__

    matches = isinstance(
        error, (ConnectorError, ImportError, FileNotFoundError)
    )
    if not matches and isinstance(error, OSError):
        message = text.lower()
        matches = (
            getattr(error, "errno", None) == errno.ENOENT
            or any(
                marker in message
                for marker in _MISSING_EXTRACT_FILE_MARKERS
            )
        )

    if not matches:
        # Hyper support is optional. Import its exception lazily so servers
        # without the Hyper reader can still load and use the query API.
        try:
            from chartlane.importer.hyper import HyperUnavailable
        except Exception:
            # Optional reader imports must never replace the original failure.
            pass
        else:
            matches = isinstance(error, HyperUnavailable)

    if not matches:
        return None

    suffix = ""
    if "no extract is available" in text.lower():
        suffix = (
            " (the extract has no data yet: refresh it or re-import the "
            "workbook with the Hyper API available)"
        )
    return HTTPException(
        409,
        "Extract reader not available on this server: %s%s"
        % (text[:200], suffix),
    )


_UNREACHABLE_VALUE_MARKERS = (
    "connection refused",
    "could not translate host",
    "unable to connect",
    "connection to server",
    "name or service not known",
    "no route to host",
    "connection timed out",
)

_UNREACHABLE_MESSAGE = (
    "Cannot reach the data source. Ask an administrator to check the connection."
)


def _connector_http_error(error: Exception, datasource: dict) -> HTTPException:
    """Build a friendly, credential-safe response for a connector failure."""
    connection = datasource.get("connection")
    if not isinstance(connection, dict):
        connection = {}
    kind = datasource.get("kind", "")
    host = connection.get("host", "")
    database = connection.get("database", "")
    return HTTPException(502, friendly_error(error, kind, host, database))


def _is_connection_failure(error: Exception) -> bool:
    """Identify network and driver failures without exposing their details."""
    if isinstance(error, (OSError, ConnectionError, TimeoutError)):
        return True

    module = getattr(error.__class__, "__module__", "")
    if isinstance(module, str) and module.lower().startswith(
        _CONNECTION_MODULE_PREFIXES
    ):
        return True

    try:
        message = str(error).lower()
    except Exception:
        return False
    return any(
        marker in message for marker in _CONNECT_MARKERS + _AUTH_MARKERS
    )


def is_unreachable_value_error(error: Exception) -> bool:
    """Return whether a ValueError message describes an unreachable source."""
    if not isinstance(error, ValueError):
        return False
    try:
        message = str(error).casefold()
    except Exception:
        return False
    return any(marker in message for marker in _UNREACHABLE_VALUE_MARKERS)


def _role_from(holder: object) -> Optional[str]:
    if isinstance(holder, dict):
        role = holder.get("role") or holder.get("site_role")
    else:
        role = getattr(holder, "role", None) or getattr(
            holder, "site_role", None
        )
    return role if isinstance(role, str) else None


def _caller_is_admin(caller: Caller) -> bool:
    """Check the site role, with standalone development callers treated as admin."""
    if getattr(caller, "anonymous", False):
        return bool(get_settings().dev)
    for holder in (getattr(caller, "principal", None), getattr(caller, "viewer", None)):
        role = _role_from(holder)
        if role is not None:
            return capabilities.is_admin(role)
    return False


def _datasource_name(datasource: Optional[dict]) -> str:
    if not isinstance(datasource, dict):
        return ""
    name = datasource.get("name")
    if name is None or name == "":
        name = datasource.get("id")
    if name is None:
        return ""
    return str(name)


def unreachable_http_error(
    caller: Caller, error: Exception, datasource: Optional[dict]
) -> HTTPException:
    """Build the structured, role-aware response for an unreachable source."""
    message = str(error)
    name = _datasource_name(datasource)
    logging.getLogger("chartlane.query").warning(
        "Data source %s is unreachable: %s", name, message
    )
    detail = {
        "code": "datasource_unreachable",
        "datasource": name,
        "message": _UNREACHABLE_MESSAGE,
    }
    if _caller_is_admin(caller):
        # Admins get the full wording (server and database named) plus the driver text.
        ds = datasource if isinstance(datasource, dict) else {}
        conn = ds.get("connection") if isinstance(ds.get("connection"), dict) else {}
        detail["message"] = friendly_error(error, ds.get("kind", ""), conn.get("host", ""), conn.get("database", ""))
        detail["technical"] = message
    return HTTPException(502, detail)


def _embedded_definition(caller: Caller, entry: dict, ds_id: str) -> Optional[dict]:
    """A data source made in the editor (POST /api/connect/datasources) is resolved from the server-side definition,
    never from the client's copy of the connection (which could name any host or stored secret). It is private to its
    author (and administrators) until it is published."""
    from chartlane.connectors import definitions

    stored = definitions.load_definition(caller.db, ds_id)
    if stored is None:
        return None
    principal = caller.principal
    owner = stored.get("owner_id")
    is_owner = caller.cur is not None and caller.cur.user.id == owner
    if not is_owner and not capabilities.is_admin(principal.site_role):
        raise HTTPException(
            403,
            "This data source is private to its author: publish it to the server to share it.",
        )
    resolved = dict(stored["content"])
    resolved["id"] = ds_id
    if entry.get("mode") in ("live", "extract"):       # the Live/Extract toggle lives in the workbook
        resolved["mode"] = entry["mode"]
    return resolved


def resolve_datasource(caller: Caller, workbook: dict, sheet: dict) -> dict:
    """Resolve a sheet's data source reference to an engine connection description."""
    ds_id = sheet.get("datasource", "")
    entries = workbook.get("datasources")

    # A malformed or absent data-source collection cannot describe a published
    # connection. Leave it on the legacy path so the query endpoint can report
    # either an unknown data source or an invalid sheet without raising a 500.
    if not isinstance(ds_id, str) or not isinstance(entries, list):
        return {"id": ds_id, "kind": "store", "name": ds_id}

    entry = next(
        (
            candidate
            for candidate in entries
            if isinstance(candidate, dict) and candidate.get("id") == ds_id
        ),
        None,
    )
    # A duplicate made in the editor (Duplicate Data Source) names the source it copies in "source".
    if entry is not None and isinstance(entry.get("source"), str) and entry["source"]:
        ds_id = entry["source"]
    published = entry.get("published") if entry is not None else None
    published_id = published.get("id") if isinstance(published, dict) else None

    if entry is not None and not isinstance(published, dict) and not caller.anonymous:
        embedded = _embedded_definition(caller, entry, ds_id)
        if embedded is not None:
            return embedded

    if (
        caller.anonymous
        or not isinstance(published, dict)
        or not isinstance(published_id, int)
    ):
        return {"id": ds_id, "kind": "store", "name": ds_id}

    principal = caller.principal
    datasource = (
        caller.db.query(DataSource)
        .filter(
            DataSource.id == published_id,
            DataSource.site_id == principal.site_id,
        )
        .first()
    )
    if datasource is None:
        raise HTTPException(404, "Published data source not found")

    if "Connect" not in access.capabilities(
        caller.db, caller.principal, "datasource", datasource
    ):
        deny(
            caller,
            "datasource",
            datasource.id,
            "You do not have permission to connect to data source %s."
            % datasource.name,
        )

    revision = (
        caller.db.query(DataSourceRevision)
        .filter(
            DataSourceRevision.datasource_id == datasource.id,
            DataSourceRevision.number == datasource.current_revision,
        )
        .first()
    )
    content = revision.content if revision is not None else None
    nested = content.get("datasource") if isinstance(content, dict) else None
    description = nested if isinstance(nested, dict) else content

    if not isinstance(description, dict) or not isinstance(
        description.get("kind"), str
    ):
        raise HTTPException(
            422, "The published data source has no connection description"
        )

    extract = description.get("extract")
    if isinstance(extract, dict) and extract.get("enabled") is True:
        key = chartlane.jobs.stores.extract_key(datasource.id)
        if chartlane.jobs.stores.get_extract_store().exists(key):
            return {"id": key, "kind": "extract", "name": datasource.name}

    resolved = dict(description)
    if "id" not in resolved:
        resolved["id"] = "published-%d" % datasource.id
    resolved["name"] = datasource.name
    return resolved


def resolve_blend_datasources(
    caller: Caller, workbook: dict, sheet: dict
) -> Dict[str, dict]:
    """Resolve the secondary data sources referenced by a sheet's blend."""
    blend = sheet.get("blend")
    if not isinstance(blend, dict):
        return {}

    secondaries = blend.get("secondaries")
    if not isinstance(secondaries, list):
        return {}

    primary_id = sheet.get("datasource")
    datasources: Dict[str, dict] = {}
    for secondary in secondaries:
        if not isinstance(secondary, dict):
            continue
        ds_id = secondary.get("datasource")
        if (
            not isinstance(ds_id, str)
            or not ds_id
            or ds_id == primary_id
        ):
            continue
        datasources[ds_id] = resolve_datasource(
            caller, workbook, {"datasource": ds_id}
        )
    return datasources


def run_query(
    caller: Caller,
    workbook: dict,
    sheet: dict,
    parameter_values: Optional[dict],
    selection: Optional[dict],
    datasource: dict,
    datasources: Optional[dict] = None,
) -> dict:
    """Run one sheet, translating connector failures into API errors."""
    try:
        extra = {"datasources": datasources} if datasources else {}   # only blended sheets carry secondaries
        return run_sheet(
            workbook,
            sheet,
            datasource,
            viewer=caller.viewer,
            parameter_values=parameter_values,
            selection=selection,
            extract_store=chartlane.jobs.stores.get_extract_store(),
            **extra,
        )
    except IdentityRequired as error:
        # a viewer-credentials source (credentials: prompt) keeps its `credentials_required: <key>` text so the
        # viewer's and the editor's credentials prompts can ask; a plain "not signed in" stays generic
        text = str(error)
        raise HTTPException(
            403,
            text if text.startswith("credentials_required") else "This data source needs a signed-in user",
        ) from error
    except QueryTimeout as error:
        raise HTTPException(
            504, "The data source did not answer in time (query timed out)."
        ) from error
    except QueryCancelled as error:
        raise HTTPException(409, "The query was cancelled.") from error
    except ConnectorError as error:
        extract_error = extract_unavailable_http(error, datasource)
        if extract_error is not None:
            raise extract_error from error
        raise unreachable_http_error(caller, error, datasource) from error
    except HTTPException:
        raise
    except ValueError as error:
        if is_unreachable_value_error(error):
            raise unreachable_http_error(caller, error, datasource) from error
        raise
    except Exception as error:
        extract_error = extract_unavailable_http(error, datasource)
        if extract_error is not None:
            raise extract_error from error
        if _is_connection_failure(error):
            raise _connector_http_error(error, datasource) from error
        raise


def _apply_datasource_filters(workbook: dict, datasource_id: str, engine, caller: Caller, filters=None) -> None:
    """Make the preview read the data source's FILTERED rows through the engine's own data source filter pipeline.

    That is the one path every sheet takes (sheet_dsfilters): every filter kind (members, ranges, wildcard, relative date, top,
    condition and formula filters such as USERNAME()/ISMEMBEROF() row-level security), rendered in the source's dialect."""
    from chartlane.compiler.sheet_dsfilters import _datasource, _install_datasource_filters, _reset_datasource_relation
    from chartlane.compiler.sheet_model import make_ctx

    sheet = {"datasource": datasource_id}
    entry = _datasource(workbook, sheet)
    if not entry:
        return
    if filters is not None:
        entry = dict(entry, filters=filters)
    if not entry.get("filters"):
        return
    _reset_datasource_relation(engine)
    ctx = make_ctx(workbook, sheet, engine, None, caller.viewer)
    _install_datasource_filters(entry, engine, ctx, None)


def _preview_calculations(workbook: dict, datasource_id: str, engine, caller: Caller, existing: set) -> list:
    """The data source's row-level calculated fields (and Split fields) as extra preview columns: (name, SQL, quoted name).

    Aggregate or otherwise untranslatable calculations are left out rather than failing the preview."""
    from sqlglot import expressions as exp

    from chartlane.compiler.sheet_model import make_ctx
    from chartlane.compiler.translate import translate_formula
    from chartlane.data.model_sql import _translated_expression

    entries = [c for c in (workbook.get("calcs") or []) if isinstance(c, dict) and c.get("datasource") == datasource_id]
    if not entries:
        return []
    ctx = make_ctx(workbook, {"datasource": datasource_id}, engine, None, caller.viewer)
    out = []
    for calc in entries:
        name = str(calc.get("name") or "")
        if not name or name in existing:
            continue
        try:
            typed = translate_formula(str(calc.get("formula") or ""), ctx)
            if getattr(typed, "is_agg", False) or getattr(typed, "has_tablecalc", False):
                continue
            sql = _translated_expression(typed).sql(dialect=engine.dialect)
        except Exception:
            continue
        out.append((name, sql, exp.Identifier(this=name, quoted=True).sql(dialect=engine.dialect)))
    return out


def preview_datasource(caller: Caller, workbook: dict, datasource_id: str, limit: int = 100, filters=None) -> dict:
    """First rows of any data source a workbook uses (published, connector, extract, registered), as the signed-in viewer.

    Failures are translated like run_query's (credentials 403 keeps its `credentials_required: <key>` text so the page can
    prompt; unreachable sources 502 with the friendly message), never an empty grid."""
    limit = max(1, min(int(limit), 1000))
    datasource = resolve_datasource(caller, workbook, {"datasource": datasource_id})
    try:
        engine = _run_module.build_engine(
            workbook, datasource, caller.viewer, None, None, chartlane.jobs.stores.get_extract_store()
        )
        types = dict(engine.columns())
        _apply_datasource_filters(workbook, datasource_id, engine, caller, filters)
        calculated = _preview_calculations(workbook, datasource_id, engine, caller, set(types))
        extra = "".join(", %s AS %s" % (sql, quoted) for _, sql, quoted in calculated)
        columns, rows = engine.execute("SELECT *%s FROM %s LIMIT %d" % (extra, engine.relation, limit + 1))
    except IdentityRequired as error:
        text = str(error)
        raise HTTPException(403, text if text.startswith("credentials_required") else "This data source needs a signed-in user") from error
    except QueryTimeout as error:
        raise HTTPException(504, "The data source did not answer in time (query timed out).") from error
    except QueryCancelled as error:
        raise HTTPException(409, "The query was cancelled.") from error
    except HTTPException:
        raise
    except Exception as error:
        extract_error = extract_unavailable_http(error, datasource)
        if extract_error is not None:
            raise extract_error from error
        if isinstance(error, ConnectorError) or _is_connection_failure(error) or (
            isinstance(error, ValueError) and is_unreachable_value_error(error)
        ):
            raise unreachable_http_error(caller, error, datasource) from error
        raise HTTPException(400, str(error) or error.__class__.__name__) from error
    from chartlane.connectors.connect_common import json_safe

    calc_names = {name for name, _, _ in calculated}

    def inferred(index: int) -> str:
        values = [row[index] for row in rows if row[index] is not None]
        if values and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in values):
            return "real"
        return "string"

    return {
        "columns": [
            ({"name": c, "type": inferred(i), "calc": True} if c in calc_names and c not in types else {"name": c, "type": str(types.get(c, ""))})
            for i, c in enumerate(columns)
        ],
        "rows": [[json_safe(v) for v in row] for row in rows[:limit]],
        "truncated": len(rows) > limit,
    }


__all__ = [
    "preview_datasource",
    "extract_unavailable_http",
    "is_unreachable_value_error",
    "resolve_blend_datasources",
    "resolve_datasource",
    "run_query",
    "unreachable_http_error",
]
