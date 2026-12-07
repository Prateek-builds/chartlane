# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Deterministic Tableau names and reference rewriting for ChartLane export."""

import hashlib
from typing import Any, Dict, List, Mapping, Set, Tuple

from chartlane.importer.formula import rename_refs


class ExportContext:
    """Shared naming state for an export of one ChartLane workbook.

    Tableau's generated internal names are deliberately not preserved from an
    imported workbook.  They are rebuilt in workbook order so that repeated
    exports of the same workbook produce identical XML.
    """

    def __init__(self, workbook: Dict[str, Any]) -> None:
        self.workbook = workbook
        self.report: List[Dict[str, Any]] = []

        self.datasources: List[Dict[str, Any]] = list(
            workbook.get("datasources") or []
        )
        self._ds_by_id: Dict[str, Dict[str, Any]] = {}

        self.ds_internal: Dict[str, str] = {}
        self.physical: Dict[str, Set[str]] = {}
        for datasource in self.datasources:
            ds_id = datasource["id"]
            self._ds_by_id[ds_id] = datasource
            digest = hashlib.sha1(ds_id.encode("utf-8")).hexdigest()[:10]
            self.ds_internal[ds_id] = "federated." + digest
            self.physical[ds_id] = set((datasource.get("fields") or {}).keys())

        self.calc_internal: Dict[Tuple[str, str], str] = {}
        self._calc_by_datasource: Dict[str, Dict[str, str]] = {}
        for index, calc in enumerate(workbook.get("calcs") or []):
            ds_id = calc["datasource"]
            caption = calc["name"]
            internal = "Calculation_%d" % (1001 + index)
            self.calc_internal[(ds_id, caption)] = internal
            self._calc_by_datasource.setdefault(ds_id, {})[caption] = internal

        self.param_internal: Dict[str, str] = {}
        for index, parameter in enumerate(workbook.get("parameters") or [], 1):
            self.param_internal[parameter["name"]] = "Parameter %d" % index

    def note(
        self,
        kind: str,
        name: str,
        status: str,
        code: str,
        message: str,
    ) -> None:
        """Record an export diagnostic, including features that cannot be exported."""
        self.report.append(
            {
                "kind": kind,
                "name": name,
                "status": status,
                "code": code,
                "message": message,
            }
        )

    def internal_formula(self, ds_id: str, formula: str) -> str:
        """Replace ChartLane calculation and parameter captions with Tableau names.

        ``rename_refs`` also observes Tableau string literals, comments, escaped
        closing brackets, and qualified references, so unrelated formula text is
        left byte-for-byte unchanged.
        """
        calc_mapping: Mapping[str, str] = self._calc_by_datasource.get(ds_id, {})
        return rename_refs(formula, calc_mapping, self.param_internal)

    def ds_for_sheet(self, sheet: Dict[str, Any]) -> Dict[str, Any]:
        """Return the workbook datasource selected by a worksheet."""
        ds_id = sheet.get("datasource")
        try:
            return self._ds_by_id[ds_id]
        except (KeyError, TypeError) as exc:
            raise KeyError(
                "Worksheet %r refers to unknown datasource %r"
                % (sheet.get("name", ""), ds_id)
            ) from exc
