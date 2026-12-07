# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference-line calculations over a compiled sheet result."""


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _percentile(values, percentile):
    if not values:
        return None
    ordered = sorted(values)
    rank = (len(ordered) - 1) * percentile / 100.0
    low = int(rank)
    high = min(low + 1, len(ordered) - 1)
    fraction = rank - low
    return ordered[low] + (ordered[high] - ordered[low]) * fraction


def _number(raw, params, what):
    """A number, or {"param": name} read from the parameters."""
    if isinstance(raw, dict):
        name = raw.get("param")
        if name not in params:
            raise ValueError("unknown parameter: %s" % name)
        raw = params[name]
    if not _is_number(raw):
        raise ValueError("%s must be a number" % what)
    return raw


def _evaluate(spec, values, params, values_of=None):
    """One reference value. ``values_of(spec)`` gives the values a statistic is taken over: the line's own measure by
    default, or another measure when the spec names one in "field". Percent of target:
    {"formula": "PERCENT", "percent": 60, "of": <spec>} = 60% of that spec's value (default of: AVERAGE)."""
    if not isinstance(spec, dict):
        raise ValueError("formula specification must be an object")
    formula = spec.get("formula")
    if not isinstance(formula, str):
        raise ValueError("missing formula")
    formula = formula.strip().upper()
    if values_of is not None and isinstance(spec.get("field"), dict):
        values = values_of(spec)
    if formula == "PERCENT":
        percent = _number(spec.get("percent"), params, "percent")
        target = spec.get("of") or {"formula": "AVERAGE"}
        if not isinstance(target, dict):
            raise ValueError("percent 'of' must be a formula specification")
        if isinstance(target, dict) and target.get("formula", "").strip().upper() == "PERCENT":
            raise ValueError("percent of a percent is not supported")
        if "field" in spec and "field" not in target:
            target = dict(target, field=spec["field"])    # {"formula":"PERCENT","field":Target,"of":{"formula":"MAX"}}
        base = _evaluate(target, values, params, values_of)
        return None if base is None else base * percent / 100.0
    if formula == "CONSTANT":
        constant = spec.get("constant")
        if isinstance(constant, dict):
            name = constant.get("param")
            if name not in params:
                raise ValueError("unknown parameter: %s" % name)
            constant = params[name]
        return constant if _is_number(constant) else None
    if formula.startswith("PERCENTILE:"):
        try:
            percentile = float(formula.split(":", 1)[1])
        except ValueError:
            raise ValueError("invalid percentile") from None
        if not 0 <= percentile <= 100:
            raise ValueError("percentile must be between 0 and 100")
        return _percentile(values, percentile)
    if formula not in ("AVERAGE", "MEDIAN", "MIN", "MAX", "SUM", "TOTAL"):
        raise ValueError("unknown formula: %s" % formula)
    if not values:
        return None
    if formula == "AVERAGE":
        return sum(values) / len(values)
    if formula == "MEDIAN":
        return _percentile(values, 50)
    if formula == "MIN":
        return min(values)
    if formula == "MAX":
        return max(values)
    return sum(values)


def _measure(line, columns):
    pill = line.get("field")
    for index, column in enumerate(columns):
        if column.get("role") != "measure":
            continue
        if pill is None:
            if column.get("shelf") == line["axis"]:
                return index, column
        elif (
            isinstance(pill, dict)
            and column.get("field") == pill.get("field")
            and column.get("agg") == pill.get("agg")
        ):
            return index, column
    raise ValueError("measure not found")


def _groups(scope, axis, measure_shelf, measure_index, columns, rows):
    if scope == "cell":
        result = []
        for index, row in enumerate(rows):
            value = row[measure_index]
            result.append(({"row": index}, [value] if _is_number(value) else []))
        return result
    if scope == "table":
        values = [row[measure_index] for row in rows if _is_number(row[measure_index])]
        return [({"pane": {}}, values)]
    shelf = measure_shelf if measure_shelf in ("rows", "columns") else axis
    opposite_shelf = "columns" if shelf == "rows" else "rows"
    dimensions = [
        i for i, column in enumerate(columns)
        if column.get("role") == "dimension" and column.get("discrete")
        and column.get("shelf") in ("rows", "columns")
    ]
    opposite = [i for i in dimensions if columns[i].get("shelf") == opposite_shelf]
    if opposite:
        dimensions.remove(opposite[-1])
    groups, panes = {}, {}
    for row in rows:
        key = tuple(row[i] for i in dimensions)
        if key not in groups:
            groups[key] = []
            panes[key] = {"pane": {columns[i].get("name"): row[i] for i in dimensions}}
        value = row[measure_index]
        if _is_number(value):
            groups[key].append(value)
    return [(panes[key], values) for key, values in groups.items()]


def compute_reference_lines(lines, columns, rows, params=None) -> list:
    if not lines:
        return []
    if not isinstance(lines, (list, tuple)):
        return [{"id": None, "error": "referenceLines must be a list"}]
    params = {} if params is None else params
    results = []
    for line in lines:
        line_id = line.get("id") if isinstance(line, dict) else None
        try:
            if not isinstance(line, dict):
                raise ValueError("reference line must be an object")
            axis, kind, scope = line.get("axis"), line.get("kind"), line.get("scope")
            if (axis not in ("rows", "columns") or kind not in ("line", "band", "distribution")
                    or scope not in ("table", "pane", "cell")):
                raise ValueError("invalid axis, kind or scope")
            measure_index, measure = _measure(line, columns)
            groups = _groups(scope, axis, measure.get("shelf"), measure_index, columns, rows)
            entries = []
            if kind == "distribution":
                percentiles = line.get("percentiles")
                if percentiles is None:
                    percentiles = [25, 50, 75]
                if not isinstance(percentiles, (list, tuple)):
                    raise ValueError("percentiles must be a list")
                for percentile in percentiles:
                    if not _is_number(percentile) or not 0 <= percentile <= 100:
                        raise ValueError("percentile must be between 0 and 100")
                for meta, values in groups:
                    entries.append({**meta, "values": [
                        {"percentile": p, "value": _percentile(values, p)}
                        for p in percentiles
                    ]})
            else:
                specs = [line]
                if kind == "band":
                    specs = [line.get("from") or {"formula": "MIN"},
                             line.get("to") or {"formula": "MAX"}]
                other_groups = {}

                def values_of_for(position):
                    def values_of(spec):
                        other_index, other = _measure({"field": spec["field"], "axis": axis}, columns)
                        if other_index not in other_groups:
                            other_groups[other_index] = _groups(scope, axis, other.get("shelf"), other_index, columns, rows)
                        return other_groups[other_index][position][1]
                    return values_of

                for spec in specs:
                    _evaluate(spec, [], params, lambda _spec: [])
                for position, (meta, values) in enumerate(groups):
                    entry = dict(meta)
                    values_of = values_of_for(position)
                    if kind == "line":
                        entry["value"] = _evaluate(line, values, params, values_of)
                    else:
                        entry["from"] = _evaluate(specs[0], values, params, values_of)
                        entry["to"] = _evaluate(specs[1], values, params, values_of)
                    entries.append(entry)
            label = line.get("label", "value")
            if label == "custom":
                label = line.get("labelText", "")
            results.append({"id": line_id, "axis": axis, "kind": kind, "scope": scope,
                            "label": label, "values": entries})
        except Exception as exc:
            results.append({"id": line_id, "error": str(exc) or "invalid reference line"})
    return results
