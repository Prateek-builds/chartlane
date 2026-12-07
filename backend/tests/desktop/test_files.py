# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import zipfile
from pathlib import Path

import pytest

from chartlane.desktop.files import (
    FileFormatError,
    OpenResult,
    open_workbook,
    save_workbook,
)


VALID_WRAPPER = {"chartlaneFormat": 1, "workbook": {"title": "Demo"}}


def make_package(path, manifest, extra_members=None, wrapper=None):
    with zipfile.ZipFile(str(path), "w") as archive:
        archive.writestr(
            "workbook.json", json.dumps(VALID_WRAPPER if wrapper is None else wrapper)
        )
        archive.writestr("manifest.json", json.dumps(manifest))
        for name, contents in (extra_members or {}).items():
            archive.writestr(name, contents)


def test_chartlane_round_trip_is_utf8_wrapped_and_absolute(tmp_path):
    target = tmp_path / "nested" / "Café.chartlane"
    workbook = {"title": "Grüße 東京", "sheets": [{"id": 1}]}

    returned = save_workbook(str(target), workbook)

    assert returned == str(target.resolve())
    assert json.loads(target.read_text(encoding="utf-8")) == {
        "chartlaneFormat": 1,
        "workbook": workbook,
    }
    assert "Grüße 東京" in target.read_text(encoding="utf-8")

    result = open_workbook(returned, str(tmp_path / "unused"))
    assert isinstance(result, OpenResult)
    assert result.workbook == workbook
    assert result.path == returned
    assert result.kind == "chartlane"
    assert result.extracts == {}


