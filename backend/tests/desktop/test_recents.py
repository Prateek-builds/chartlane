# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from datetime import datetime
from pathlib import Path

from chartlane.desktop.recents import RecentFiles


def make_file(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"workbook")
    return path


def stored(store: RecentFiles):
    return json.loads(store.path.read_text(encoding="utf-8"))


def test_add_creates_parent_and_list_returns_metadata(tmp_path):
    book = make_file(tmp_path / "Café.chartlane")
    package = make_file(tmp_path / "sales.CHARTLANEX")
    store = RecentFiles(str(tmp_path / "state" / "recents.json"))

    assert store.list() == []
    store.add(str(book))
    store.add(str(package))

    entries = store.list()
    assert [entry["path"] for entry in entries] == [str(package), str(book)]
    assert entries[0]["name"] == "sales.CHARTLANEX"
    assert entries[0]["kind"] == "chartlanex"
    assert entries[1]["name"] == "Café.chartlane"
    assert entries[1]["kind"] == "chartlane"
    assert all(
        set(entry) == {"path", "name", "kind", "opened"} for entry in entries
    )
    for entry in entries:
        opened = datetime.fromisoformat(entry["opened"])
        assert opened.tzinfo is not None
    assert stored(store) == entries
    assert "Café.chartlane" in store.path.read_text(encoding="utf-8")


def test_add_dedupes_absolute_paths_and_moves_entry_to_front(
    tmp_path, monkeypatch
):
    first = make_file(tmp_path / "first.chartlane")
    second = make_file(tmp_path / "second.chartlane")
    monkeypatch.chdir(tmp_path)
    store = RecentFiles(str(tmp_path / "recents.json"))

    store.add("first.chartlane")
    store.add(str(second))
    store.add(str(first))

    entries = store.list()
    assert [entry["path"] for entry in entries] == [str(first), str(second)]
    assert len(stored(store)) == 2
    assert len({entry["path"] for entry in entries}) == 2


def test_add_trims_to_the_configured_limit(tmp_path):
    books = [make_file(tmp_path / ("book%d.chartlane" % number)) for number in range(3)]
    store = RecentFiles(str(tmp_path / "recents.json"), limit=2)

    for book in books:
        store.add(str(book))

    entries = store.list()
    assert [entry["path"] for entry in entries] == [
        str(books[2]),
        str(books[1]),
    ]
    assert len(stored(store)) == 2


def test_zero_limit_never_retains_entries(tmp_path):
    book = make_file(tmp_path / "book.chartlane")
    store = RecentFiles(str(tmp_path / "recents.json"), limit=0)

    store.add(str(book))

    assert store.list() == []
    assert stored(store) == []


def test_list_drops_missing_paths_and_persists_the_pruned_list(tmp_path):
    keep = make_file(tmp_path / "keep.chartlane")
    gone = make_file(tmp_path / "gone.chartlanex")
    store = RecentFiles(str(tmp_path / "recents.json"))
    store.add(str(keep))
    store.add(str(gone))
    gone.unlink()

    entries = store.list()

    assert [entry["path"] for entry in entries] == [str(keep)]
    assert stored(store) == entries

    missing = tmp_path / "never-created.chartlane"
    store.add(str(missing))
    assert store.list() == [entries[0]]
    assert stored(store) == [entries[0]]


def test_list_removes_duplicate_entries_and_recomputes_file_metadata(tmp_path):
    book = make_file(tmp_path / "actual.chartlane")
    state = tmp_path / "recents.json"
    opened = "2024-01-02T03:04:05+00:00"
    state.write_text(
        json.dumps(
            [
                {
                    "path": str(book),
                    "opened": opened,
                    "name": "stale-name",
                    "kind": "stale-kind",
                },
                {"path": str(book), "opened": opened},
            ]
        ),
        encoding="utf-8",
    )
    store = RecentFiles(str(state))

    entries = store.list()

    assert entries == [
        {
            "path": str(book),
            "name": "actual.chartlane",
            "kind": "chartlane",
            "opened": opened,
        }
    ]
    assert stored(store) == entries


def test_remove_accepts_relative_paths_and_clear_empties_the_file(
    tmp_path, monkeypatch
):
    first = make_file(tmp_path / "first.chartlane")
    second = make_file(tmp_path / "second.chartlane")
    store = RecentFiles(str(tmp_path / "recents.json"))
    store.add(str(first))
    store.add(str(second))
    monkeypatch.chdir(tmp_path)

    store.remove("first.chartlane")
    assert [entry["path"] for entry in store.list()] == [str(second)]

    before = stored(store)
    store.remove("unknown.chartlane")
    assert stored(store) == before

    store.clear()
    assert store.list() == []
    assert stored(store) == []


def test_corrupt_or_malformed_storage_is_treated_as_empty(tmp_path):
    state = tmp_path / "recents.json"
    store = RecentFiles(str(state))

    state.write_bytes(b"\xff\xfe")
    assert store.list() == []

    state.write_text('{"path": "not-a-list"}', encoding="utf-8")
    assert store.list() == []

    state.write_text(
        json.dumps(
            [
                "not-an-object",
                {"path": 42, "opened": "2024-01-01T00:00:00+00:00"},
                {"path": str(tmp_path / "book.chartlane")},
            ]
        ),
        encoding="utf-8",
    )
    assert store.list() == []

    book = make_file(tmp_path / "book.chartlane")
    store.add(str(book))
    assert [entry["path"] for entry in store.list()] == [str(book)]


def test_returned_entries_are_independent_copies(tmp_path):
    book = make_file(tmp_path / "book.chartlane")
    store = RecentFiles(str(tmp_path / "recents.json"))
    store.add(str(book))

    entries = store.list()
    entries[0]["name"] = "changed"
    entries.append({"path": "injected"})

    assert store.list()[0]["name"] == "book.chartlane"
    assert len(store.list()) == 1
