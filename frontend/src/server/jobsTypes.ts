// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type ScheduleFrequency = 'hourly' | 'daily' | 'weekly' | 'monthly';
export type TaskKind = 'extract_refresh' | 'subscription' | 'data_alert';
export type TaskTargetType = 'datasource' | 'workbook';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type ExportFormat = 'png' | 'pdf' | 'csv' | 'xlsx' | 'underlying' | 'pptx';

export interface ScheduleRow {
  id: number;
  name: string;
  frequency: ScheduleFrequency;
  timezone: string;
  timeOfDay: string;
  minute: number;
  intervalHours: number;
  weekdays: number[] | null;
  dayOfMonth: number;
  deadlineUtc: string | null;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  taskCount: number;
}

export interface TaskRow {
  id: number;
  kind: TaskKind;
  targetType: TaskTargetType;
  targetId: number;
  targetName: string;
  params: Record<string, unknown>;
  ownerId: number | null;
  ownerName: string | null;
  scheduleId: number | null;
  scheduleName: string | null;
  enabled: boolean;
  lastStatus: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  consecutiveFailures: number;
}

export interface JobRun {
  id: number;
  kind: string;
  status: JobStatus;
  attempts: number;
  runAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  seconds: number | null;
  error: string | null;
  result: Record<string, unknown> | null;
  taskId: number | null;
  scheduleId: number | null;
  deadline: string | null;
}

export interface ExtractRun {
  mode: string;
  status: string;
  rows: number;
  rowsAdded: number;
  started: string | null;
  finished: string | null;
  seconds: number | null;
  error: string | null;
}

export interface CreateScheduleRequest {
  name: string;
  frequency: ScheduleFrequency;
  timezone?: string;
  timeOfDay?: string;
  minute?: number;
  intervalHours?: number;
  weekdays?: number[] | null;
  dayOfMonth?: number;
  deadlineUtc?: string | null;
  enabled?: boolean;
}

export type SchedulePatch = Partial<CreateScheduleRequest>;

export interface CreateTaskRequest {
  kind: TaskKind;
  targetType: TaskTargetType;
  targetId: number;
  params: Record<string, unknown>;
  scheduleId?: number | null;
  ownerId?: number;
}

export interface TaskPatch {
  enabled?: boolean;
  params?: Record<string, unknown>;
  scheduleId?: number | null;
}

export interface ListTasksParams {
  kind?: string;
  targetId?: number;
  mine?: boolean;
}

export interface ListJobsParams {
  status?: string;
  kind?: string;
  limit?: number;
  offset?: number;
}
