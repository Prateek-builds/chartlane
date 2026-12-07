#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Build the packaged synthetic files (extract_sales.twbx, shared_source.tdsx) from the plain XML next to this script.
Needs tableauhyperapi for the real .hyper file (falls back to a placeholder when it is missing). Run: python3 build_packages.py"""
import base64, os, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def make_hyper(path):
    from tableauhyperapi import (HyperProcess, Telemetry, Connection, CreateMode, TableDefinition, SqlType, TableName, Inserter)
    if os.path.exists(path):
        os.remove(path)
    with HyperProcess(Telemetry.DO_NOT_SEND_USAGE_DATA_TO_TABLEAU) as hp:
        with Connection(hp.endpoint, str(path), CreateMode.CREATE_AND_REPLACE) as c:
            c.catalog.create_schema("Extract")
            t = TableDefinition(TableName("Extract", "Extract"), [TableDefinition.Column("Region", SqlType.text()),
                                                                  TableDefinition.Column("Sales", SqlType.double())])
            c.catalog.create_table(t)
            with Inserter(c, t) as ins:
                ins.add_rows([("East", 100.0), ("West", 250.5), ("North", 75.25)])
                ins.execute()


def main():
    tmp = HERE / "_sales_extract.hyper"
    try:
        make_hyper(tmp); hyper = tmp.read_bytes(); tmp.unlink()
    except Exception as e:  # no Hyper API on this platform: the importer must then report amber hyper_unavailable
        print("hyper api unavailable:", e); hyper = b"HyPe-placeholder"
    with zipfile.ZipFile(HERE / "extract_sales.twbx", "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("extract_sales.twb", (HERE / "extract_sales.twb").read_text())
        z.writestr("Data/Extracts/sales_extract.hyper", hyper)
        z.writestr("Image/logo.png", PNG)
    with zipfile.ZipFile(HERE / "extract_exasol_origin.twbx", "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("extract_exasol_origin.twb", (HERE / "extract_exasol_origin.twb").read_text())
        z.writestr("Data/Extracts/orders.hyper", hyper)
    with zipfile.ZipFile(HERE / "shared_source.tdsx", "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("shared_source.tds", (HERE / "shared_source.tds").read_text())
    print("built extract_sales.twbx and shared_source.tdsx")


if __name__ == "__main__":
    main()
