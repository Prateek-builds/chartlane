# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Command-line interface for Tableau server migration."""
import argparse
import json
import os
import sys
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .analysis import analyze
from .inventory import collect_inventory
from .mover import MoveContext, move_wave
from .parity import check_workbook, make_chartlane_query
from .redirects import build_redirects
from .state import MigrationState
from .tableau_rest import TableauClient, TableauError
from .chartlane_api import ChartLaneClient, ChartLaneError
from .waves import plan_waves


class _UsageError(Exception):
    """Arguments or persisted state are incomplete for the requested command."""


def _add_common(parser: argparse.ArgumentParser, nested: bool = False) -> None:
    default = argparse.SUPPRESS if nested else None
    options = (
        ("--state", "FILE", "migration state JSON file"),
        ("--tableau-url", "URL", "Tableau Server base URL"),
        ("--token-name", "NAME", "Tableau personal access token name"),
        ("--token-secret-env", "VAR", "environment variable containing the token secret"),
        ("--site", "SITE", "Tableau site content URL"),
        ("--chartlane-url", "URL", "ChartLane Server base URL"),
        ("--chartlane-user", "USER", "ChartLane username"),
        ("--chartlane-password-env", "VAR", "environment variable containing the ChartLane password"),
    )
    for flag, metavar, help_text in options:
        parser.add_argument(flag, metavar=metavar, default=default, help=help_text)


def _make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m chartlane.migrate")
    _add_common(parser)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("inventory", "analyze", "plan", "move", "parity", "redirects", "usage", "verify", "rollback", "sites"):
        command = commands.add_parser(name)
        _add_common(command, nested=True)
        if name == "inventory":
            command.add_argument("--no-permissions", action="store_true")
            command.add_argument("--no-usage", action="store_true")
        elif name in ("verify", "rollback"):
            command.add_argument("--wave", required=True, metavar="NAME")
            if name == "rollback":
                command.add_argument("--yes", action="store_true", help="really delete (default: only list what would be deleted)")
        elif name == "usage":
            command.add_argument("--repo-url", required=True, metavar="URL", help="SQLAlchemy URL of the Tableau repository (read-only user)")
            command.add_argument("--since", required=True, metavar="YYYY-MM-DD")
        elif name == "analyze":
            command.add_argument("--include-extracts", action="store_true")
            command.add_argument("--workers", type=int, default=1, help="parallel downloads/imports")
        elif name == "plan":
            command.add_argument("--rules", metavar="FILE", help="wave rules JSON file")
        elif name == "move":
            command.add_argument("--wave", required=True, metavar="NAME")
            command.add_argument("--dry-run", action="store_true")
            command.add_argument("--create-users", action="store_true")
            command.add_argument("--no-overwrite", action="store_true")
            command.add_argument("--no-jobs", action="store_true", help="only store schedules/subscriptions, do not create them in ChartLane's scheduler")
            command.add_argument("--timezone", default="UTC", help="IANA time zone of the Tableau schedules (default UTC)")
    return parser


def _default_state() -> str:
    configured = os.environ.get("CHARTLANE_MIGRATE_STATE")
    if configured:
        return configured
    home = os.environ.get("CHARTLANE_HOME") or os.path.expanduser("~/.chartlane")
    return os.path.join(home, "migrate", "state.json")


def _secret(env_name: Optional[str], option: str) -> str:
    if not env_name:
        raise _UsageError("%s is required for this command" % option)
    value = os.environ.get(env_name)
    if value is None:
        raise _UsageError("environment variable %s named by %s is not set" % (env_name, option))
    return value


def _tableau(args: argparse.Namespace, injected: Any, owned: List[Any]) -> TableauClient:
    if not args.token_name:
        raise _UsageError("--token-name is required for this command")
    secret = _secret(args.token_secret_env, "--token-secret-env")
    http = injected
    if http is None:
        if not args.tableau_url:
            raise _UsageError("--tableau-url is required when no client is injected")
        http = httpx.Client(base_url=args.tableau_url)
        owned.append(http)
    client = TableauClient(http)
    client.sign_in(args.token_name, secret, args.site or "")
    return client


def _chartlane(args: argparse.Namespace, injected: Any, owned: List[Any]) -> Tuple[ChartLaneClient, Any]:
    if not args.chartlane_user:
        raise _UsageError("--chartlane-user is required for this command")
    password = _secret(args.chartlane_password_env, "--chartlane-password-env")
    http = injected
    if http is None:
        if not args.chartlane_url:
            raise _UsageError("--chartlane-url is required when no client is injected")
        http = httpx.Client(base_url=args.chartlane_url)
        owned.append(http)
    client = ChartLaneClient(http)
    client.sign_in(args.chartlane_user, password)
    return client, http


