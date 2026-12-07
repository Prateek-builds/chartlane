# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Apply Measure Names filters before compiling a sheet."""

from .errors import FormulaError


def is_measure_names(name) -> bool:
    """Return whether *name* denotes the Measure Names pseudo field."""
    if not isinstance(name, str):
        return False
    normalized = name.strip().casefold()
    if normalized.startswith(":"):
        normalized = normalized[1:].strip()
    return normalized == "measure names"


def _is_measure_pseudo(field) -> bool:
    """Measure Values cards can contain placeholders that are not measures."""
    return (
        isinstance(field, str)
        and field.strip().casefold().startswith(":measure")
    )


def _as_list(values):
    """Normalize a filter value collection without splitting a string into characters."""
    if isinstance(values, str):
        return [values]
    try:
        return list(values)
    except TypeError:
        return [values]


def prefilter_measure_names(
    workbook,
    sheet,
    selection,
    engine,
    parameter_values=None,
    viewer=None,
):
    """Remove unselected Measure Values pills and consume Measure Names filters.

    The returned ``keep_nothing`` flag distinguishes an empty selection from a
    sheet which had no measure pills to begin with.  In the former case the
    original card is retained so the caller can still make a valid plan before
    returning an empty result.
    """
    original_selection = selection
    measure_filters = []
    rest = []

    for flt in list(sheet.get("filters") or []):
        field = flt.get("field") if isinstance(flt, dict) else None
        if isinstance(field, dict) and is_measure_names(field.get("field")):
            measure_filters.append(flt)
        else:
            rest.append(flt)

    selection_map = selection if isinstance(selection, dict) else {}
    for key, values in selection_map.items():
        if is_measure_names(key):
            measure_filters.append(
                {
                    "kind": "categorical",
                    "values": None if values is None else _as_list(values),
                    "exclude": False,
                }
            )

    if not measure_filters:
        return sheet, original_selection, False

    for flt in measure_filters:
        kind = str(flt.get("kind") or "categorical").lower()
        if kind != "categorical":
            raise FormulaError(
                "Measure Names supports categorical filters only", 0
            )

    cleaned_selection = {
        key: value
        for key, value in selection_map.items()
        if not is_measure_names(key)
    }

    # Imported lazily: sheet compilation imports this helper before its model.
    from .sheet_model import _shelf_pills, make_ctx

    has_measure_names = any(
        isinstance(pill, dict) and is_measure_names(pill.get("field"))
        for _, pill in _shelf_pills(sheet)
    )
    if not has_measure_names:
        return dict(sheet, filters=rest), cleaned_selection, False

    original_values = sheet.get("measureValues")
    candidates = []
    for pill in original_values or []:
        if pill is None or not isinstance(pill, dict):
            continue
        if _is_measure_pseudo(pill.get("field")):
            continue
        candidates.append(pill)

    labelled = []
    if candidates:
        from .pills import build_pill

        ctx = make_ctx(workbook, sheet, engine, parameter_values, viewer)
        for pill in candidates:
            try:
                label = build_pill(pill, "measure_values", ctx).name
            except Exception:
                label = str(pill.get("field"))
            labelled.append((pill, label))

    # None denotes an unrestricted rule.  Other rules contain the normalized
    # member set and whether membership should be inverted.
    rules = []
    for flt in measure_filters:
        if (
            flt.get("all")
            or flt.get("mode") == "all"
            or flt.get("values") is None
        ):
            rules.append(None)
            continue
        values = {str(value) for value in _as_list(flt.get("values"))}
        rules.append((values, bool(flt.get("exclude"))))

    def keeps(label):
        for rule in rules:
            if rule is None:
                continue
            values, exclude = rule
            if exclude:
                if label in values:
                    return False
            elif label not in values:
                return False
        return True

    kept = [pill for pill, label in labelled if keeps(label)]
    keep_nothing = bool(labelled) and not kept
    output_values = original_values if keep_nothing else kept
    return (
        dict(sheet, filters=rest, measureValues=output_values),
        cleaned_selection,
        keep_nothing,
    )
