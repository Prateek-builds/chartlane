# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Single sign-on (SAML 2.0 and OpenID Connect) for ChartLane Server."""


class SsoError(Exception):
    """A sign-in failure with a short machine code; the route layer turns it into a redirect."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(detail or code)
        self.code = code
        self.detail = detail
