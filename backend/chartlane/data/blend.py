# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Run blended sheets across primary and secondary datasources."""

from typing import Any, Callable, Dict, List, Optional, Tuple

import chartlane.data.blend_join
import chartlane.data.blend_plan


Sheet = Dict[str, Any]
Pill = Dict[str, Any]
QueryResult = Dict[str, Any]
RunOne = Callable[[str, Sheet], QueryResult]


def _plain_pills(pills: List[Tuple[Any, Pill]]) -> List[Pill]:
    """Drop shelf locations while preserving view order."""
    return [pill for _, pill in pills]


def _plain_links(links: List[Tuple[str, str]]) -> List[Dict[str, Any]]:
    """Convert planner link pairs to the joiner's link specifications."""
    return [
        {
            "primaryField": primary_field,
            "secondaryField": secondary_field,
            "active": True,
        }
        for primary_field, secondary_field in links
    ]


def _join_plan(plan: Dict[str, Any]) -> Dict[str, Any]:
    """Adapt the planner's location-aware values to the joiner's format."""
    secondaries = []
    for secondary in plan.get("secondaries") or []:
        adapted = dict(secondary)
        adapted["pills"] = _plain_pills(secondary.get("pills") or [])
        adapted["links"] = _plain_links(secondary.get("links") or [])
        secondaries.append(adapted)

    adapted_plan = dict(plan)
    adapted_plan["pills"] = _plain_pills(plan.get("pills") or [])
    adapted_plan["secondaries"] = secondaries
    return adapted_plan


def run_blend_sheet(
    workbook: Dict[str, Any],
    sheet: Sheet,
    run_one: RunOne,
) -> QueryResult:
    """Run the planned datasource queries and join their results."""
    plan = chartlane.data.blend_plan.plan_blend(sheet)
    primary_result = run_one(plan["primary_id"], plan["primary_sheet"])

    secondary_results: List[Optional[QueryResult]] = []
    for secondary in plan.get("secondaries") or []:
        secondary_sheet = secondary.get("sheet")
        if secondary_sheet is None:
            secondary_results.append(None)
        else:
            secondary_results.append(
                run_one(secondary["id"], secondary_sheet)
            )

    return chartlane.data.blend_join.join_blend(
        _join_plan(plan), primary_result, secondary_results
    )
