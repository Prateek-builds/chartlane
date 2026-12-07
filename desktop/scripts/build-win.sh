#!/usr/bin/env bash
set -euo pipefail
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava

# PyInstaller output is host-specific. This script intentionally does not build
# the backend: desktop/backend-bin must come from a Windows PyInstaller run and
# contain chartlane-backend.exe before the Windows installers are packaged.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ $# -ne 0 ]]; then
  echo "Usage: bash desktop/scripts/build-win.sh" >&2
  exit 2
fi

if [[ ! -f "$DESKTOP_DIR/backend-bin/chartlane-backend.exe" ]]; then
  echo "desktop/backend-bin/chartlane-backend.exe is missing." >&2
  echo "Run desktop/scripts/build-backend.sh on Windows, then stage the resulting desktop/backend-bin directory on this build host." >&2
  exit 1
fi

bash "$DESKTOP_DIR/scripts/build-web.sh"

cd "$DESKTOP_DIR"
npm run build
npx electron-builder --win nsis msi --x64
