#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for the connected-app token command-line helper."""

import subprocess
import sys
import unittest
import uuid
from pathlib import Path

import jwt


APP_ID = "test-connected-app"
SECRET = "test-secret"
USER = "carol"
SCRIPT = Path(__file__).resolve().with_name("make_token.py")


class MakeTokenTests(unittest.TestCase):
    def generate(self, *extra_args):
        command = [
            sys.executable,
            str(SCRIPT),
            "--app-id",
            APP_ID,
            "--secret",
            SECRET,
            "--user",
            USER,
        ]
        command.extend(extra_args)
        completed = subprocess.run(
            command,
            check=True,
            capture_output=True,
            text=True,
        )
        token = completed.stdout.strip()
        self.assertTrue(token)
        return token

    def decode(self, token):
        return jwt.decode(
            token,
            SECRET,
            algorithms=["HS256"],
            audience="chartlane",
            issuer=APP_ID,
        )

    def test_claims_and_header(self):
        token = self.generate()
        header = jwt.get_unverified_header(token)
        claims = self.decode(token)

        self.assertEqual(header["alg"], "HS256")
        self.assertEqual(header["kid"], APP_ID)
        self.assertEqual(claims["iss"], APP_ID)
        self.assertEqual(claims["aud"], "chartlane")
        self.assertEqual(claims["sub"], USER)
        self.assertEqual(claims["site"], "default")
        self.assertEqual(claims["scp"], ["chartlane:views:embed"])
        self.assertIsInstance(claims["iat"], int)
        self.assertIsInstance(claims["exp"], int)
        self.assertEqual(claims["exp"] - claims["iat"], 300)

        jti = claims["jti"]
        self.assertRegex(jti, r"^[0-9a-f]{32}$")
        parsed_jti = uuid.UUID(jti)
        self.assertEqual(parsed_jti.hex, jti)
        self.assertEqual(parsed_jti.version, 4)

    def test_custom_site_and_ttl(self):
        token = self.generate("--site", "marketing", "--ttl", "42")
        claims = self.decode(token)

        self.assertEqual(claims["site"], "marketing")
        self.assertEqual(claims["exp"] - claims["iat"], 42)

    def test_ttl_is_clamped_to_600(self):
        token = self.generate("--ttl", "100000")
        claims = self.decode(token)

        self.assertEqual(claims["exp"] - claims["iat"], 600)
        self.assertLessEqual(claims["exp"] - claims["iat"], 600)


if __name__ == "__main__":
    unittest.main()
