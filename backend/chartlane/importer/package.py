# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Load plain Tableau XML documents and packaged Tableau archives."""

import os
import tempfile
import zipfile
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import PureWindowsPath
from typing import BinaryIO, Dict, List, Optional, Tuple


class PackageError(ValueError):
    """The supplied file is not a usable Tableau package."""


@dataclass
class Package:
    kind: str
    name: str
    xml: bytes
    files: Dict[str, bytes]
    spilled: Dict[str, str] = field(default_factory=dict)


_KINDS = ("twb", "twbx", "tds", "tdsx")
_BOM = b"\xef\xbb\xbf"
_CHUNK_SIZE = 1024 * 1024
_DEFAULT_SPILL_THRESHOLD = 64 * 1024 * 1024
_DEFAULT_MAX_TOTAL = 20 * 1024 ** 3
_DEFAULT_MAX_ENTRIES = 10000
_ZIP_ERRORS = (
    zipfile.BadZipFile,
    zipfile.LargeZipFile,
    OSError,
    EOFError,
    RuntimeError,
    NotImplementedError,
)


def _validate_entry(name: str) -> None:
    if not name:
        raise PackageError("Zip archive contains an entry with an empty name")
    if "\\" in name:
        raise PackageError(
            "Unsafe zip entry {!r}: backslashes are not allowed".format(name)
        )
    windows_path = PureWindowsPath(name)
    if name.startswith("/") or windows_path.is_absolute() or windows_path.drive:
        raise PackageError(
            "Unsafe zip entry {!r}: absolute or drive-qualified paths are not allowed".format(name)
        )
    if ".." in name.split("/"):
        raise PackageError(
            "Unsafe zip entry {!r}: parent path components are not allowed".format(name)
        )


def _filename_parts(filename: str) -> Tuple[str, str]:
    base = os.path.basename(filename)
    stem, extension = os.path.splitext(base)
    kind = extension[1:].lower()
    if kind not in _KINDS:
        raise PackageError(
            "Unknown package extension for {!r}; expected .twb, .twbx, .tds, or .tdsx".format(
                filename
            )
        )
    return stem, kind


def _too_large(filename: str, limit: int, detail: str) -> PackageError:
    return PackageError(
        "package too large: {!r} exceeds the {} byte uncompressed cap ({})".format(
            filename, limit, detail
        )
    )


class _Budget:
    """Track bytes actually inflated, independently of the declared sizes."""

    def __init__(self, limit: int, filename: str) -> None:
        self.limit = limit
        self.filename = filename
        self.used = 0

    def read(self, source: BinaryIO) -> bytes:
        remaining = self.limit - self.used
        amount = _CHUNK_SIZE if remaining >= _CHUNK_SIZE else remaining + 1
        amount = max(1, amount)
        chunk = source.read(amount)
        if chunk:
            self.used += len(chunk)
            if self.used > self.limit:
                raise _too_large(
                    self.filename,
                    self.limit,
                    "more than {} bytes were read".format(self.limit),
                )
        return chunk


def _read_all(source: BinaryIO, budget: _Budget) -> bytes:
    data = bytearray()
    while True:
        chunk = budget.read(source)
        if not chunk:
            return bytes(data)
        data.extend(chunk)


def _read_member(
    archive: zipfile.ZipFile, info: zipfile.ZipInfo, budget: _Budget
) -> bytes:
    with archive.open(info, "r") as source:
        return _read_all(source, budget)


def _check_header_limits(
    infos: List[zipfile.ZipInfo], filename: str, max_total: int, max_entries: int
) -> None:
    if len(infos) > max_entries:
        raise PackageError(
            "too many entries in {!r}: {} exceeds the cap of {}".format(
                filename, len(infos), max_entries
            )
        )
    declared = 0
    for info in infos:
        declared += max(0, info.file_size)
        if declared > max_total:
            raise _too_large(
                filename,
                max_total,
                "declared uncompressed size is at least {} bytes".format(declared),
            )


def _spill_target(root: str, entry_name: str) -> str:
    root = os.path.abspath(root)
    target = os.path.abspath(os.path.join(root, *entry_name.split("/")))
    try:
        contained = target != root and os.path.commonpath([root, target]) == root
    except ValueError:
        contained = False
    if not contained:
        raise PackageError(
            "Unsafe zip entry {!r}: extraction escapes the spill directory".format(
                entry_name
            )
        )
    return target


def _spill_member(
    archive: zipfile.ZipFile,
    info: zipfile.ZipInfo,
    entry_name: str,
    root: str,
    budget: _Budget,
) -> str:
    target = _spill_target(root, entry_name)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    try:
        with archive.open(info, "r") as source, open(target, "wb") as destination:
            while True:
                chunk = budget.read(source)
                if not chunk:
                    break
                destination.write(chunk)
    except Exception:
        try:
            os.unlink(target)
        except OSError:
            pass
        raise
    return target


