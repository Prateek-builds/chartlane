# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create calculated-field formulas for data-source groups, sets and bins."""

from typing import Any, Dict, Iterable, Set, Tuple

from chartlane.compiler.errors import FormulaError


def _field_ref(name: str) -> str:
    """Return a formula-language reference with closing brackets escaped."""
    escaped = str(name).replace("]", "]]")
    return f"[{escaped}]"


def _literal(value: Any) -> str:
    """Return a safely quoted formula-language literal."""
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


_OPS = {">": ">", ">=": ">=", "<": "<", "<=": "<=", "=": "=", "==": "=", "!=": "!=", "<>": "!="}


def _set_condition(condition: Any) -> str:
    """The aggregate boolean formula of a set's `condition`: {"formula": "SUM([Profit]) > 1000"} or by field
    {"by": "Profit", "agg": "SUM", "op": ">", "value": 1000}. Empty string when the set has no condition."""
    if isinstance(condition, str):
        return condition.strip()          # the importer writes a plain formula string
    if not isinstance(condition, dict) or not condition:
        return ""
    formula = condition.get("formula")
    if isinstance(formula, str) and formula.strip():
        return formula.strip()
    by = condition.get("by")
    if by:
        op = _OPS.get(str(condition.get("op", ">")).strip())
        if op is None:
            raise FormulaError("Unsupported set condition operator %r" % condition.get("op"), 0)
        agg = str(condition.get("agg") or "SUM").upper()
        return "%s(%s) %s %s" % (agg, _field_ref(by), op, _literal(condition.get("value")))
    raise FormulaError("A set condition needs a formula or a field (by)", 0)


def _set_top(top: Any):
    """(aggregate formula, 'desc'|'asc', N text) for a Top/Bottom N set: {"n"|"nParam", "by": {"field","agg"}, "direction"}."""
    if not isinstance(top, dict) or not top:
        return None
    by = top.get("by") or {}
    if not isinstance(by, dict) or not by.get("field"):
        raise FormulaError("A top set needs by.field", 0)
    agg = str(by.get("agg") or "SUM").upper()
    direction = "asc" if str(top.get("direction", "top")).lower() in ("bottom", "asc") else "desc"
    if top.get("nParam"):
        n = "[Parameters]." + _field_ref(top["nParam"])
    elif top.get("n") is not None:
        n = str(int(top["n"]))
    else:
        raise FormulaError("A top set needs n or nParam", 0)
    return "%s(%s)" % (agg, _field_ref(by["field"])), direction, n


def _in_out(inside: str, exclude: Any) -> str:
    member_result, other_result = ("FALSE", "TRUE") if exclude else ("TRUE", "FALSE")
    return f"IF {inside} THEN {member_result} ELSE {other_result} END"


def _balanced_or_text(clauses: list) -> str:
    """OR the clauses as a balanced, fully parenthesised text, so parsing it back never recurses once per clause."""
    if len(clauses) == 1:
        return clauses[0]
    middle = len(clauses) // 2
    return "(" + _balanced_or_text(clauses[:middle]) + " OR " + _balanced_or_text(clauses[middle:]) + ")"


def _tuple_set(set_spec: dict) -> str:
    """A combined-field set {"name", "fields": [...], "tuples": [[...], ...], "exclude"?}: In when the row's combination of
    members is one of the tuples (NULL matches NULL); the same NULL-safe OR of ANDs as the tuples filter."""
    fields = set_spec.get("fields")
    if not isinstance(fields, (list, tuple)) or not fields:
        raise FormulaError("A combined-field set needs a non-empty fields list", 0)
    rows = set_spec.get("tuples") or []
    if isinstance(rows, (str, bytes)) or not isinstance(rows, (list, tuple)):
        raise FormulaError("A combined-field set's tuples must be a list", 0)
    refs = [_field_ref(f) for f in fields]
    seen, clauses = set(), []
    for row in rows:
        if isinstance(row, (str, bytes)) or not isinstance(row, (list, tuple)) or len(row) != len(refs):
            raise FormulaError("Each tuple must list one value per field ({} values)".format(len(refs)), 0)
        key = tuple(repr(v) for v in row)
        if key in seen:
            continue
        seen.add(key)
        parts = [("ISNULL(%s)" % ref) if value is None else ("(%s = %s AND NOT ISNULL(%s))" % (ref, _literal(value), ref))
                 for ref, value in zip(refs, row)]
        clauses.append("(" + " AND ".join(parts) + ")")
    inside = _balanced_or_text(clauses) if clauses else "FALSE"
    return _in_out(inside, set_spec.get("exclude", False))


