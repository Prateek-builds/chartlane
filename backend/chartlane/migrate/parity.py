# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Data parity checks between Tableau view CSV exports and ChartLane query results."""
import csv
import io
import json
import re
from datetime import date, datetime
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

_AGGREGATIONS = re.compile(
    r"^\s*(?:SUM|AVG|MIN|MAX|COUNTD|COUNT|MEDIAN|ATTR)\s*\((.*)\)\s*$",
    re.IGNORECASE,
)
_NUMBER = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$")


def _normalise_name(name: Any) -> str:
    text = str(name or "").strip().lower()
    if text.startswith(":"):
        text = text[1:]
    return re.sub(r"[\s_]+", "", text)


def _aggregation_base(name: Any) -> Optional[str]:
    match = _AGGREGATIONS.match(str(name or ""))
    return _normalise_name(match.group(1)) if match else None


def _match_columns(tableau: Sequence[str], chartlane: Sequence[str]) -> Dict[int, int]:
    """Return Tableau-column index -> ChartLane-column index, without reusing columns."""
    pairs: Dict[int, int] = {}
    used = set()
    for i, left in enumerate(tableau):
        normalised = _normalise_name(left)
        for j, right in enumerate(chartlane):
            if j not in used and normalised == _normalise_name(right):
                pairs[i] = j
                used.add(j)
                break
    for i, left in enumerate(tableau):
        if i in pairs:
            continue
        left_base = _aggregation_base(left)
        left_name = _normalise_name(left)
        for j, right in enumerate(chartlane):
            if j in used:
                continue
            right_base = _aggregation_base(right)
            right_name = _normalise_name(right)
            if ((left_base is not None and right_base is None and left_base == right_name)
                    or (right_base is not None and left_base is None and right_base == left_name)):
                pairs[i] = j
                used.add(j)
                break
    if len(tableau) == len(chartlane):
        for i in range(len(tableau)):
            if i not in pairs and i not in used:
                pairs[i] = i
                used.add(i)
        remaining_chartlane = [j for j in range(len(chartlane)) if j not in used]
        for i, j in zip((i for i in range(len(tableau)) if i not in pairs), remaining_chartlane):
            pairs[i] = j
            used.add(j)
    return pairs


