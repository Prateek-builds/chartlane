# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.formatspec import parse_format


def test_currency_percent_number():
    assert parse_format('c"$"#,##0.00') == {"tableau": 'c"$"#,##0.00', "number": "currency", "decimals": 2}
    assert parse_format('c"$"#,##0;("$"#,##0)') == {"tableau": 'c"$"#,##0;("$"#,##0)', "number": "currency", "decimals": 0,
                                                    "negative": "parens"}
    assert parse_format("p0.0%") == {"tableau": "p0.0%", "number": "percent", "decimals": 1}
    assert parse_format("n#,##0") == {"tableau": "n#,##0", "number": "number", "decimals": 0}
    assert parse_format("#,##0.0") == {"tableau": "#,##0.0", "number": "number", "decimals": 1}


def test_dates_and_unknown_and_empty():
    assert parse_format("mmm yyyy") == {"tableau": "mmm yyyy", "number": "date", "date": "mmm yyyy"}
    assert parse_format("*m/d/yyyy") == {"tableau": "*m/d/yyyy", "number": "date", "date": "m/d/yyyy"}
    assert parse_format("weird{}") == {"tableau": "weird{}"}
    assert parse_format("") is None and parse_format(None) is None