def _load_archive(
    archive: zipfile.ZipFile,
    filename: str,
    stem: str,
    kind: str,
    max_total: int,
    max_entries: int,
    spill_dir: Optional[str] = None,
    spill_threshold: Optional[int] = None,
) -> Package:
    infos = archive.infolist()
    _check_header_limits(infos, filename, max_total, max_entries)

    entries: List[Tuple[str, zipfile.ZipInfo]] = []
    seen = set()
    for info in infos:
        entry_name = info.filename
        _validate_entry(entry_name)
        if info.is_dir():
            continue
        if entry_name == "__MACOSX" or entry_name.startswith("__MACOSX/"):
            continue
        if entry_name in seen:
            raise PackageError(
                "Zip archive {!r} contains duplicate entry {!r}".format(
                    filename, entry_name
                )
            )
        seen.add(entry_name)
        entries.append((entry_name, info))

    suffix = ".twb" if kind == "twbx" else ".tds"
    candidates = [
        entry for entry in entries if entry[0].lower().endswith(suffix)
    ]
    if not candidates:
        document = "workbook" if kind == "twbx" else "datasource"
        raise PackageError(
            "Archive {!r} contains no {} {}".format(filename, suffix, document)
        )

    _, document_info = min(
        candidates,
        key=lambda entry: (entry[0].count("/"), len(entry[0])),
    )
    budget = _Budget(max_total, filename)
    xml = _read_member(archive, document_info, budget)

    files: Dict[str, bytes] = {}
    spilled: Dict[str, str] = {}
    spill_root = spill_dir
    for entry_name, info in entries:
        if info is document_info:
            continue
        should_spill = (
            spill_threshold is not None and info.file_size > spill_threshold
        )
        if should_spill:
            if spill_root is None:
                spill_root = tempfile.mkdtemp(prefix="chartlane-package-")
            spilled[entry_name] = _spill_member(
                archive, info, entry_name, spill_root, budget
            )
        else:
            files[entry_name] = _read_member(archive, info, budget)

    return Package(
        kind=kind, name=stem, xml=xml, files=files, spilled=spilled
    )


def _plain_package(
    data: bytes, filename: str, stem: str, kind: str, max_total: int
) -> Package:
    if not data:
        raise PackageError("Package {!r} is empty".format(filename))
    if len(data) > max_total:
        raise _too_large(
            filename, max_total, "document size is {} bytes".format(len(data))
        )
    xml = data[len(_BOM):] if data.startswith(_BOM) else data
    return Package(kind=kind, name=stem, xml=xml, files={})


def load_package(
    data: bytes,
    filename: str,
    max_total: int = _DEFAULT_MAX_TOTAL,
    max_entries: int = _DEFAULT_MAX_ENTRIES,
) -> Package:
    """Return the primary XML document and all supporting files in a package."""
    stem, kind = _filename_parts(filename)
    if kind in ("twb", "tds"):
        return _plain_package(data, filename, stem, kind, max_total)
    if not data:
        raise PackageError("Package {!r} is empty".format(filename))

    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            return _load_archive(
                archive,
                filename,
                stem,
                kind,
                max_total,
                max_entries,
            )
    except _ZIP_ERRORS as exc:
        raise PackageError(
            "Could not read {!r} as a zip archive: {}".format(filename, exc)
        ) from exc


def load_package_path(
    path: str,
    filename: Optional[str] = None,
    spill_dir: Optional[str] = None,
    spill_threshold: int = _DEFAULT_SPILL_THRESHOLD,
    max_total: int = _DEFAULT_MAX_TOTAL,
    max_entries: int = _DEFAULT_MAX_ENTRIES,
) -> Package:
    """Load a package from disk, streaming large archive members to spill files."""
    path_string = os.fspath(path)
    display_name = path_string if filename is None else filename
    stem, kind = _filename_parts(display_name)

    if kind in ("twb", "tds"):
        try:
            budget = _Budget(max_total, display_name)
            with open(path_string, "rb") as source:
                data = _read_all(source, budget)
        except OSError as exc:
            raise PackageError(
                "Could not read {!r}: {}".format(display_name, exc)
            ) from exc
        return _plain_package(data, display_name, stem, kind, max_total)

    try:
        if os.path.getsize(path_string) == 0:
            raise PackageError("Package {!r} is empty".format(display_name))
        with zipfile.ZipFile(path_string, "r") as archive:
            return _load_archive(
                archive,
                display_name,
                stem,
                kind,
                max_total,
                max_entries,
                spill_dir=spill_dir,
                spill_threshold=spill_threshold,
            )
    except _ZIP_ERRORS as exc:
        raise PackageError(
            "Could not read {!r} as a zip archive: {}".format(display_name, exc)
        ) from exc
