# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""render.py and shot.mjs must agree on the command line (M18 final-22 contract test;."""
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
RENDER = REPO / "backend" / "chartlane" / "jobs" / "render.py"
SHOT = REPO / "frontend" / "src" / "server" / "render" / "shot.mjs"
FLAG = re.compile(r"""['"](--[a-z][a-z0-9-]*)['"]""")


def flags(path):
    return set(FLAG.findall(path.read_text(encoding="utf-8")))


def test_every_flag_render_py_builds_is_accepted_by_shot_mjs():
    built, accepted = flags(RENDER), flags(SHOT)
    assert built, "no flags found in render.py: the pattern needs updating"
    assert {"--url", "--cookie", "--format", "--out"} <= built                       # the core of the contract
    missing = sorted(built - accepted)
    assert not missing, "render.py passes flags that shot.mjs does not parse: %s" % missing


def test_flags_shot_mjs_requires_are_always_sent():
    text = SHOT.read_text(encoding="utf-8")
    required = {f for f in ("--url", "--cookie", "--format", "--out") if f in text}
    assert required <= flags(RENDER)


def test_chromium_override_is_wired_on_both_sides():
    assert "--chromium" in flags(RENDER) and "--chromium" in flags(SHOT)
    assert "executablePath" in SHOT.read_text(encoding="utf-8")