def _iso_date(text: str) -> Optional[str]:
    for fmt in ("%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            pass
    return None


def _number(text: str) -> Optional[Tuple[float, float]]:
    """Parse Tableau's formatted number, returning value and rounding tolerance."""
    text = text.strip()
    negative = text.startswith("(") and text.endswith(")")
    if negative:
        text = text[1:-1].strip()
    percent = text.endswith("%")
    if percent:
        text = text[:-1].strip()
    text = text.replace("$", "").replace(",", "").strip()
    if not _NUMBER.match(text):
        return None
    decimals = len(text.split(".", 1)[1]) if "." in text else 0
    value = float(text)
    if negative:
        value = -value
    if percent:
        value /= 100.0
    tolerance = 0.0
    if decimals:
        tolerance = 0.5 * 10.0 ** (-decimals)
        if percent:
            tolerance /= 100.0
    return value, tolerance


def _parse_value(raw: Any, tableau_text: bool = False) -> Tuple[str, Any, float]:
    if raw is None:
        return "null", None, 0.0
    if isinstance(raw, bool):
        return "text", str(raw), 0.0
    if isinstance(raw, (int, float)):
        return "number", float(raw), 0.0
    if isinstance(raw, (date, datetime)):
        return "text", raw.isoformat(), 0.0
    text = str(raw).strip()
    if not text:
        return "null", None, 0.0
    iso = _iso_date(text)
    if iso is not None:
        return "text", iso, 0.0
    parsed = _number(text)
    if parsed is not None:
        value, tolerance = parsed
        return "number", value, tolerance if tableau_text else 0.0
    return "text", text, 0.0


def _display(parsed: Tuple[str, Any, float]) -> Any:
    return parsed[1]


def _key_text(raw: Any) -> str:
    kind, value, _ = _parse_value(raw)
    if kind == "null":
        return ""
    if kind == "number":
        if value == 0:
            return "0"
        return format(value, ".17g")
    return str(value)


def _show_row(row: Sequence[Any], tableau_text: bool) -> List[Any]:
    return [_display(_parse_value(value, tableau_text)) for value in row]


def _values_equal(left: Tuple[str, Any, float], right: Tuple[str, Any, float],
                  rel_tol: float, abs_tol: float) -> bool:
    if left[0] == "null" or right[0] == "null":
        return left[0] == right[0] == "null"
    if left[0] == right[0] == "number":
        a, b = float(left[1]), float(right[1])
        tolerance = max(abs_tol, rel_tol * max(abs(a), abs(b)), left[2])
        return abs(a - b) <= tolerance
    return left[0] == right[0] and left[1] == right[1]


def _blank(status: str, message: str = "", rows_tableau: int = 0,
           rows_chartlane: int = 0, columns_tableau: int = 0,
           columns_chartlane: int = 0) -> Dict[str, Any]:
    return {
        "status": status,
        "rowsTableau": rows_tableau,
        "rowsChartLane": rows_chartlane,
        "columnsTableau": columns_tableau,
        "columnsChartLane": columns_chartlane,
        "diffs": [],
        "message": message,
    }


def compare_tables(tableau_csv: str, chartlane_result: dict, rel_tol: float = 1e-9,
                   abs_tol: float = 1e-9, max_diffs: int = 20) -> dict:
    tableau_columns: List[str] = []
    chartlane_columns: List[str] = []
    tableau_rows: List[List[Any]] = []
    chartlane_rows: List[List[Any]] = []
    try:
        records = [row for row in csv.reader(io.StringIO(tableau_csv)) if row]
        if not records:
            raise ValueError("Tableau CSV is empty")
        tableau_columns = list(records[0])
        if tableau_columns:
            tableau_columns[0] = tableau_columns[0].lstrip("\ufeff")
        tableau_rows = list(records[1:])
        for line, row in enumerate(tableau_rows, 2):
            if len(row) != len(tableau_columns):
                raise ValueError("Tableau CSV row %d has %d columns, expected %d"
                                 % (line, len(row), len(tableau_columns)))
        if not isinstance(chartlane_result, dict):
            raise ValueError("ChartLane query result is not an object")
        columns = list(chartlane_result.get("columns") or [])
        if any(not isinstance(column, dict) for column in columns):
            raise ValueError("ChartLane query result has an invalid column definition")
        chartlane_columns = [str(column.get("name") or "") for column in columns]
        for row in chartlane_result.get("rows") or []:
            if isinstance(row, dict):
                values = [row.get(column.get("key"), row.get(column.get("name")))
                          for column in columns]
            else:
                values = list(row)
            if len(values) != len(columns):
                raise ValueError("ChartLane row has %d columns, expected %d"
                                 % (len(values), len(columns)))
            chartlane_rows.append(values)
    except Exception as exc:
        return _blank("error", str(exc) or exc.__class__.__name__,
                      len(tableau_rows), len(chartlane_rows),
                      len(tableau_columns), len(chartlane_columns))

    result = _blank("match", rows_tableau=len(tableau_rows), rows_chartlane=len(chartlane_rows),
                    columns_tableau=len(tableau_columns), columns_chartlane=len(chartlane_columns))
    diffs: List[Dict[str, Any]] = []
    total = 0
    keep = max(0, int(max_diffs))

    def add(kind: str, key: List[str], column: Optional[str], tableau: Any, chartlane: Any) -> None:
        nonlocal total
        total += 1
        if len(diffs) < keep:
            diffs.append({"kind": kind, "key": key, "column": column,
                          "tableau": tableau, "chartlane": chartlane})

    def finish() -> Dict[str, Any]:
        result["diffs"] = diffs
        if not total:
            return result
        result["status"] = "diff"
        message = "%d difference%s" % (total, "" if total == 1 else "s")
        hidden = total - len(diffs)
        if hidden:
            message += "; %d more not shown" % hidden
        result["message"] = message
        return result

    if len(tableau_columns) != len(chartlane_columns):
        add("columns", [], None, tableau_columns, chartlane_columns)
        return finish()
    pairs = _match_columns(tableau_columns, chartlane_columns)
    if len(pairs) != len(tableau_columns):
        add("columns", [], None, tableau_columns, chartlane_columns)
        return finish()

    ordered = sorted(pairs.items(), key=lambda pair: pair[1])
    by_chartlane = {chartlane_index: tableau_index for tableau_index, chartlane_index in pairs.items()}
    dimensions = [i for i, column in enumerate(columns)
                  if str(column.get("role") or "").lower() == "dimension"]
    dimension_set = set(dimensions)
    dimension_pairs = [(by_chartlane[i], i) for i in dimensions]
    value_pairs = [(i, j) for i, j in ordered if j not in dimension_set]

    def tableau_sort_key(row: Sequence[Any]) -> Tuple[str, ...]:
        return tuple(_key_text(row[i]) for i, _ in ordered)

    def chartlane_sort_key(row: Sequence[Any]) -> Tuple[str, ...]:
        return tuple(_key_text(row[j]) for _, j in ordered)

    def compare_cell(t_row: Sequence[Any], q_row: Sequence[Any], pair: Tuple[int, int],
                     key: Tuple[str, ...]) -> None:
        i, j = pair
        left = _parse_value(t_row[i], True)
        right = _parse_value(q_row[j])
        if not _values_equal(left, right, float(rel_tol), float(abs_tol)):
            add("value", list(key), tableau_columns[i], _display(left), _display(right))

    def missing(row: Sequence[Any], key: Tuple[str, ...]) -> None:
        add("missing_row", list(key), None, _show_row(row, True), None)

    def extra(row: Sequence[Any], key: Tuple[str, ...]) -> None:
        add("extra_row", list(key), None, None, _show_row(row, False))

    if not dimensions:
        left_rows = sorted(tableau_rows, key=tableau_sort_key)
        right_rows = sorted(chartlane_rows, key=chartlane_sort_key)
        common = min(len(left_rows), len(right_rows))
        for index in range(common):
            for pair in ordered:
                compare_cell(left_rows[index], right_rows[index], pair, ())
        for row in left_rows[common:]:
            missing(row, ())
        for row in right_rows[common:]:
            extra(row, ())
        return finish()

    left_groups: Dict[Tuple[str, ...], List[List[Any]]] = {}
    right_groups: Dict[Tuple[str, ...], List[List[Any]]] = {}
    for row in tableau_rows:
        key = tuple(_key_text(row[i]) for i, _ in dimension_pairs)
        left_groups.setdefault(key, []).append(row)
    for row in chartlane_rows:
        key = tuple(_key_text(row[j]) for _, j in dimension_pairs)
        right_groups.setdefault(key, []).append(row)
    for key in sorted(set(left_groups) | set(right_groups)):
        left_rows = sorted(left_groups.get(key, []), key=tableau_sort_key)
        right_rows = sorted(right_groups.get(key, []), key=chartlane_sort_key)
        common = min(len(left_rows), len(right_rows))
        for index in range(common):
            for pair in value_pairs:
                compare_cell(left_rows[index], right_rows[index], pair, key)
        for row in left_rows[common:]:
            missing(row, key)
        for row in right_rows[common:]:
            extra(row, key)
    return finish()


def check_view(tableau: Any, view_id: str, chartlane_query: Callable[[dict, str], dict],
               workbook_json: dict, sheet_name: str,
               filters: Optional[Dict[str, Any]] = None) -> dict:
    try:
        tableau_csv = tableau.view_data_csv(view_id, filters=filters)
        chartlane_result = chartlane_query(workbook_json, sheet_name)
        return compare_tables(tableau_csv, chartlane_result)
    except Exception as exc:
        return _blank("error", str(exc) or exc.__class__.__name__)


def check_workbook(tableau: Any, chartlane_query: Callable[[dict, str], dict],
                   tableau_workbook_id: str, views: Sequence[Dict[str, Any]],
                   workbook_json: dict, state: Any = None) -> Dict[str, dict]:
    sheets = workbook_json.get("sheets") or {}
    results: Dict[str, dict] = {}
    for view in views:
        name = str(view.get("name") or view.get("id") or "")
        if name in sheets:
            results[name] = check_view(tableau, view.get("id"), chartlane_query,
                                       workbook_json, name)
        else:
            results[name] = _blank(
                "skipped", "view is not a sheet in the ChartLane workbook (dashboard or unconverted view)"
            )
    if state is not None:
        parity = state.get("parity") or {}
        workbook_parity = dict(parity.get(tableau_workbook_id) or {})
        workbook_parity.update(results)
        parity[tableau_workbook_id] = workbook_parity
        state.set("parity", parity)
    return results


def make_chartlane_query(http: Any) -> Callable[[dict, str], dict]:
    """Build a query callable bound to an authenticated ChartLane HTTP client."""
    def query(workbook_json: dict, sheet_name: str) -> dict:
        try:
            sheet = workbook_json["sheets"][sheet_name]
        except (KeyError, TypeError):
            raise RuntimeError("unknown sheet '%s'" % sheet_name) from None
        response = http.post("/api/query", json={"workbook": workbook_json, "sheet": sheet})
        if response.status_code != 200:
            detail: Any = None
            try:
                body = response.json()
                if isinstance(body, dict):
                    detail = body.get("detail")
            except (TypeError, ValueError):
                pass
            if detail is None:
                detail = response.text
            if not isinstance(detail, str):
                detail = json.dumps(detail)
            raise RuntimeError(detail or "ChartLane query failed with status %d" % response.status_code)
        return response.json()

    return query
