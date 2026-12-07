# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
class FormulaError(Exception):
    """A formula could not be parsed or translated. pos = character offset in the formula."""

    def __init__(self, message: str, pos: int = 0):
        super().__init__(message)
        self.message = message
        self.pos = pos
