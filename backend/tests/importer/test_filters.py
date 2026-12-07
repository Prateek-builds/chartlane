# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from lxml import etree

from chartlane.importer.convert import build_context
from chartlane.importer.filters import measure_names_pills, parse_filter
from chartlane.importer.pills import collect_instances
from .conftest import codes, corpus_root, new_report, sheet_el

D = "federated.0r8n4e1"


def P(field, agg="NONE", discrete=True, date=None):
    return {"field": field, "agg": agg, "discrete": discrete, "date": date, "tableCalc": None, "alias": None}


def filters(sheet, file="retail_exasol.twb"):
    root = corpus_root(file)
    ws = sheet_el(root, sheet)
    ctx, inst, rep = build_context(root), collect_instances(ws), new_report(file)
    out = [parse_filter(f, ctx, inst, rep, sheet) for f in ws.iterfind("./table/view/filter")]
    return out, rep


def test_categorical_members_and_range():
    out, _ = filters("Sales by Category")
    assert out[0] == {"field": P("Region"), "kind": "categorical", "context": False, "values": ["East", "West"],
                      "exclude": False, "show": False}
    assert out[1] == {"field": P("Sales", "SUM", False), "kind": "range", "context": False, "min": 1000, "max": 500000,
                      "show": False}


def test_relative_date_and_context_except():
    out, _ = filters("Monthly Trend")
    assert out[0] == {"field": P("Order Date", "NONE", False), "kind": "relative_date", "context": False,
                      "relative": {"unit": "month", "last": 12, "next": 0, "anchor": "today", "includeCurrent": True}, "show": False}
    assert out[1]["kind"] == "categorical" and out[1]["context"] is True
    assert out[1]["exclude"] is True and out[1]["values"] == ["North"]


def test_top_n_by_parameter_and_context_member():
    out, _ = filters("Top Customers")
    assert out[0] == {"field": P("Customer Name"), "kind": "top", "context": False, "show": False,
                      "top": {"nParam": "Top N", "by": P("Sales", "SUM", False), "direction": "top"}}
    assert out[1]["context"] is True and out[1]["values"] == ["East"] and out[1]["exclude"] is False


def test_measure_names_filter_is_not_a_filter_but_gives_measure_values():
    root = corpus_root("retail_exasol.twb")
    ws = sheet_el(root, "Crosstab")
    ctx, inst, rep = build_context(root), collect_instances(ws), new_report()
    f = ws.find("./table/view/filter")
    assert parse_filter(f, ctx, inst, rep, "Crosstab") is None
    assert "measure_names_filter" in codes(rep, "green")
    assert measure_names_pills(f, ctx, inst, rep, "Crosstab") == [P("Sales", "SUM", False), P("Profit", "SUM", False),
                                                                  P("Profit Ratio", "NONE", False)]


def test_future_window_maps_to_next_and_complex_top_expression_is_red():
    out, rep = filters("Trend and Forecast", "unsupported_features.twb")
    assert out[0]["kind"] == "relative_date" and out[1] is None
    assert out[0]["relative"] == {"unit": "day", "last": 1, "next": 6, "anchor": "today", "includeCurrent": True}
    assert codes(rep, "red") == ["topn_expression"]


def test_relative_window_arithmetic():
    ctx = {"field_names": {"d": {"Day": "Day"}}, "params": {}, "ds_ids": {"d": "ds_d"}}
    for first, last, want in ((-11, 0, (12, 0, True)), (-12, -1, (12, 0, False)), (1, 6, (0, 6, False)), (-2, 2, (3, 2, True)),
                              (0, 0, (1, 0, True))):
        ws = etree.fromstring("<worksheet name='W'><table><view><datasource-dependencies datasource='d'>"
                              "<column-instance column='[Day]' derivation='None' name='[none:Day:qk]' type='quantitative'/>"
                              "</datasource-dependencies><filter class='relative-date' column='[d].[none:Day:qk]' first-period='%d' "
                              "last-period='%d' period-type='week'/></view></table></worksheet>" % (first, last))
        f = parse_filter(ws.find("./table/view/filter"), ctx, collect_instances(ws), new_report(), "W")
        assert f["relative"] == {"unit": "week", "last": want[0], "next": want[1], "anchor": "today", "includeCurrent": want[2]}


def test_literal_top_n_bottom_and_condition_dates_and_numbers():
    xml = """<worksheet name='W'><table><view>
      <datasource-dependencies datasource='d'>
        <column-instance column='[Region]' derivation='None' name='[none:Region:nk]' type='nominal'/>
        <column-instance column='[Day]' derivation='None' name='[none:Day:ok]' type='ordinal'/>
        <column-instance column='[Amt]' derivation='Sum' name='[sum:Amt:qk]' type='quantitative'/>
        <column-instance column='[Yr]' derivation='Year' name='[yr:Yr:ok]' type='ordinal'/>
      </datasource-dependencies>
      <filter class='categorical' column='[d].[none:Region:nk]'>
        <groupfilter count='3' end='bottom' function='end' units='records'>
          <groupfilter direction='ASC' expression='AVG([Amt])' function='order'><groupfilter function='level-members' level='[none:Region:nk]'/></groupfilter>
        </groupfilter></filter>
      <filter class='categorical' column='[d].[none:Region:nk]'>
        <groupfilter function='filter' expression='SUM([Amt]) &gt; 100'/></filter>
      <filter class='quantitative' column='[d].[none:Day:ok]'><min>#2024-01-01 00:00:00#</min><max>#2024-03-31 00:00:00#</max></filter>
      <filter class='categorical' column='[d].[yr:Yr:ok]'>
        <groupfilter function='union'><groupfilter function='member' level='[yr:Yr:ok]' member='2023'/>
        <groupfilter function='member' level='[yr:Yr:ok]' member='#2024-01-01#'/></groupfilter></filter>
      <filter class='categorical' column='[d].[none:Region:nk]'><groupfilter function='level-members' level='[none:Region:nk]'/></filter>
    </view></table></worksheet>"""
    ws = etree.fromstring(xml)
    ctx = {"field_names": {"d": {"Region": "Region", "Day": "Day", "Amt": "Amt", "Yr": "Yr"}}, "params": {}, "ds_ids": {"d": "ds_d"}}
    inst, rep = collect_instances(ws), new_report()
    out = [parse_filter(f, ctx, inst, rep, "W") for f in ws.iterfind("./table/view/filter")]
    assert out[0]["top"] == {"n": 3, "by": P("Amt", "AVG", False), "direction": "bottom"}
    assert out[1]["kind"] == "condition" and out[1]["condition"] == "SUM([Amt]) > 100"
    assert out[2]["kind"] == "range" and (out[2]["min"], out[2]["max"]) == ("2024-01-01", "2024-03-31")
    assert out[3]["values"] == [2023, "2024-01-01"]
    assert out[4]["kind"] == "categorical" and out[4]["exclude"] is True and out[4]["values"] == []
