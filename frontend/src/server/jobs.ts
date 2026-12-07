// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { qs, request } from './core';
import type {
  CreateScheduleRequest,
  CreateTaskRequest,
  ExportFormat,
  ExtractRun,
  JobRun,
  ListJobsParams,
  ListTasksParams,
  SchedulePatch,
  ScheduleRow,
  TaskPatch,
  TaskRow,
} from './jobsTypes';

export const jobsApi = {
  schedules(): Promise<ScheduleRow[]> {
    return request<ScheduleRow[]>('GET', '/schedules');
  },

  createSchedule(body: CreateScheduleRequest): Promise<ScheduleRow> {
    return request<ScheduleRow>('POST', '/schedules', body);
  },

  updateSchedule(id: number, patch: SchedulePatch): Promise<ScheduleRow> {
    return request<ScheduleRow>('PATCH', `/schedules/${id}`, patch);
  },

  deleteSchedule(id: number): Promise<void> {
    return request<void>('DELETE', `/schedules/${id}`);
  },

  tasks(params: ListTasksParams = {}): Promise<TaskRow[]> {
    return request<TaskRow[]>(
      'GET',
      `/tasks${qs({
        kind: params.kind,
        targetId: params.targetId,
        mine: params.mine,
      })}`,
    );
  },

  createTask(body: CreateTaskRequest): Promise<TaskRow> {
    return request<TaskRow>('POST', '/tasks', body);
  },

  updateTask(id: number, patch: TaskPatch): Promise<TaskRow> {
    return request<TaskRow>('PATCH', `/tasks/${id}`, patch);
  },

  deleteTask(id: number): Promise<void> {
    return request<void>('DELETE', `/tasks/${id}`);
  },

  runTask(id: number): Promise<JobRun> {
    return request<JobRun>('POST', `/tasks/${id}/run`);
  },

  jobs(params: ListJobsParams = {}): Promise<JobRun[]> {
    return request<JobRun[]>(
      'GET',
      `/jobs${qs({
        status: params.status,
        kind: params.kind,
        limit: params.limit,
        offset: params.offset,
      })}`,
    );
  },

  getJob(id: number): Promise<JobRun> {
    return request<JobRun>('GET', `/jobs/${id}`);
  },

  cancelJob(id: number): Promise<JobRun> {
    return request<JobRun>('POST', `/jobs/${id}/cancel`);
  },

  refreshDatasource(
    datasourceId: number,
    body: { mode: 'full' | 'incremental'; key?: string },
  ): Promise<JobRun> {
    return request<JobRun>('POST', `/datasources/${datasourceId}/refresh`, body);
  },

  extractRuns(datasourceId: number): Promise<ExtractRun[]> {
    return request<ExtractRun[]>(
      'GET',
      `/datasources/${datasourceId}/extract-runs`,
    );
  },

  exportUrl(
    workbookId: number,
    view: string,
    format: ExportFormat,
    filters?: string,
  ): string {
    return `/api/server/workbooks/${workbookId}/views/${encodeURIComponent(
      view,
    )}/export${qs(filters ? { format, filters } : { format })}`;
  },
};
