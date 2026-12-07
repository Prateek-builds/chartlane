# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pathlib
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))

from tools.reference_workbook.twb import build_twb


def test_build_twb_row_view_and_table_calc():
    items = [
        {"case": "row.calc", "sheet": "Row & details", "formula": "[N] + [Offset]",
         "helpers": {"Offset": "1"}, "params": {"Scale": ("real", 1.25)},
         "dims": ["ID"], "cols": [], "ftype": "integer", "compute": None, "filters": []},
        {"case": "view.calc", "sheet": "View",
         "formula": 'IF [K] = "A" THEN "<A&B>" ELSE "z" END',
         "helpers": {}, "params": {}, "dims": ["K"], "cols": ["Cat"], "ftype": "string",
         "compute": None,
         "filters": [{"kind": "categorical", "field": {"field": "Grp"},
                      "values": ["g1", "g&2"], "context": True}]},
        {"case": "table.calc", "sheet": "Table", "formula": "RUNNING_SUM(SUM([N]))",
         "helpers": {}, "params": {}, "dims": ["K"], "cols": [], "ftype": "real",
         "compute": {"computeUsing": "fields", "fields": ["K"]}, "filters": []},
    ]

    xml_text = build_twb(items, "csv/ref_facts.csv")
    root = ET.fromstring(xml_text)
    assert root.tag == "workbook"
    assert root.attrib["version"] == "18.1"
    assert root.find(".//connection").attrib == {
        "class": "textscan", "filename": "csv/ref_facts.csv"}

    sheets = root.findall("./worksheets/worksheet")
    assert [sheet.attrib["name"] for sheet in sheets] == [item["sheet"] for item in items]
    columns = root.findall(".//datasource[@name='ref_facts']/column")
    by_caption = {column.get("caption"): column for column in columns}
    for item in items:
        calculation = by_caption[item["case"]].find("calculation")
        assert calculation.attrib == {"class": "tableau", "formula": item["formula"]}
    assert by_caption["Offset"].find("calculation").attrib["formula"] == "1"

    assert sheets[0].find(".//encodings/text").attrib["column"].endswith(":qk]")
    assert sheets[1].find(".//encodings/text").attrib["column"].endswith(":nk]")
    assert sheets[1].find("table/rows").text == "[ref_facts].[none:K:nk]"
    assert sheets[1].find("table/cols").text == "[ref_facts].[none:Cat:nk]"
    table_calc = sheets[2].find(".//table-calc")
    assert table_calc.attrib == {
        "ordering-type": "Field", "ordering-field": "[ref_facts].[none:K:nk]"}
    assert by_caption["table.calc"].attrib["default-format"] == "n#,##0.000000000000"

    filter_node = sheets[1].find("table/filter")
    assert filter_node.attrib["context"] == "true"
    members = filter_node.findall("groupfilter")
    assert [member.attrib["member"] for member in members] == ["g1", "g&2"]
    parameter = root.find(".//datasource[@name='Parameters']/column")
    assert parameter.attrib["caption"] == "Scale"
    assert parameter.attrib["name"] == "[Parameter 1]"
    assert parameter.attrib["value"] == "1.25"
