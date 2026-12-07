# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure unit tests for REST response field projection."""
from copy import deepcopy

from chartlane.rest.projection import project_fields


def _list_payload():
    return {
        "pagination": {
            "pageNumber": "1",
            "pageSize": "100",
            "totalAvailable": "2",
        },
        "workbooks": {
            "workbook": [
                {
                    "id": "w1",
                    "name": "One",
                    "project": {"id": "p1", "name": "Alpha"},
                    "owner": {"id": "u1", "name": "Ada"},
                    "createdAt": "2024-01-01T00:00:00Z",
                },
                {
                    "id": "w2",
                    "name": "Two",
                    "project": {"id": "p2", "name": "Beta"},
                    "owner": {"id": "u2", "name": "Bob"},
                    "createdAt": "2024-01-02T00:00:00Z",
                },
            ]
        },
    }


def test_none_and_empty_fields_return_unchanged_copies():
    payload = _list_payload()
    for fields in (None, "", " \t "):
        result = project_fields(payload, fields)
        assert result == payload
        assert result is not payload
        assert result["workbooks"] is not payload["workbooks"]


def test_default_and_all_keep_every_existing_item_key():
    payload = _list_payload()
    for fields in ("_default_", "_all_", "_default_,name", "name,_all_"):
        result = project_fields(payload, fields)
        assert result == payload
        assert result is not payload


def test_plain_fields_project_list_items_and_preserve_pagination():
    payload = _list_payload()
    result = project_fields(payload, " name, createdAt ")

    assert result["pagination"] == payload["pagination"]
    assert result["workbooks"]["workbook"] == [
        {"name": "One", "createdAt": "2024-01-01T00:00:00Z"},
        {"name": "Two", "createdAt": "2024-01-02T00:00:00Z"},
    ]
    assert set(result) == {"pagination", "workbooks"}


def test_single_resource_answer_is_projected():
    payload = {
        "workbook": {
            "id": "w1",
            "name": "One",
            "project": {"id": "p1", "name": "Alpha"},
        }
    }

    assert project_fields(payload, "id,name") == {
        "workbook": {"id": "w1", "name": "One"}
    }


def test_dotted_path_keeps_only_the_named_child():
    result = project_fields(_list_payload(), "name,project.name")

    assert result["workbooks"]["workbook"] == [
        {"name": "One", "project": {"name": "Alpha"}},
        {"name": "Two", "project": {"name": "Beta"}},
    ]


def test_multiple_dotted_paths_merge_and_recurse():
    payload = {
        "workbook": {
            "id": "w1",
            "project": {
                "id": "p1",
                "name": "Alpha",
                "owner": {"id": "u1", "name": "Ada", "siteRole": "Viewer"},
                "secret": "hidden",
            },
        }
    }

    result = project_fields(
        payload, "project.name,project.owner.name,project.owner.id"
    )
    assert result == {
        "workbook": {
            "project": {
                "name": "Alpha",
                "owner": {"name": "Ada", "id": "u1"},
            }
        }
    }


def test_dotted_path_projects_lists_of_dicts_element_wise():
    payload = {
        "workbook": {
            "id": "w1",
            "tags": [
                {"id": "t1", "label": "red", "colour": "#f00"},
                {"id": "t2", "label": "blue", "colour": "#00f"},
            ],
        }
    }

    assert project_fields(payload, "tags.label") == {
        "workbook": {"tags": [{"label": "red"}, {"label": "blue"}]}
    }


def test_unknown_names_are_ignored_and_id_is_not_added_implicitly():
    payload = _list_payload()

    result = project_fields(payload, "name,nonsense")
    assert result["workbooks"]["workbook"] == [{"name": "One"}, {"name": "Two"}]

    only_unknown = project_fields(payload, "nonsense")
    assert only_unknown["workbooks"]["workbook"] == [{}, {}]
    assert only_unknown["pagination"] == payload["pagination"]


def test_input_is_not_mutated_and_projected_values_are_independent():
    payload = {
        "workbook": {
            "id": "w1",
            "project": {"id": "p1", "name": "Alpha"},
        }
    }
    original = deepcopy(payload)

    result = project_fields(payload, "project.name")
    assert payload == original

    result["workbook"]["project"]["name"] = "Changed"
    assert payload == original


def test_plain_parent_selection_takes_precedence_over_dotted_paths():
    payload = {
        "workbook": {
            "id": "w1",
            "project": {"id": "p1", "name": "Alpha", "secret": "hidden"},
        }
    }

    result = project_fields(payload, "project.name,project")
    assert result == {
        "workbook": {"project": payload["workbook"]["project"]}
    }
    assert result["workbook"]["project"] is not payload["workbook"]["project"]