def _prerequisite(state: MigrationState, key: str, command: str) -> Dict[str, Any]:
    value = state.get(key)
    if not isinstance(value, dict) or not value:
        raise _UsageError("missing %s in state; run %s first" % (key, command))
    return value


def _load_rules(path: Optional[str]) -> Optional[Dict[str, Any]]:
    if not path:
        return None
    try:
        with open(path, "r", encoding="utf-8") as handle:
            rules = json.load(handle)
    except (OSError, ValueError) as exc:
        raise _UsageError("cannot read rules file %s: %s" % (path, exc))
    if not isinstance(rules, dict):
        raise _UsageError("rules file %s must contain a JSON object" % path)
    return rules


def _error_result(message: str) -> Dict[str, Any]:
    return {"status": "error", "rowsTableau": 0, "rowsChartLane": 0,
            "columnsTableau": 0, "columnsChartLane": 0, "diffs": [], "message": message}


def _record_parity_error(state: MigrationState, workbook_id: Any, views: Any, message: str) -> None:
    names = [str(view.get("name") or view.get("id") or "")
             for view in (views or []) if isinstance(view, dict)]
    if not names:
        names = ["workbook"]
    parity = state.get("parity")
    if not isinstance(parity, dict):
        parity = {}
    current = parity.get(workbook_id)
    workbook_parity = dict(current) if isinstance(current, dict) else {}
    for name in names:
        workbook_parity[name] = _error_result(message)
    parity[workbook_id] = workbook_parity
    state.set("parity", parity)
    print("parity %s: %s" % (workbook_id, message), file=sys.stderr)


def _run_parity(args: argparse.Namespace, state: MigrationState, inventory: Dict[str, Any],
                analysis: Dict[str, Any], tableau_http: Any, chartlane_http: Any,
                owned: List[Any]) -> int:
    moved = state.id_map("workbooks")
    if not moved:
        return 0
    tableau = _tableau(args, tableau_http, owned)
    _, raw_chartlane_http = _chartlane(args, chartlane_http, owned)
    query = make_chartlane_query(raw_chartlane_http)
    workbooks = {item.get("id"): item for item in inventory.get("workbooks") or []
                 if isinstance(item, dict)}
    entries = analysis.get("workbooks") or {}
    for workbook_id in sorted(moved, key=str):
        workbook = workbooks.get(workbook_id)
        views = (workbook or {}).get("views") or []
        try:
            if workbook is None:
                raise ValueError("moved workbook is missing from the inventory")
            entry = entries.get(workbook_id) if isinstance(entries, dict) else None
            chartlane_path = entry.get("chartlanePath") if isinstance(entry, dict) else None
            if not chartlane_path:
                raise ValueError("analysis has no chartlanePath for this workbook")
            with open(chartlane_path, "r", encoding="utf-8") as handle:
                workbook_json = json.load(handle)
            if not isinstance(workbook_json, dict):
                raise ValueError("ChartLane workbook JSON is not an object")
            check_workbook(tableau, query, workbook_id, views, workbook_json, state)
        except Exception as exc:
            _record_parity_error(state, workbook_id, views, str(exc) or exc.__class__.__name__)
    return 0


