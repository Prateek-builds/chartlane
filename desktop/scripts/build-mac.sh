#!/usr/bin/env bash
set -euo pipefail
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ $# -gt 1 ]]; then
  echo "Usage: bash desktop/scripts/build-mac.sh [arm64|x64|all]" >&2
  exit 2
fi

ARCH="${1:-all}"
case "$ARCH" in
  arm64|x64|all)
    ;;
  *)
    echo "Usage: bash desktop/scripts/build-mac.sh [arm64|x64|all]" >&2
    exit 2
    ;;
esac

bash "$DESKTOP_DIR/scripts/build-web.sh"
bash "$DESKTOP_DIR/scripts/build-backend.sh"

cd "$DESKTOP_DIR"
npm run build

case "$ARCH" in
  arm64)
    npx electron-builder --mac dmg --arm64
    ;;
  x64)
    npx electron-builder --mac dmg --x64
    ;;
  all)
    npx electron-builder --mac dmg --arm64
    npx electron-builder --mac dmg --x64
    ;;
esac
