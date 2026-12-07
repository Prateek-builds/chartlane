# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Repository-level checks for the ChartLane Desktop packaging assets."""

import shutil
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[3]
DESKTOP_DIR = ROOT / "desktop"
SCRIPTS_DIR = DESKTOP_DIR / "scripts"
BUILDER_FILE = DESKTOP_DIR / "electron-builder.yml"

EXPECTED_FILES = (
    "desktop/electron-builder.yml",
    "desktop/scripts/build-backend.sh",
    "desktop/scripts/build-web.sh",
    "desktop/scripts/build-mac.sh",
    "desktop/scripts/build-win.sh",
    "desktop/README.md",
    "backend/tests/desktop/test_packaging.py",
)

EXPECTED_SCRIPTS = frozenset(
    {
        "build-backend.sh",
        "build-web.sh",
        "build-mac.sh",
        "build-win.sh",
    }
)


def _script_paths():
    paths = sorted(SCRIPTS_DIR.glob("*.sh"))
    names = {path.name for path in paths}
    assert EXPECTED_SCRIPTS <= names, "one or more packaging scripts are missing"
    return paths


def _parse_scalar(value):
    if value in ("null", "Null", "NULL", "~"):
        return None
    if value in ("true", "True", "TRUE"):
        return True
    if value in ("false", "False", "FALSE"):
        return False
    if (
        len(value) >= 2
        and value[0] == value[-1]
        and value[0] in ("'", '"')
    ):
        return value[1:-1]
    return value


def _hand_parse_yaml(text):
    """Parse the small block-mapping/sequence YAML subset used by the config."""
    lines = []
    for number, raw in enumerate(text.splitlines(), 1):
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        leading = raw[: len(raw) - len(raw.lstrip())]
        if "\t" in leading:
            raise ValueError("tabs are not supported for indentation")
        indent = len(raw) - len(raw.lstrip(" "))
        lines.append((indent, raw.strip(), number))

    def is_sequence_entry(content):
        return content == "-" or content.startswith("- ")

    def mapping_pair(content):
        key, separator, value = content.partition(":")
        if not separator or not key.strip():
            raise ValueError("expected a mapping entry: {}".format(content))
        return key.strip(), value.strip()

    def parse_mapping(position, indent, first=None):
        result = {}
        pending = first
        while True:
            if pending is not None:
                content = pending
                pending = None
            else:
                if position >= len(lines):
                    break
                current_indent, content, _ = lines[position]
                if current_indent != indent or is_sequence_entry(content):
                    break
                position += 1

            key, value = mapping_pair(content)
            if key in result:
                raise ValueError("duplicate mapping key: {}".format(key))
            if value:
                result[key] = _parse_scalar(value)
            elif position < len(lines) and lines[position][0] > indent:
                child_indent = lines[position][0]
                result[key], position = parse_block(position, child_indent)
            else:
                result[key] = None
        return result, position

    def parse_sequence(position, indent):
        result = []
        while position < len(lines):
            current_indent, content, _ = lines[position]
            if current_indent != indent or not is_sequence_entry(content):
                break
            remainder = content[1:].strip()
            position += 1

            if not remainder:
                if position < len(lines) and lines[position][0] > indent:
                    item, position = parse_block(position, lines[position][0])
                else:
                    item = None
            elif ": " in remainder or remainder.endswith(":"):
                # An entry such as "- from: backend-bin/" starts a mapping
                # whose subsequent keys are indented two more spaces.
                item, position = parse_mapping(
                    position,
                    indent + 2,
                    first=remainder,
                )
            else:
                item = _parse_scalar(remainder)
            result.append(item)
        return result, position

    def parse_block(position, indent):
        if position >= len(lines) or lines[position][0] != indent:
            raise ValueError("invalid block indentation")
        if is_sequence_entry(lines[position][1]):
            return parse_sequence(position, indent)
        return parse_mapping(position, indent)

    if not lines:
        return {}
    if lines[0][0] != 0:
        raise ValueError("the document must start at indentation zero")
    document, position = parse_block(0, 0)
    if position != len(lines):
        raise ValueError(
            "could not parse YAML near line {}".format(lines[position][2])
        )
    return document


def _load_builder_config():
    text = BUILDER_FILE.read_text(encoding="utf-8")
    try:
        import yaml
    except ImportError:
        return _hand_parse_yaml(text)
    return yaml.safe_load(text)


def test_packaging_files_exist():
    for relative_path in EXPECTED_FILES:
        path = ROOT / relative_path
        assert path.is_file(), "missing packaging file: {}".format(relative_path)


def test_electron_builder_yaml_parses_and_has_expected_shape():
    config = _load_builder_config()
    assert isinstance(config, dict)

    assert config["appId"] == "com.chartlane.desktop"
    assert config["productName"] == "ChartLane Desktop"
    assert config["directories"]["output"] == "release"
    assert config["files"] == ["dist/**"]
    assert config["extraResources"] == [
        {"from": "backend-bin/", "to": "backend/"},
        {"from": "../frontend/dist", "to": "web/"},
    ]

    assert config["mac"]["identity"] is None
    assert config["mac"]["target"] == [
        {"target": "dmg", "arch": ["arm64", "x64"]}
    ]
    assert config["win"]["target"] == ["nsis", "msi"]

    assert config["publish"]["provider"] == "generic"
    assert config["publish"]["url"] == (
        "https://updates.example.invalid/chartlane-desktop"
    )


def test_scripts_are_utf8_bash_text_with_strict_mode():
    expected_prefix = "#!/usr/bin/env bash\nset -euo pipefail\n"

    # Do not require or inspect chmod +x. Every script is invoked through
    # `bash`, so exports and checkouts that do not preserve mode bits work.
    for script in _script_paths():
        data = script.read_bytes()
        assert b"\x00" not in data, "{} is not plain text".format(script)
        text = data.decode("utf-8")
        assert text.startswith(expected_prefix), (
            "{} must start with the bash shebang and strict mode".format(script)
        )


def test_bash_accepts_every_packaging_script():
    bash = shutil.which("bash")
    if bash is None:
        pytest.skip("bash is not available on this test host")

    for script in _script_paths():
        result = subprocess.run(
            [bash, "-n", str(script)],
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, (
            "bash -n failed for {}:\n{}{}".format(
                script,
                result.stdout,
                result.stderr,
            )
        )
