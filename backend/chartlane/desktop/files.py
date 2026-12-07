# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reading and atomic writing of ChartLane workbook files."""

import json
import os
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Callable, Dict, List, Literal, Optional, Tuple


class FileFormatError(ValueError):
    """The workbook path or its contents do not match a ChartLane format."""


@dataclass
class OpenResult:
    workbook: dict
    path: str
    kind: Literal["chartlane", "chartlanex"]
    extracts: Dict[str, str]


def _absolute(path: str) -> Path:
    return Path(path).expanduser().resolve()


def _kind(path: Path) -> Literal["chartlane", "chartlanex"]:
    suffix = path.suffix.lower()
    if suffix == ".chartlane":
        return "chartlane"
    if suffix == ".chartlanex":
        return "chartlanex"
    raise FileFormatError("workbook path must end in .chartlane or .chartlanex")


def _json_bytes(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _loads(data: bytes, label: str) -> object:
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise FileFormatError("invalid JSON in " + label) from exc


def _format_is_one(value: dict) -> bool:
    number = value.get("chartlaneFormat")
    return type(number) is int and number == 1


def _workbook_from_wrapper(value: object) -> dict:
    if not isinstance(value, dict) or not _format_is_one(value):
        raise FileFormatError("invalid or unsupported chartlaneFormat")
    if "workbook" not in value or not isinstance(value["workbook"], dict):
        raise FileFormatError("workbook JSON must contain a workbook object")
    return value["workbook"]


def _normal_relative(name: object) -> Optional[str]:
    """Return a canonical relative zip path, or None for an unsafe path."""
    if not isinstance(name, str) or not name or "\x00" in name:
        return None
    windows = PureWindowsPath(name)
    normalized = name.replace("\\", "/")
    posix = PurePosixPath(normalized)
    if posix.is_absolute() or windows.is_absolute() or windows.drive:
        return None
    raw_parts = normalized.split("/")
    if any(part == ".." for part in raw_parts):
        return None
    parts = [part for part in raw_parts if part not in ("", ".")]
    if not parts:
        return None
    return "/".join(parts)


def _atomic_write(target: Path, writer: Callable[[Path], None]) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary_name = tempfile.mkstemp(
        dir=str(target.parent), prefix="." + target.name + ".", suffix=".tmp"
    )
    os.close(fd)
    temporary = Path(temporary_name)
    try:
        writer(temporary)
        os.replace(str(temporary), str(target))
    except BaseException:
        try:
            temporary.unlink()
        except OSError:
            pass
        raise


def _write_json_file(path: Path, wrapper: Dict[str, object]) -> None:
    with path.open("w", encoding="utf-8") as handle:
        json.dump(wrapper, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


def _write_package(
    path: Path, wrapper: Dict[str, object], extracts: Dict[str, str]
) -> None:
    manifest_extracts: List[Dict[str, str]] = []
    with zipfile.ZipFile(
        str(path), "w", compression=zipfile.ZIP_DEFLATED
    ) as archive:
        archive.writestr("workbook.json", _json_bytes(wrapper))
        used_names = set()
        for name, source_path in extracts.items():
            if not isinstance(name, str) or not name:
                raise FileFormatError("extract names must be non-empty strings")
            source = Path(source_path).expanduser()
            filename = _normal_relative(source.name)
            if filename is None:
                raise FileFormatError("unsafe extract filename")
            if not source.exists():
                raise FileNotFoundError(str(source))
            if not source.is_file():
                raise FileFormatError("extract source must be a regular file")

            candidate = filename
            serial = 1
            while candidate in used_names:
                candidate = str(serial) + "_" + filename
                serial += 1
            used_names.add(candidate)
            archive.write(str(source), "extracts/" + candidate)
            manifest_extracts.append({"name": name, "file": candidate})

        manifest = {"chartlaneFormat": 1, "extracts": manifest_extracts}
        archive.writestr("manifest.json", _json_bytes(manifest))


def save_workbook(
    path: str, workbook: dict, extracts: Optional[Dict[str, str]] = None
) -> str:
    target = _absolute(path)
    kind = _kind(target)
    if not isinstance(workbook, dict):
        raise FileFormatError("workbook must be a dictionary")
    if kind == "chartlane" and extracts:
        raise FileFormatError(".chartlane files cannot contain extracts")

    wrapper: Dict[str, object] = {"chartlaneFormat": 1, "workbook": workbook}
    if kind == "chartlane":
        _atomic_write(target, lambda temp: _write_json_file(temp, wrapper))
    else:
        _atomic_write(
            target,
            lambda temp: _write_package(temp, wrapper, extracts or {}),
        )
    return str(target)


def _open_package(target: Path, extract_dir: str) -> OpenResult:
    workbook: dict = {}
    extracts: Dict[str, str] = {}
    try:
        with zipfile.ZipFile(str(target), "r") as archive:
            names = archive.namelist()
            if any(_normal_relative(name) is None for name in names):
                raise FileFormatError("unsafe path in .chartlanex archive")

            wrapper = _loads(archive.read("workbook.json"), "workbook.json")
            workbook = _workbook_from_wrapper(wrapper)
            manifest = _loads(archive.read("manifest.json"), "manifest.json")
            if not isinstance(manifest, dict) or not _format_is_one(manifest):
                raise FileFormatError("invalid or unsupported manifest format")
            items = manifest.get("extracts")
            if not isinstance(items, list):
                raise FileFormatError("manifest extracts must be a list")

            root = _absolute(extract_dir)
            root.mkdir(parents=True, exist_ok=True)
            plans: List[Tuple[str, str, Path]] = []
            seen_names = set()
            seen_targets = set()
            for item in items:
                if not isinstance(item, dict):
                    raise FileFormatError("invalid manifest extract entry")
                name = item.get("name")
                relative = _normal_relative(item.get("file"))
                if not isinstance(name, str) or not name or relative is None:
                    raise FileFormatError("invalid or unsafe manifest extract entry")
                if name in seen_names:
                    raise FileFormatError("duplicate extract name in manifest")

                destination = (root / relative).resolve()
                if root != destination and root not in destination.parents:
                    raise FileFormatError("extract path escapes the extract directory")
                if str(destination) in seen_targets:
                    raise FileFormatError("duplicate extract file in manifest")
                member = "extracts/" + relative
                if member not in names:
                    raise FileFormatError("archive is missing a manifest extract")

                seen_names.add(name)
                seen_targets.add(str(destination))
                plans.append((name, member, destination))

            for name, member, destination in plans:
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(archive.read(member))
                extracts[name] = str(destination)
    except FileFormatError:
        raise
    except (zipfile.BadZipFile, KeyError, RuntimeError) as exc:
        raise FileFormatError("invalid .chartlanex archive") from exc

    return OpenResult(workbook, str(target), "chartlanex", extracts)


def open_workbook(path: str, extract_dir: str) -> OpenResult:
    target = _absolute(path)
    kind = _kind(target)
    if kind == "chartlanex":
        return _open_package(target, extract_dir)

    wrapper = _loads(target.read_bytes(), "workbook")
    workbook = _workbook_from_wrapper(wrapper)
    return OpenResult(workbook, str(target), "chartlane", {})
