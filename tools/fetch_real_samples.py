#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Download Tableau's public test files used by some importer tests into demo/synthetic-tableau/real/.

The files come from Tableau's own open-source repository tableau/document-api-python (MIT licence, `test/assets/`).
They are not redistributed in this repository. Each download is checked against a pinned SHA-256; a mismatch stops
the script and nothing is kept. Without these files the tests that need them are skipped.

    python3 tools/fetch_real_samples.py
"""
import hashlib
import sys
import urllib.request
from pathlib import Path

BASE = "https://raw.githubusercontent.com/tableau/document-api-python/master/test/assets/"
FILES = {
    "datasource_test.twb": "0a72ceeda6e945bb6c09ba0093de899935fa4ba6afca8bd3752cf07d7f3bb080",
    "ephemeral_field.twb": "c11bf454b91fca0114b4d57eb79c30fbfc374b4d447d3f7d5298afe6d748fd42",
    "filtering.twb": "788baf87944a96038d9b7a3bcf275fa126cb2811b1022e548dbe6fc8cae7dfd3",
    "multiple_connections.twb": "1c985c5024dd17ce68e48d682a28ae15b71a3947adf51deccffbc84864151a9f",
    "shapes_test.twb": "065df0b6852cbe5c7459b9a15693f52c10b301e49e4e196b71e5773ccb49888d",
    "Cache.twbx": "ba6ee1f0376c38a2f6207181c6253926296206a0fceae328f0aa23d8abd826a3",
    "TABLEAU_10_TWBX.twbx": "360da6ca0dce48b98e55fd0272a396c393bd8e09b1860a2ecbdd4d9e65d3a40a",
    "unicode.tds": "e1f5b879b03760d41802e02c89139b3d4af5d8e291e1b6f4abf92b8d4fa9fefa",
}
DEST = Path(__file__).resolve().parents[1] / "demo" / "synthetic-tableau" / "real"


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    failed = 0
    for name, sha in FILES.items():
        target = DEST / name
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == sha:
            print("ok      %s" % name)
            continue
        with urllib.request.urlopen(BASE + name, timeout=60) as r:
            data = r.read()
        got = hashlib.sha256(data).hexdigest()
        if got != sha:
            print("MISMATCH %s: expected %s, got %s (upstream changed; not saved)" % (name, sha, got))
            failed += 1
            continue
        target.write_bytes(data)
        print("fetched %s (%d bytes)" % (name, len(data)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