def _dispatch(args: argparse.Namespace, state: MigrationState, tableau_http: Any,
              chartlane_http: Any, owned: List[Any]) -> int:
    if args.command == "inventory":
        tableau = _tableau(args, tableau_http, owned)
        state.set("inventory", collect_inventory(
            tableau, with_permissions=not args.no_permissions, with_usage=not args.no_usage))
        return 0

    if args.command in ("verify", "rollback"):
        from .rollback import rollback_wave
        from .verify import verify_wave
        plan = state.get("plan")
        wave = next((w for w in (plan or {}).get("waves", []) if w.get("name") == args.wave), None)
        if wave is None:
            raise _UsageError("unknown wave %s (run plan first)" % args.wave)
        chartlane, _ = _chartlane(args, chartlane_http, owned)
        ctx = MoveContext(None, chartlane, state, _prerequisite(state, "inventory", "inventory"),
                          _prerequisite(state, "analysis", "analyze"), {})
        if args.command == "verify":
            out = verify_wave(ctx, wave)
            state.set("verify", dict(state.get("verify") or {}, **{wave["name"]: out}))
            sm = out["summary"]
            print("%s: ok=%d, mismatch=%d, missing=%d" % (wave["name"], sm["ok"], sm["mismatch"], sm["missing"]))
            return 0 if not (sm["mismatch"] or sm["missing"]) else 1
        log = rollback_wave(ctx, wave, confirm=args.yes)
        print("%s: %s" % (wave["name"], ", ".join("%s=%d" % (k, sum(1 for e in log if e["status"] == k)) for k in ("done", "planned", "skipped", "error"))))
        return 0

    if args.command == "sites":
        for site in _tableau(args, tableau_http, owned).sites():
            print("%s\t%s\t%s" % (site["contentUrl"], site["name"], site["id"]))
        return 0

    if args.command == "usage":
        from sqlalchemy import create_engine
        from .repo_sql import fetch_usage
        state.set("usage", fetch_usage(create_engine(args.repo_url), args.since))
        return 0

    if args.command == "analyze":
        inventory = _prerequisite(state, "inventory", "inventory")
        tableau = _tableau(args, tableau_http, owned)
        state.set("analysis", analyze(
            tableau, inventory, out_dir=str(state.path.parent / "analysis"),
            include_extracts=args.include_extracts, workers=args.workers))
        return 0

    if args.command == "plan":
        inventory = _prerequisite(state, "inventory", "inventory")
        analysis = _prerequisite(state, "analysis", "analyze")
        plan = plan_waves(inventory, analysis, usage=state.get("usage"),
                          rules=_load_rules(args.rules))
        state.set("plan", plan)
        for wave in plan.get("waves") or []:
            print("%s: %d workbooks, %d data sources" % (
                wave.get("name", ""), len(wave.get("workbooks") or []),
                len(wave.get("datasources") or [])))
        return 0

    if args.command == "move":
        plan = state.get("plan")
        waves = plan.get("waves") if isinstance(plan, dict) else None
        if not isinstance(waves, list):
            raise _UsageError("missing plan in state; run plan first")
        wave = next((item for item in waves if isinstance(item, dict)
                     and item.get("name") == args.wave), None)
        if wave is None:
            raise _UsageError("unknown wave %s" % args.wave)
        inventory = _prerequisite(state, "inventory", "inventory")
        analysis = _prerequisite(state, "analysis", "analyze")
        tableau = _tableau(args, tableau_http, owned)
        chartlane, _ = _chartlane(args, chartlane_http, owned)
        options = {"dry_run": args.dry_run, "overwrite": not args.no_overwrite,
                   "create_users": args.create_users, "sync_group_members": True,
                   "create_jobs": not args.no_jobs, "timezone": args.timezone,
                   "owner_policy": "map_or_admin"}
        log = move_wave(MoveContext(tableau, chartlane, state, inventory, analysis, options), wave)
        counts = {"done": 0, "skipped": 0, "error": 0, "planned": 0}
        for item in log:
            status = item.get("status") if isinstance(item, dict) else None
            if status in counts:
                counts[status] += 1
        print("%s: done=%d, skipped=%d, error=%d, planned=%d" % (
            wave.get("name", args.wave), counts["done"], counts["skipped"],
            counts["error"], counts["planned"]))
        return 0

    if args.command == "redirects":
        inventory = _prerequisite(state, "inventory", "inventory")
        id_map = {kind: state.id_map(kind) for kind in ("workbooks", "datasources")}
        state.set("redirects", build_redirects(inventory, id_map, args.site or None))
        return 0

    inventory = _prerequisite(state, "inventory", "inventory")
    analysis = _prerequisite(state, "analysis", "analyze")
    return _run_parity(args, state, inventory, analysis, tableau_http, chartlane_http, owned)


def main(argv: Optional[List[str]] = None, tableau_http: Any = None,
         chartlane_http: Any = None) -> int:
    parser = _make_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return exc.code if isinstance(exc.code, int) else 2
    if not args.state:
        args.state = _default_state()
    state = MigrationState(args.state)
    owned: List[Any] = []
    try:
        return _dispatch(args, state, tableau_http, chartlane_http, owned)
    except _UsageError as exc:
        print("error: %s" % exc, file=sys.stderr)
        return 2
    except (TableauError, ChartLaneError) as exc:
        print("%s: %s" % (exc.__class__.__name__, exc.message), file=sys.stderr)
        return 2
    except httpx.HTTPError as exc:
        print("HTTP error: %s" % exc, file=sys.stderr)
        return 2
    finally:
        for client in owned:
            client.close()


if __name__ == "__main__":
    raise SystemExit(main())
