# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for schedules, tasks, jobs, and extract-run history."""
from typing import Any, Dict, Optional

from fastapi import Body, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.jobs import service, tasks_service

router = make_router()


@router.get("/schedules")
def list_schedules(
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return service.list_schedules(db, cur)


@router.post("/schedules", status_code=201)
def create_schedule(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return service.create_schedule_api(db, cur, body)


@router.patch("/schedules/{schedule_id}")
def update_schedule(
    schedule_id: int,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return service.update_schedule(db, cur, schedule_id, body)


@router.delete("/schedules/{schedule_id}")
def delete_schedule(
    schedule_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    service.delete_schedule(db, cur, schedule_id)
    return {"ok": True}


@router.get("/tasks")
def list_tasks(
    kind: Optional[str] = None,
    targetId: Optional[int] = None,
    mine: bool = False,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.list_tasks(
        db,
        cur,
        kind=kind,
        target_id=targetId,
        mine=mine,
    )


@router.post("/tasks", status_code=201)
def create_task(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.create_task(db, cur, body)


@router.patch("/tasks/{task_id}")
def update_task(
    task_id: int,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.update_task(db, cur, task_id, body)


@router.delete("/tasks/{task_id}")
def delete_task(
    task_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    tasks_service.delete_task(db, cur, task_id)
    return {"ok": True}


@router.post("/tasks/{task_id}/run", status_code=202)
def run_task(
    task_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.run_task(db, cur, task_id)


@router.get("/jobs")
def list_jobs(
    status: Optional[str] = None,
    kind: Optional[str] = None,
    limit: Optional[int] = None,
    offset: Optional[int] = None,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.list_jobs(
        db,
        cur,
        status=status,
        kind=kind,
        limit=limit,
        offset=offset,
    )


@router.get("/jobs/{job_id}")
def get_job(
    job_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.get_job(db, cur, job_id)


@router.post("/jobs/{job_id}/cancel")
def cancel_job(
    job_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.cancel_job(db, cur, job_id)


@router.post("/datasources/{datasource_id}/refresh", status_code=202)
def refresh_datasource(
    datasource_id: int,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.refresh_datasource_now(db, cur, datasource_id, body)


@router.get("/datasources/{datasource_id}/extract-runs")
def extract_runs(
    datasource_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
):
    return tasks_service.extract_runs(db, cur, datasource_id)
