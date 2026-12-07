# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M13f: the sort forms real Tableau files use (found in public Retail workbooks): computed-sort, shelf-sort-v2, manual-sort, default-sorts."""
from chartlane.importer.convert import import_bytes
from .conftest import corpus_bytes


def P(field, agg="NONE", discrete=True):
    return {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}


def imp():
    return import_bytes(corpus_bytes("sorts_real_forms.twb"), "s.twb")


def test_computed_sort_becomes_a_sort_by_measure():
    assert imp()["workbook"]["sheets"]["Computed"]["sort"] == [
        {"field": "status", "by": "field", "pill": P("amount", "SUM", False), "direction": "desc"}]


def test_shelf_sort_v2_becomes_a_sort_by_measure():
    assert imp()["workbook"]["sheets"]["Shelf"]["sort"] == [
        {"field": "status", "by": "field", "pill": P("amount", "SUM", False), "direction": "asc"}]


def test_manual_sort_keeps_the_order_without_the_all_marker():
    assert imp()["workbook"]["sheets"]["Manual"]["sort"] == [{"field": "status", "by": "manual", "direction": "asc", "order": ["P", "R"]}]


def test_default_sorts_of_the_datasource_are_reported_not_dropped_and_sheets_stay_green():
    res = imp()
    e = [x for x in res["report"]["entries"] if x.get("code") == "default_sort_not_mapped"]
    assert [(x["kind"], x["status"]) for x in e] == [("datasource", "amber")] and "orders (shop)" in e[0]["name"]
    assert not [x for x in res["report"]["entries"] if x["kind"] == "worksheet" and x["status"] != "green"]


def test_no_duplicate_when_a_sheet_has_both_forms():
    xml = corpus_bytes("sorts_real_forms.twb").replace(
        b"<aggregation value='true' />", b"<shelf-sorts><shelf-sort-v2 dimension-to-sort='[mysql.0z1y2x].[none:status:nk]' direction='DESC' measure-to-sort-by='[mysql.0z1y2x].[sum:amount:qk]' shelf='rows' /></shelf-sorts><aggregation value='true' />", 1)
    out = import_bytes(xml, "s.twb")["workbook"]["sheets"]["Computed"]["sort"]
    assert len(out) == 1 and out[0]["direction"] == "desc"


def test_sheet_without_any_datasource_falls_back_to_the_single_datasource_and_is_reported():
    """Real files have empty sheets (no fields): `<view><datasources/><aggregation/></view>` (pooja 'Sheet 6')."""
    import re
    xml = corpus_bytes("mysql_orders.twb").decode()
    xml = re.sub(r"<datasources><datasource caption='orders \(shop\)' name='mysql.0z1y2x' /></datasources>\s*<datasource-dependencies.*?</datasource-dependencies>",
                 "<datasources />", xml, flags=re.S)
    xml = xml.replace("<rows>[mysql.0z1y2x].[none:status:nk]</rows>", "<rows />").replace("<cols>[mysql.0z1y2x].[qr:created_at:ok]</cols>", "<cols />")
    res = import_bytes(xml.encode(), "empty.twb")
    sheet = res["workbook"]["sheets"]["Orders by Status"]
    assert sheet["datasource"] == "ds_orders_shop" and sheet["rows"] == [] and sheet["columns"] == []
    e = [x for x in res["report"]["entries"] if x.get("code") == "sheet_datasource_defaulted"]
    assert [(x["kind"], x["name"], x["status"]) for x in e] == [("worksheet", "Orders by Status", "amber")]


def _measure_names_color_workbook():
    xml = corpus_bytes("mysql_orders.twb").decode()
    xml = xml.replace("<column-instance column='[amount]' derivation='Sum' name='[sum:amount:qk]' pivot='key' type='quantitative' />",
                      "<column-instance column='[amount]' derivation='Sum' name='[sum:amount:qk]' pivot='key' type='quantitative' />"
                      "<column-instance column='[amount]' derivation='Avg' name='[avg:amount:qk]' pivot='key' type='quantitative' />")
    xml = xml.replace("<encodings><color column='[mysql.0z1y2x].[none:status:nk]' /><angle column='[mysql.0z1y2x].[sum:amount:qk]' /></encodings>",
                      "<encodings><color column='[mysql.0z1y2x].[none:status:nk]' /><color column='[mysql.0z1y2x].[:Measure Names]' /></encodings>")
    xml = xml.replace("<mark class='Pie' />", "<mark class='Bar' />")
    xml = xml.replace("<rows />", "<rows>[mysql.0z1y2x].[none:status:nk]</rows>")
    xml = xml.replace("<cols>[mysql.0z1y2x].[qr:created_at:ok]</cols>",
                      "<cols>([mysql.0z1y2x].[sum:amount:qk] + [mysql.0z1y2x].[avg:amount:qk])</cols>")
    return import_bytes(xml.encode(), "mn.twb")


