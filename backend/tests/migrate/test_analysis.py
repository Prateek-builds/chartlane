# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from pathlib import Path

from chartlane.migrate.analysis import analyze
from chartlane.migrate.inventory import collect_inventory


def run(tableau, tmp_path, **kw):
    inv = collect_inventory(tableau, with_permissions=False)
    return inv, analyze(tableau, inv, str(tmp_path), **kw)


def test_every_workbook_and_datasource_gets_an_entry_with_colour(tableau, tmp_path):
    inv, a = run(tableau, tmp_path)
    assert set(a["workbooks"]) == {"w%d" % i for i in range(1, 9)} and set(a["datasources"]) == {"d1", "d2"}
    st = {k: v["status"] for k, v in a["workbooks"].items()}
    assert st == {"w1": "amber", "w2": "amber", "w3": "green", "w4": "red", "w5": "amber", "w6": "amber", "w7": "green", "w8": "red"}
    assert a["datasources"]["d1"]["status"] == "green" and a["datasources"]["d2"]["status"] == "red"


def test_entry_shape_codes_and_files(tableau, tmp_path):
    _, a = run(tableau, tmp_path)
    e = a["workbooks"]["w4"]
    assert set(e) == {"id", "name", "status", "counts", "codes", "chartlanePath", "reportPath", "error"} and e["error"] is None
    assert e["name"] == "Relationships" and "connection_unsupported" in e["codes"] and e["counts"]["red"] >= 1
    assert e["codes"] == sorted(set(e["codes"]))
    wb = json.loads(Path(e["chartlanePath"]).read_text())
    assert wb["chartlane"] == "0.1" and Path(e["reportPath"]).exists()
    assert e["chartlanePath"].endswith("workbooks/w4/workbook.chartlane.json")
    assert json.loads(Path(a["datasources"]["d1"]["chartlanePath"]).read_text())["datasources"][0]["relation"]["type"] == "custom_sql"


def test_extract_not_downloaded_is_amber_not_red(tableau, tmp_path):
    _, a = run(tableau, tmp_path)
    assert "extract_file_missing" in a["workbooks"]["w6"]["codes"] and a["workbooks"]["w6"]["status"] == "amber"
    assert a["datasources"]["d2"]["codes"] == ["connection_unsupported"]


def test_unreadable_file_is_red_with_error_and_no_paths(tableau, tmp_path):
    _, a = run(tableau, tmp_path)
    e = a["workbooks"]["w8"]
    assert e["status"] == "red" and e["error"] and e["chartlanePath"] is None and e["reportPath"] is None and e["counts"] == {"green": 0, "amber": 0, "red": 0}


def test_include_extracts_flag_reaches_the_server_and_progress_is_called(tableau, tmp_path, fake):
    seen = []
    run(tableau, tmp_path, include_extracts=True, progress=lambda k, i, s: seen.append((k, i, s)))
    q = [q for m, p, q in fake.state.requests if p.endswith("/content")]
    assert q and all(x["includeExtract"].lower() == "true" for x in q)
    assert ("workbook", "w3", "green") in seen and ("datasource", "d2", "red") in seen and len(seen) == 10


def test_download_failure_is_red_not_a_crash(tableau, tmp_path, monkeypatch):
    from chartlane.migrate.tableau_rest import TableauError
    orig = tableau.download_workbook

    def boom(wid, include_extract=False):
        if wid == "w3":
            raise TableauError(500, "server exploded")
        return orig(wid, include_extract)
    monkeypatch.setattr(tableau, "download_workbook", boom)
    _, a = run(tableau, tmp_path)
    assert a["workbooks"]["w3"]["status"] == "red" and "server exploded" in a["workbooks"]["w3"]["error"]


def test_parallel_analysis_equals_sequential(tableau, tmp_path):
    inv = collect_inventory(tableau, with_permissions=False)
    seq = analyze(tableau, inv, str(tmp_path / "seq"))
    seen = []
    par = analyze(tableau, inv, str(tmp_path / "par"), workers=4, progress=lambda k, i, s: seen.append((k, i, s)))
    strip = lambda a: {k: {i: {f: v for f, v in e.items() if f not in ("chartlanePath", "reportPath")} for i, e in d.items()} for k, d in a.items()}  # noqa: E731
    assert strip(seq) == strip(par)
    assert len(seen) == 10 and all(par["workbooks"][i]["chartlanePath"].startswith(str(tmp_path / "par")) for i in par["workbooks"] if par["workbooks"][i]["chartlanePath"])
    assert list(par["workbooks"]) == list(seq["workbooks"])             # same order as the inventory