def test_relative_save_path_returns_absolute_path(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    returned = save_workbook("relative.chartlane", {"ok": True})
    assert returned == str((tmp_path / "relative.chartlane").resolve())
    assert open_workbook(returned, str(tmp_path / "extracts")).workbook == {"ok": True}


def test_chartlane_rejects_embedded_extracts(tmp_path):
    source = tmp_path / "data.parquet"
    source.write_bytes(b"parquet")
    target = tmp_path / "book.chartlane"

    with pytest.raises(FileFormatError):
        save_workbook(str(target), {}, extracts={"main": str(source)})
    assert not target.exists()


def test_unknown_extensions_are_rejected_for_save_and_open(tmp_path):
    target = tmp_path / "book.json"
    with pytest.raises(FileFormatError):
        save_workbook(str(target), {})
    with pytest.raises(FileFormatError):
        open_workbook(str(target), str(tmp_path / "extracts"))


def test_chartlanex_round_trip_embeds_and_unpacks_extracts(tmp_path):
    sales = tmp_path / "sales.parquet"
    inventory = tmp_path / "inventory.duckdb"
    sales.write_bytes(b"sales\x00parquet")
    inventory.write_bytes(b"inventory\x00duckdb")
    workbook = {"title": "Packaged", "datasources": ["Sales", "Inventory"]}
    target = tmp_path / "book.chartlanex"

    returned = save_workbook(
        str(target),
        workbook,
        extracts={"Sales": str(sales), "Inventory": str(inventory)},
    )

    with zipfile.ZipFile(returned) as archive:
        wrapper = json.loads(archive.read("workbook.json").decode("utf-8"))
        manifest = json.loads(archive.read("manifest.json").decode("utf-8"))
        assert wrapper == {"chartlaneFormat": 1, "workbook": workbook}
        assert manifest["chartlaneFormat"] == 1
        assert {item["name"] for item in manifest["extracts"]} == {
            "Sales",
            "Inventory",
        }
        archived = {
            item["name"]: archive.read("extracts/" + item["file"])
            for item in manifest["extracts"]
        }
        assert archived == {
            "Sales": sales.read_bytes(),
            "Inventory": inventory.read_bytes(),
        }

    extract_dir = tmp_path / "unpacked"
    result = open_workbook(returned, str(extract_dir))
    assert result.kind == "chartlanex"
    assert result.workbook == workbook
    assert Path(result.extracts["Sales"]).read_bytes() == sales.read_bytes()
    assert Path(result.extracts["Inventory"]).read_bytes() == inventory.read_bytes()
    assert all(Path(path).is_absolute() for path in result.extracts.values())
    assert all(Path(path).is_file() for path in result.extracts.values())


def test_chartlanex_handles_duplicate_source_basenames(tmp_path):
    first = tmp_path / "one" / "same.duckdb"
    second = tmp_path / "two" / "same.duckdb"
    first.parent.mkdir()
    second.parent.mkdir()
    first.write_bytes(b"first")
    second.write_bytes(b"second")
    target = tmp_path / "duplicates.chartlanex"

    save_workbook(
        str(target), {}, extracts={"first": str(first), "second": str(second)}
    )
    with zipfile.ZipFile(str(target)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        filenames = [item["file"] for item in manifest["extracts"]]
        assert len(set(filenames)) == 2

    result = open_workbook(str(target), str(tmp_path / "out"))
    assert Path(result.extracts["first"]).read_bytes() == b"first"
    assert Path(result.extracts["second"]).read_bytes() == b"second"


def test_empty_chartlanex_has_an_empty_manifest_and_result(tmp_path):
    target = tmp_path / "empty.chartlanex"
    save_workbook(str(target), {"empty": True})
    with zipfile.ZipFile(str(target)) as archive:
        assert json.loads(archive.read("manifest.json")) == {
            "chartlaneFormat": 1,
            "extracts": [],
        }
    result = open_workbook(str(target), str(tmp_path / "out"))
    assert result.workbook == {"empty": True}
    assert result.extracts == {}


@pytest.mark.parametrize(
    "payload",
    [
        b"{not json",
        b"\xff\xfe",
        b"[]",
        b'{"chartlaneFormat": 2, "workbook": {}}',
        b'{"chartlaneFormat": true, "workbook": {}}',
        b'{"chartlaneFormat": 1}',
        b'{"chartlaneFormat": 1, "workbook": []}',
    ],
)
def test_invalid_chartlane_json_and_wrappers_raise_format_error(tmp_path, payload):
    target = tmp_path / "bad.chartlane"
    target.write_bytes(payload)
    with pytest.raises(FileFormatError):
        open_workbook(str(target), str(tmp_path / "out"))


def test_non_zip_and_missing_package_members_raise_format_error(tmp_path):
    not_zip = tmp_path / "notzip.chartlanex"
    not_zip.write_bytes(b"this is not a zip archive")
    with pytest.raises(FileFormatError):
        open_workbook(str(not_zip), str(tmp_path / "out"))

    missing_manifest = tmp_path / "missing.chartlanex"
    with zipfile.ZipFile(str(missing_manifest), "w") as archive:
        archive.writestr("workbook.json", json.dumps(VALID_WRAPPER))
    with pytest.raises(FileFormatError):
        open_workbook(str(missing_manifest), str(tmp_path / "out"))


def test_bad_package_json_and_manifest_format_are_rejected(tmp_path):
    bad_json = tmp_path / "badjson.chartlanex"
    with zipfile.ZipFile(str(bad_json), "w") as archive:
        archive.writestr("workbook.json", b"{")
        archive.writestr(
            "manifest.json", b'{"chartlaneFormat": 1, "extracts": []}'
        )
    with pytest.raises(FileFormatError):
        open_workbook(str(bad_json), str(tmp_path / "out"))

    wrong_manifest = tmp_path / "wrongmanifest.chartlanex"
    make_package(wrong_manifest, {"chartlaneFormat": 9, "extracts": []})
    with pytest.raises(FileFormatError):
        open_workbook(str(wrong_manifest), str(tmp_path / "out"))


@pytest.mark.parametrize(
    "filename",
    [
        "../escape.parquet",
        "/absolute/escape.parquet",
        r"..\escape.parquet",
        r"C:\escape.parquet",
    ],
)
def test_manifest_zip_slip_paths_are_rejected(tmp_path, filename):
    target = tmp_path / "slip.chartlanex"
    manifest = {
        "chartlaneFormat": 1,
        "extracts": [{"name": "evil", "file": filename}],
    }
    make_package(target, manifest, {"extracts/unused.parquet": b"safe"})

    with pytest.raises(FileFormatError):
        open_workbook(str(target), str(tmp_path / "out"))
    assert not (tmp_path / "escape.parquet").exists()


def test_unsafe_archive_member_is_rejected_even_if_not_extracted(tmp_path):
    target = tmp_path / "members.chartlanex"
    make_package(
        target,
        {"chartlaneFormat": 1, "extracts": []},
        {"../outside.bin": b"bad"},
    )
    with pytest.raises(FileFormatError):
        open_workbook(str(target), str(tmp_path / "out"))
    assert not (tmp_path / "outside.bin").exists()


def test_missing_extract_member_is_a_format_error(tmp_path):
    target = tmp_path / "missing-extract.chartlanex"
    manifest = {
        "chartlaneFormat": 1,
        "extracts": [{"name": "data", "file": "data.parquet"}],
    }
    make_package(target, manifest)
    with pytest.raises(FileFormatError):
        open_workbook(str(target), str(tmp_path / "out"))


def test_failed_save_leaves_existing_file_and_removes_temporary_file(tmp_path):
    target = tmp_path / "atomic.chartlane"
    original = b'{"chartlaneFormat":1,"workbook":{"old":true}}'
    target.write_bytes(original)

    with pytest.raises(TypeError):
        save_workbook(str(target), {"notSerializable": object()})

    assert target.read_bytes() == original
    assert list(tmp_path.iterdir()) == [target]


def test_failed_package_save_does_not_replace_target(tmp_path):
    target = tmp_path / "atomic.chartlanex"
    target.write_bytes(b"original")
    missing = tmp_path / "missing.parquet"

    with pytest.raises(FileNotFoundError):
        save_workbook(
            str(target), {}, extracts={"missing": str(missing)}
        )

    assert target.read_bytes() == b"original"
    assert list(tmp_path.iterdir()) == [target]
