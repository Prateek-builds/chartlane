# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Persistent state for an server migration and its dashboard summary."""
import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict

from chartlane.migrate import state as _state_module  # noqa: F401  # keeps package typing stable


_ID_MAP_KINDS = ("projects", "workbooks", "datasources", "users", "groups", "schedules")


def _dict(value: Any) -> Dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _list(value: Any) -> list:
    return value if isinstance(value, list) else []


class MigrationState:
    """A JSON-backed state file.

    The id maps are deliberately returned by reference: movers can update them as
    items are published, and the next state save persists all current mappings.
    """

    def __init__(self, path: str):
        self.path = Path(path)
        self.data: Dict[str, Any] = {}
        try:
            with self.path.open("r", encoding="utf-8") as handle:
                loaded = json.load(handle)
        except (FileNotFoundError, json.JSONDecodeError, UnicodeDecodeError):
            return
        if isinstance(loaded, dict):
            self.data = loaded

    def save(self) -> None:
        """Atomically replace the state file with the current in-memory data."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary_name = ""
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self.path.parent),
                prefix=self.path.name + ".",
                suffix=".tmp",
                delete=False,
            ) as handle:
                temporary_name = handle.name
                json.dump(self.data, handle, ensure_ascii=False, indent=2, sort_keys=True)
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary_name, str(self.path))
        except BaseException:
            if temporary_name:
                try:
                    os.unlink(temporary_name)
                except OSError:
                    pass
            raise

    def get(self, key: str, default: Any = None) -> Any:
        return self.data.get(key, default)

    def set(self, key: str, value: Any) -> None:
        self.data[key] = value
        self.save()

    def append(self, key: str, item: Any) -> None:
        entries = self.data.setdefault(key, [])
        if not isinstance(entries, list):
            raise TypeError("state key %s is not a list" % key)
        entries.append(item)
        self.save()

    def id_map(self, kind: str) -> Dict[str, Any]:
        if kind not in _ID_MAP_KINDS:
            raise ValueError("unknown id map kind %s" % kind)
        maps = self.data.setdefault("idMap", {})
        if not isinstance(maps, dict):
            raise TypeError("state idMap is not an object")
        mapping = maps.setdefault(kind, {})
        if not isinstance(mapping, dict):
            raise TypeError("state idMap.%s is not an object" % kind)
        return mapping

    @staticmethod
    def _workbook_parity(results: Any) -> str:
        views = _dict(results)
        statuses = [
            result.get("status") if isinstance(result, dict) else None
            for result in views.values()
        ]
        if "diff" in statuses:
            return "diff"
        if "error" in statuses:
            return "error"
        if statuses and all(status == "match" for status in statuses):
            return "match"
        return "pending"

    @staticmethod
    def _colour(analysis_group: Dict[str, Any], item_id: Any) -> str:
        entry = _dict(analysis_group.get(item_id))
        return entry.get("status") or "red"

    def summary(self) -> Dict[str, Any]:
        inventory = _dict(self.data.get("inventory"))
        analysis = _dict(self.data.get("analysis"))
        plan = _dict(self.data.get("plan"))
        parity = _dict(self.data.get("parity"))
        id_maps = _dict(self.data.get("idMap"))

        workbook_analysis = _dict(analysis.get("workbooks"))
        datasource_analysis = _dict(analysis.get("datasources"))
        workbook_ids = _dict(id_maps.get("workbooks"))
        datasource_ids = _dict(id_maps.get("datasources"))

        workbook_inventory = {
            item.get("id"): item
            for item in _list(inventory.get("workbooks"))
            if isinstance(item, dict)
        }
        datasource_inventory = {
            item.get("id"): item
            for item in _list(inventory.get("datasources"))
            if isinstance(item, dict)
        }

        totals: Dict[str, Any] = {
            "workbooks": 0,
            "moved": 0,
            "parityMatch": 0,
            "parityDiff": 0,
            "parityPending": 0,
            "byColour": {"green": 0, "amber": 0, "red": 0},
        }
        waves = []

        for planned_wave in _list(plan.get("waves")):
            if not isinstance(planned_wave, dict):
                continue
            wave: Dict[str, Any] = {
                "name": planned_wave.get("name", ""),
                "workbooks": [],
                "datasources": [],
            }

            for workbook_id in _list(planned_wave.get("workbooks")):
                source = workbook_inventory.get(workbook_id, {})
                analysis_entry = _dict(workbook_analysis.get(workbook_id))
                chartlane_id = workbook_ids.get(workbook_id)
                workbook_parity = self._workbook_parity(parity.get(workbook_id))
                colour = self._colour(workbook_analysis, workbook_id)
                moved = chartlane_id is not None
                wave["workbooks"].append({
                    "id": workbook_id,
                    "name": source.get("name", workbook_id),
                    "projectPath": source.get("projectPath", ""),
                    "colour": colour,
                    "views": source.get("viewCount", 0) or 0,
                    "moved": moved,
                    "chartlaneId": chartlane_id,
                    "parity": workbook_parity,
                    "codes": analysis_entry.get("codes") or [],
                })

                totals["workbooks"] += 1
                totals["moved"] += int(moved)
                totals["byColour"][colour] = totals["byColour"].get(colour, 0) + 1
                if workbook_parity == "match":
                    totals["parityMatch"] += 1
                elif workbook_parity in ("diff", "error"):
                    totals["parityDiff"] += 1
                else:
                    totals["parityPending"] += 1

            for datasource_id in _list(planned_wave.get("datasources")):
                source = datasource_inventory.get(datasource_id, {})
                chartlane_id = datasource_ids.get(datasource_id)
                wave["datasources"].append({
                    "id": datasource_id,
                    "name": source.get("name", datasource_id),
                    "projectPath": source.get("projectPath", ""),
                    "colour": self._colour(datasource_analysis, datasource_id),
                    "moved": chartlane_id is not None,
                    "chartlaneId": chartlane_id,
                })
            waves.append(wave)

        excluded = []
        inventory_by_kind = {
            "workbook": workbook_inventory,
            "datasource": datasource_inventory,
        }
        for planned_item in _list(plan.get("excluded")):
            if not isinstance(planned_item, dict):
                continue
            item_id = planned_item.get("id")
            kind = planned_item.get("kind")
            analysis_group_name = kind + "s" if isinstance(kind, str) else ""
            analysis_entry = _dict(
                _dict(analysis.get(analysis_group_name)).get(item_id)
            )
            source = inventory_by_kind.get(kind, {}).get(item_id, {})
            excluded.append({
                "id": item_id,
                "kind": kind,
                "name": planned_item.get("name"),
                "reason": planned_item.get("reason"),
                "colour": analysis_entry.get("status") or None,
                "codes": analysis_entry.get("codes") or [],
                "projectPath": source.get("projectPath") or "",
            })

        return {"waves": waves, "excluded": excluded, "totals": totals}