def _combined_set(combine: Any, exclude: Any) -> str:
    """A set combined from other sets {"op": "union"|"intersect"|"except", "sets": [A, B, ...]} (a set is a boolean here):
    union = A OR B, intersect = A AND B, except = A AND NOT B AND NOT C ..."""
    if not isinstance(combine, dict):
        raise FormulaError("A combined set needs {op, sets}", 0)
    op = str(combine.get("op") or "union").strip().lower()
    names = combine.get("sets")
    if op not in ("union", "intersect", "except") or not isinstance(names, (list, tuple)) or len(names) < 2:
        raise FormulaError("A combined set needs op union, intersect or except and at least two sets", 0)
    refs = [_field_ref(n) for n in names]
    if op == "union":
        inside = " OR ".join(refs)
    elif op == "intersect":
        inside = " AND ".join(refs)
    else:
        inside = refs[0] + "".join(" AND NOT " + r for r in refs[1:])
    return _in_out("(" + inside + ")", exclude)


def ds_field_formulas(
    ds: dict, taken: Iterable[str]
) -> Tuple[Dict[str, str], Set[str]]:
    """Translate a data source's groups, sets and bins into formulas.

    Names are checked against ``taken`` and against fields generated earlier,
    without regard to case. The second return value contains the names of all
    generated set fields.
    """
    formulas: Dict[str, str] = {}
    set_names: Set[str] = set()
    seen = {name.casefold() for name in taken}

    def reserve(name: str) -> None:
        key = name.casefold()
        if key in seen:
            raise FormulaError(f"Duplicate field name [{name}]")
        seen.add(key)

    for group in ds.get("groups") or []:
        name = group["name"]
        reserve(name)
        field = _field_ref(group["field"])
        clauses = []
        for label, values in (group.get("members") or {}).items():
            for value in values:
                clauses.append(
                    f"WHEN {_literal(value)} THEN {_literal(label)}"
                )
        fallback = "'Other'" if group.get("includeOther", False) else field
        parts = [f"IF ISNULL({field}) THEN NULL ELSE CASE {field}"]
        parts.extend(clauses)
        parts.append(f"ELSE {fallback} END END")
        formulas[name] = " ".join(parts)

    for set_spec in ds.get("sets") or []:
        name = set_spec["name"]
        reserve(name)
        if set_spec.get("combine"):
            formulas[name] = _combined_set(set_spec["combine"], set_spec.get("exclude", False))
            set_names.add(name)
            continue
        if set_spec.get("fields") is not None:
            formulas[name] = _tuple_set(set_spec)
            set_names.add(name)
            continue
        field = _field_ref(set_spec["field"])
        members = ", ".join(
            _literal(value) for value in (set_spec.get("members") or [])
        )
        if set_spec.get("exclude", False):
            member_result, other_result = "FALSE", "TRUE"
        else:
            member_result, other_result = "TRUE", "FALSE"
        condition = _set_condition(set_spec.get("condition"))
        top = _set_top(set_spec.get("top"))
        computed = bool(condition or top)
        if top:
            # Top / Bottom N: the member's rank among all members by agg(by) over the data source (FIXED level), ties broken by the member
            formulas[name] = (
                f"IF {{FIXED {field} : CHARTLANE_MEMBER_RANK({top[0]}, '{top[1]}', {field})}} <= {top[2]} "
                f"THEN {member_result} ELSE {other_result} END"
            )
        elif condition:
            # a set "by condition": the aggregate test runs at the set's dimension level over the data source (after
            # data source / context filters, before dimension filters) = a FIXED level of detail; NULL counts as out
            test = "{FIXED %s : %s}" % (field, condition)
            formulas[name] = (
                f"IF {test} THEN {member_result} ELSE {other_result} END"
            )
        else:
            formulas[name] = (
                f"IF {field} IN ({members}) THEN {member_result} "
                f"ELSE {other_result} END"
            )
        # every set, member or computed (condition, top N), shows In / Out as a dimension pill and in a filter card (Tableau's
        # display) and is a boolean inside formulas
        set_names.add(name)

    for bin_spec in ds.get("bins") or []:
        name = bin_spec["name"]
        reserve(name)
        field = _field_ref(bin_spec["field"])
        size_param = bin_spec.get("sizeParam")
        if size_param is not None:
            size = "[Parameters]." + _field_ref(size_param)
        else:
            size = _literal(bin_spec["size"])
        peg = bin_spec.get("peg", 0)
        if peg:
            peg_literal = _literal(peg)
            formulas[name] = (
                f"FLOOR(({field} - {peg_literal}) / {size}) * {size} "
                f"+ {peg_literal}"
            )
        else:
            formulas[name] = f"FLOOR({field} / {size}) * {size}"

    return formulas, set_names
