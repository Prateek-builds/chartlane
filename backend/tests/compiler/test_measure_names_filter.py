# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Oracle tests: a categorical filter on Measure Names keeps only the Measure Values columns whose label is in the filter (X19)."""
import pytest

from chartlane.compiler.sheet import compile_sheet

from .test_sheet import calc, field_index, measure, pill, sheet, workbook


def mn_filter(values=None, exclude=False, field="Measure Names", **extra):
    flt = {"kind": "categorical", "field": {"field": field, "agg": "NONE", "discrete": True}, "exclude": exclude}
    if values is not None:
        flt["values"] = values
    flt.update(extra)
    return flt


def view(filters=None, mvs=None):
    return sheet(
        columns=[pill(":Measure Names")],
        rows=[pill("Category")],
        label=[pill(":Measure Values", discrete=False)],
        measure_values=mvs or [measure("Sales"), measure("Profit")],
        filters=filters or [],
    )


def run(engine, spec, wb=None, **kw):
    return compile_sheet(wb or workbook(), spec, engine=engine, **kw)


def pairs(result):
    names = field_index(result, ":Measure Names")
    values = field_index(result, ":Measure Values")
    cat = field_index(result, "Category")
    return {(row[cat], row[names]): row[values] for row in result["rows"]}


def test_include_keeps_only_the_listed_measures(engine):
    result = run(engine, view([mn_filter(["SUM(Profit)"])]))
    assert result["measureNames"] == ["SUM(Profit)"]
    got = pairs(result)
    assert set(name for _, name in got) == {"SUM(Profit)"}
    assert got[("Technology", "SUM(Profit)")] == pytest.approx(410.0)
    assert len(result["rows"]) == 3


def test_exclude_drops_the_listed_measures(engine):
    result = run(engine, view([mn_filter(["SUM(Profit)"], exclude=True)]))
    assert result["measureNames"] == ["SUM(Sales)"]
    assert pairs(result)[("Furniture", "SUM(Sales)")] == pytest.approx(570.0)
    assert len(result["rows"]) == 3


def test_all_keeps_every_measure(engine):
    unfiltered = run(engine, view())
    for flt in (mn_filter(None), mn_filter(["SUM(Profit)"], all=True), mn_filter(["SUM(Profit)"], mode="all")):
        result = run(engine, view([flt]))
        assert result["measureNames"] == ["SUM(Sales)", "SUM(Profit)"]
        assert pairs(result) == pairs(unfiltered)


def test_include_every_name_equals_no_filter(engine):
    result = run(engine, view([mn_filter(["SUM(Sales)", "SUM(Profit)"])]))
    assert pairs(result) == pairs(run(engine, view()))


def test_order_of_the_card_is_kept_not_the_order_of_the_filter(engine):
    result = run(engine, view([mn_filter(["SUM(Profit)", "SUM(Sales)"])]))
    assert result["measureNames"] == ["SUM(Sales)", "SUM(Profit)"]


def test_include_nothing_gives_an_empty_view(engine):
    result = run(engine, view([mn_filter([])]))
    assert result["rows"] == []
    assert result["measureNames"] == []


def test_exclude_everything_gives_an_empty_view(engine):
    result = run(engine, view([mn_filter(["SUM(Sales)", "SUM(Profit)"], exclude=True)]))
    assert result["rows"] == []


def test_unknown_label_is_ignored_for_include_and_exclude(engine):
    assert pairs(run(engine, view([mn_filter(["SUM(Sales)", "SUM(Nope)"])]))) == {
        k: v for k, v in pairs(run(engine, view())).items() if k[1] == "SUM(Sales)"}
    assert pairs(run(engine, view([mn_filter(["SUM(Nope)"], exclude=True)]))) == pairs(run(engine, view()))


def test_colon_spelling_of_the_field_works_too(engine):
    result = run(engine, view([mn_filter(["SUM(Sales)"], field=":Measure Names")]))
    assert result["measureNames"] == ["SUM(Sales)"]


def test_calculated_measure_label(engine):
    wb = workbook(calcs=[calc("Profit Ratio", "SUM([Profit]) / SUM([Sales])")])
    mvs = [measure("Sales"), measure("Profit Ratio", agg="NONE")]
    result = run(engine, view([mn_filter(["Profit Ratio"])], mvs), wb)
    assert result["measureNames"] == ["Profit Ratio"]
    assert pairs(result)[("Office", "Profit Ratio")] == pytest.approx(19.0 / 190.0)


def test_other_filters_still_apply_together(engine):
    flt = {"kind": "categorical", "field": pill("Category"), "values": ["Office"], "exclude": False}
    result = run(engine, view([mn_filter(["SUM(Sales)"]), flt]))
    assert pairs(result) == {("Office", "SUM(Sales)"): pytest.approx(190.0)}


def test_the_value_cards_totals_follow_the_kept_measures(engine):
    spec = view([mn_filter(["SUM(Sales)"])])
    spec["totals"] = {"grandRow": True, "grandColumn": False, "subtotals": False}
    result = run(engine, spec)
    assert all(len(row) == 1 for row in result["totals"]["grand"])      # only the kept measure is totalled


def test_dashboard_selection_on_measure_names(engine):
    result = run(engine, view(), selection={"Measure Names": ["SUM(Profit)"]})
    assert result["measureNames"] == ["SUM(Profit)"]


def test_filter_without_a_measure_values_view_is_ignored(engine):
    spec = sheet(columns=[pill("Category")], rows=[measure("Sales")], filters=[mn_filter(["SUM(Sales)"])])
    result = run(engine, spec)
    assert len(result["rows"]) == 3


def test_only_categorical_filters_are_allowed_on_measure_names(engine):
    bad = mn_filter(None)
    bad["kind"] = "range"
    with pytest.raises(Exception) as err:
        run(engine, view([bad]))
    assert "Measure Names" in str(err.value)