def test_colour_by_measure_names_without_measure_names_on_a_shelf_is_dropped_and_reported():
    """Real Retail sheets colour by Category AND by Measure Names while the measures sit side by side on Columns. Keeping the second
    colour made the compiler fail with 'Measure Values plan has 2 columns but 0 names'."""
    res = _measure_names_color_workbook()
    sheet = res["workbook"]["sheets"]["Orders by Status"]
    assert sheet["marks"]["color"]["field"] == "status" and sheet["measureValues"] == []
    assert [p["agg"] for p in sheet["columns"]] == ["SUM", "AVG"]
    e = [x for x in res["report"]["entries"] if x.get("code") == "color_by_measure_names_dropped"]
    assert [(x["kind"], x["name"], x["status"]) for x in e] == [("worksheet", "Orders by Status", "amber")]


def test_that_sheet_compiles_and_runs():
    from chartlane.compiler.sheet import compile_sheet
    from .test_convert_synthetic import make_engine
    wb = _measure_names_color_workbook()["workbook"]
    out = compile_sheet(wb, wb["sheets"]["Orders by Status"], engine=make_engine(wb["datasources"][0]))
    assert out["rows"]


def test_mark_labels_without_a_text_encoding_label_the_measures_on_the_shelves():
    """Real Retail bars: `mark-labels-show` and no Text encoding = the bar value is printed at the bar end."""
    xml = corpus_bytes("sorts_real_forms.twb").decode().replace(
        "<panes><pane><view><breakdown value='auto' /></view><mark class='Bar' /></pane></panes>",
        "<panes><pane><view><breakdown value='auto' /></view><mark class='Bar' /><style><style-rule element='mark'>"
        "<format attr='mark-labels-show' value='true' /></style-rule></style></pane></panes>")
    s = import_bytes(xml.encode(), "l.twb")["workbook"]["sheets"]["Computed"]["marks"]
    assert s["labelOptions"] == {"show": True} and s["label"] == [P("amount", "SUM", False)]


def test_free_form_container_children_are_ordered_by_position_and_keep_their_geometry():
    """nautastro dashboard: a nested layout-basic holds a full-height left sheet and two stacked right sheets; stacking them in document
    order squeezed the first one."""
    xml = corpus_bytes("sorts_real_forms.twb").decode()
    zones = ("<dashboards><dashboard name='D'><size sizing-mode='fixed' minwidth='1000' minheight='800' maxwidth='1000' maxheight='800' /><zones>"
             "<zone h='100000' id='4' type-v2='layout-basic' w='100000' x='0' y='0'><zone h='100000' id='8' param='vert' type-v2='layout-flow' w='100000' x='0' y='0'>"
             "<zone h='100000' id='6' type-v2='layout-basic' w='100000' x='0' y='0'>"
             "<zone h='40000' id='3' name='Computed' w='50000' x='50000' y='0' />"
             "<zone h='100000' id='5' name='Shelf' w='50000' x='0' y='0' />"
             "<zone h='60000' id='23' name='Manual' w='50000' x='50000' y='40000' />"
             "</zone></zone></zone></zones></dashboard></dashboards>")
    xml = xml.replace("<windows", zones + "<windows", 1)
    z = {x["id"]: x for x in import_bytes(xml.encode(), "d.twb")["workbook"]["dashboards"]["D"]["zones"]}
    assert z["6"]["children"] == ["5", "3", "23"]                                   # by y, then x
    assert [(z[i]["floating"], z[i]["x"], z[i]["y"], z[i]["w"], z[i]["h"]) for i in ("5", "3", "23")] == [
        (True, 0, 0, 500, 800), (True, 500, 0, 500, 320), (True, 500, 320, 500, 480)]


def test_text_zones_keep_their_runs_with_formatting_and_title_zones_show_the_dashboard_name():
    xml = corpus_bytes("sorts_real_forms.twb").decode()
    zones = ("<dashboards><dashboard name='Sales Analysis'><size sizing-mode='automatic' /><zones>"
             "<zone h='100000' id='1' type-v2='layout-basic' w='100000' x='0' y='0'>"
             "<zone h='10000' id='2' type-v2='title' w='100000' x='0' y='0' />"
             "<zone h='10000' id='3' type-v2='text' w='100000' x='0' y='10000'><formatted-text>"
             "<run bold='true' fontcolor='#112233' fontname='Georgia' fontsize='24'>Big </run><run>plain</run></formatted-text></zone>"
             "</zone></zones></dashboard></dashboards>")
    z = {x["id"]: x for x in import_bytes(xml.replace("<windows", zones + "<windows", 1).encode(), "t.twb")["workbook"]["dashboards"]["Sales Analysis"]["zones"]}
    assert z["2"]["type"] == "text" and z["2"]["text"] == "Sales Analysis" and z["2"]["runs"] == [{"text": "Sales Analysis"}] and z["2"]["titleOfDashboard"] is True
    assert z["3"]["text"] == "Big plain"
    assert z["3"]["runs"] == [{"text": "Big ", "fontSize": 24, "bold": True, "color": "#112233", "fontName": "Georgia"}, {"text": "plain"}]
