# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP route for permission-aware server search."""
from typing import Any, Dict, List

from fastapi import Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server.search import DEFAULT_TYPES, search


router = make_router()


@router.get("/search")
def search_endpoint(
    q: str = "",
    types: str = "",
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    """Search workbooks, data sources, and projects visible to the current user."""
    if not types.strip():
        requested_types = DEFAULT_TYPES
    else:
        requested_types = tuple(
            part.strip() for part in types.split(",") if part.strip()
        )
    return search(db, cur, q, requested_types)
