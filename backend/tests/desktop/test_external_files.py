# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import base64
import hashlib

import pytest

from chartlane.desktop.external_files import attach_external_files


@pytest.fixture(autouse=True)
def isolated_chartlane_home(tmp_path, monkeypatch):
    home = tmp_path / "chartlane-home"
    home.mkdir()
    monkeypatch.setenv("CHARTLANE_HOME", str(home))
    return home


def test_no_files_returns_an_unchanged_copy():
    content = {"title": "Workbook", "nested": {"values": [1, 2]}}

    result, warnings = attach_external_files(content, {})

    assert result == content
    assert result is not content
    assert result["nested"] is not content["nested"]
    assert "externalFiles" not in result
    assert warnings == []


def test_attaches_file_metadata_and_base64_in_given_order(tmp_path):
    first_payload = b"first file\x00\xff"
    second_payload = b"second"
    first = tmp_path / "first.bin"
    second = tmp_path / "second.txt"
    first.write_bytes(first_payload)
    second.write_bytes(second_payload)
    content = {"title": "Workbook"}

    result, warnings = attach_external_files(
        content,
        {"z-first.bin": str(first), "a-second.txt": str(second)},
    )

    assert warnings == []
    assert "externalFiles" not in content
    assert [entry["name"] for entry in result["externalFiles"]] == [
        "z-first.bin",
        "a-second.txt",
    ]

    first_entry, second_entry = result["externalFiles"]
    assert first_entry == {
        "name": "z-first.bin",
        "size": len(first_payload),
        "sha256": hashlib.sha256(first_payload).hexdigest(),
        "base64": base64.b64encode(first_payload).decode("ascii"),
    }
    assert base64.b64decode(second_entry["base64"]) == second_payload
    assert second_entry["size"] == len(second_payload)
    assert second_entry["sha256"] == hashlib.sha256(second_payload).hexdigest()


def test_limit_prefers_smaller_files_without_reordering_manifest(tmp_path):
    # Input-order packing would include the three-byte file and exhaust the
    # budget. Smaller-first packing must instead include the two-byte file.
    three_bytes = tmp_path / "three.bin"
    two_bytes = tmp_path / "two.bin"
    three_bytes.write_bytes(b"abc")
    two_bytes.write_bytes(b"de")

    result, warnings = attach_external_files(
        {},
        {"three.bin": str(three_bytes), "two.bin": str(two_bytes)},
        limit_bytes=3,
    )

    entries = result["externalFiles"]
    assert [entry["name"] for entry in entries] == ["three.bin", "two.bin"]
    assert set(entries[0]) == {"name", "size", "sha256"}
    assert entries[0]["size"] == 3
    assert entries[0]["sha256"] == hashlib.sha256(b"abc").hexdigest()
    assert entries[1]["base64"] == base64.b64encode(b"de").decode("ascii")
    assert warnings == ["three.bin is too large to include (0.0 MB)"]


def test_files_can_share_the_limit_and_empty_files_fit_a_zero_limit(tmp_path):
    empty = tmp_path / "empty.txt"
    empty.write_bytes(b"")

    result, warnings = attach_external_files(
        {}, {"empty.txt": str(empty)}, limit_bytes=0
    )

    assert warnings == []
    assert result["externalFiles"] == [
        {
            "name": "empty.txt",
            "size": 0,
            "sha256": hashlib.sha256(b"").hexdigest(),
            "base64": "",
        }
    ]


def test_missing_file_warns_without_blocking_other_files(tmp_path):
    present = tmp_path / "present.txt"
    present.write_bytes(b"available")
    missing = tmp_path / "missing.txt"

    result, warnings = attach_external_files(
        {"title": "Workbook"},
        {"missing.txt": str(missing), "present.txt": str(present)},
    )

    assert warnings == ["missing.txt is missing"]
    assert len(result["externalFiles"]) == 1
    assert result["externalFiles"][0]["name"] == "present.txt"
    assert base64.b64decode(result["externalFiles"][0]["base64"]) == b"available"


def test_unreadable_or_missing_files_produce_an_empty_manifest(tmp_path):
    result, warnings = attach_external_files(
        {"title": "Workbook"},
        {"absent.bin": str(tmp_path / "absent.bin")},
    )

    assert result["externalFiles"] == []
    assert warnings == ["absent.bin is missing"]
