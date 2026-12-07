# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Register imported Tableau data sources with ChartLane."""

import copy
import shutil
from typing import Any, Dict, List, Optional

from chartlane.importer import dsmap, paths, register
from chartlane.jobs import stores
from chartlane.server import content_common, content_publish


def register_imported(
    db: Any,
    cur: Any,
    workbook: Dict[str, Any],
    project_id: int,
    workbook_name: str,
) -> List[dict]:
    """Publish an imported workbook's data sources and copy its extracts."""

    def publish(
        name: str, content: Dict[str, Any], connection_type: str
    ) -> Any:
        item, _created = content_publish.publish(
            db,
            cur,
            content_common.KINDS["datasource"],
            {
                "name": name,
                "projectId": project_id,
                "content": content,
                "connectionType": connection_type,
                "overwrite": True,
                "comment": "imported from Tableau",
            },
        )
        return item.id

    def store_parquet(ds_id: int, path: Any) -> None:
        store = stores.get_extract_store()
        key = stores.extract_key(ds_id)
        tmp = store.tmp_path(key)
        shutil.copyfile(path, tmp)
        store.swap(key, tmp)

    registered = register.register_data_sources(
        workbook,
        publish,
        store_parquet,
        name_prefix=workbook_name + " - ",
    )

    for datasource in workbook.get("datasources") or []:
        if not isinstance(datasource, dict):
            continue
        extract = datasource.get("extract")
        published = datasource.get("published")
        published_id = published.get("id") if isinstance(published, dict) else None
        if (
            isinstance(extract, dict)
            and isinstance(published_id, int)
            and not isinstance(published_id, bool)
        ):
            extract["storeKey"] = stores.extract_key(published_id)

    paths.strip_local_paths(workbook)
    return registered


def datasource_publish_content(ds: Dict[str, Any]) -> Optional[dict]:
    """Build publishable content for a live, movable importer data source."""
    if not ds:
        return None

    connection = ds.get("connection") or {}
    if connection.get("kind") == "extract":
        return None

    try:
        description = dsmap.to_engine_description(ds)
    except ValueError:
        return None

    # Sanitising must not mutate the importer object retained by the caller.
    importer = copy.deepcopy(ds)
    content = {
        "datasource": description,
        "importer": importer,
        "calcs": importer.get("calcs") or [],
    }
    paths.strip_local_paths(content)

    # The importer data source is nested rather than exposed through a
    # workbook-level datasources list. A workbook-shaped view sanitises that
    # same copy in place, preventing extract paths from leaking into storage.
    paths.strip_local_paths({"datasources": [importer]})
    return content
