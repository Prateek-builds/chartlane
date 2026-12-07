# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools" / "reference_workbook"))
from values import parse_value, read_view_csv


def test_parse_value_rules():
    for raw in ("", " Null ", "%NULL%", "null"):
        assert parse_value(raw) is None

    assert parse_value("1,234.5") == 1234.5
    integer = parse_value("1,234", "integer")
    assert integer == 1234 and type(integer) is int
    assert parse_value("7") == 7 and type(parse_value("7")) is int
    assert parse_value("7.5") == 7.5
    assert parse_value("7", "real") == 7.0

    assert parse_value("true") is True
    assert parse_value("True") is True
    assert parse_value("TRUE") is True
    assert parse_value("false") is False
    assert parse_value("False") is False

    date = dt.date(2024, 2, 3)
    moment = dt.datetime(2024, 2, 3, 16, 4, 5)
    assert parse_value("2/3/2024", "date") == date
    assert parse_value("2024-02-03", "date") == date
    assert parse_value("2/3/2024 4:04:05 PM", "datetime") == moment
    assert parse_value("2/3/2024 16:04:05", "datetime") == moment
    assert parse_value("2024-02-03 16:04:05", "datetime") == moment
    assert parse_value("2024-02-03T16:04:05", "datetime") == moment

    assert parse_value("2024-02-03") == date
    assert parse_value("2024-02-03T16:04:05") == moment
    assert parse_value("2/3/2024") == "2/3/2024"
    assert parse_value("hello ") == "hello"
    assert parse_value(" hello") == " hello"
    assert parse_value("12 ", "string") == "12"
    assert parse_value("*") == "*"
    assert parse_value("*", "integer") == "*"


def test_read_view_csv_bom_null_and_delimiters(tmp_path):
    path = tmp_path / "c1.csv"
    path.write_bytes(
        b"\xef\xbb\xbfK,Calculation_9\n2,Null\n1,3.5\nNull,4\n"
    )
    assert read_view_csv(path, ["K"], "real") == [
        (1, 3.5),
        (2, None),
        (None, 4.0),
    ]

    tabbed = tmp_path / "c2.csv"
    tabbed.write_text("K\tc2\n10\t2\n2\t1\n", encoding="utf-8")
    assert read_view_csv(tabbed, ["K"], "integer") == [(2, 1), (10, 2)]
