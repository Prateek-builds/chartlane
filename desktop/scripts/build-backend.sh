#!/usr/bin/env bash
set -euo pipefail
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$DESKTOP_DIR/.." && pwd)"
VENV_DIR="$DESKTOP_DIR/.build-venv"

PYTHON_BIN="${PYTHON:-}"
if [[ -z "$PYTHON_BIN" ]]; then
  if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN=python3
  else
    PYTHON_BIN=python
  fi
fi

"$PYTHON_BIN" -m venv "$VENV_DIR"

if [[ -f "$VENV_DIR/bin/python" ]]; then
  VENV_PYTHON="$VENV_DIR/bin/python"
elif [[ -f "$VENV_DIR/Scripts/python.exe" ]]; then
  VENV_PYTHON="$VENV_DIR/Scripts/python.exe"
else
  echo "Could not find the Python interpreter in $VENV_DIR" >&2
  exit 1
fi

"$VENV_PYTHON" -m pip install --upgrade pip
DEPS="$("$VENV_PYTHON" - "$ROOT_DIR/backend/pyproject.toml" <<'PYEOF'
import re, sys
text = open(sys.argv[1]).read()
block = re.search(r"^dependencies\s*=\s*\[(.*)\]\s*(#.*)?$", text, re.M).group(1)
print(" ".join(re.findall(r'"([^"]+)"', block)))
PYEOF
)"
# shellcheck disable=SC2086
"$VENV_PYTHON" -m pip install $DEPS cryptography keyring httpx pyinstaller

cd "$ROOT_DIR"
export PYTHONPATH="$ROOT_DIR/backend${PYTHONPATH:+:$PYTHONPATH}"
BUILD_DIR="$DESKTOP_DIR/.build"
"$VENV_PYTHON" -m PyInstaller --distpath "$BUILD_DIR/dist" --workpath "$BUILD_DIR/work" --specpath "$BUILD_DIR" \
  --noconfirm \
  --clean \
  --onedir \
  --paths backend \
  --name chartlane-backend \
  --collect-submodules chartlane \
  --collect-all duckdb \
  --collect-all sqlglot \
  --collect-data chartlane \
  --collect-submodules passlib \
  --collect-submodules ldap3 \
  --collect-submodules sqlalchemy \
  --collect-submodules alembic \
  --collect-submodules keyring \
  --collect-submodules trino \
  --collect-submodules pyexasol \
  --collect-submodules pymysql \
  --collect-submodules psycopg2 \
  --collect-submodules ariadne \
  --hidden-import uvicorn.logging \
  --hidden-import uvicorn.loops.auto \
  --hidden-import uvicorn.protocols.http.auto \
  --hidden-import uvicorn.lifespan.on \
  --hidden-import cryptography \
  "$ROOT_DIR/backend/chartlane/desktop/main.py"

rm -rf "$DESKTOP_DIR/backend-bin"
cp -R "$BUILD_DIR/dist/chartlane-backend" "$DESKTOP_DIR/backend-bin"
