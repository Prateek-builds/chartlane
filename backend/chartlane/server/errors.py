# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP-aware exceptions raised by ChartLane Server services."""


class ServerError(Exception):
    status: int = 500
    detail: str

    def __init__(self, detail: str) -> None:
        self.detail = detail
        super().__init__(detail)


class Unauthorized(ServerError):
    status = 401


class Forbidden(ServerError):
    status = 403


class NotFound(ServerError):
    status = 404


class Conflict(ServerError):
    status = 409


class TooLarge(ServerError):
    status = 413


class BadInput(ServerError):
    status = 422


class ServiceUnavailable(ServerError):
    """The database could not be reached or stayed locked: the caller is still signed in, so this is never a 401."""

    status = 503
