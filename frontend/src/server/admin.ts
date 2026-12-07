// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { qs, request } from './core';
import type {
  CreateSiteRequest,
  CreateUserRequest,
  GroupPatch,
  GroupRow,
  SitePatch,
  SiteRow,
  UsageEvent,
  UsageLogParams,
  UserPatch,
  UserRow,
  UsersParams,
} from './types';

export interface ServerStatus {
  generatedAt: string;
  health: {
    database: string;
    databaseKind: string;
    draining: boolean;
    smtpConfigured: boolean;
    renderAvailable: boolean;
    thumbnails: boolean;
    hyper: boolean;
  };
  process: {
    pid: number;
    python: string;
    platform: string;
    uptimeSeconds: number;
    maxRssMb: number;
    threads: number;
    cpuCount: number | null;
    loadAverage: number[] | null;
  };
  jobs: {
    counts: Record<string, number>;
    last24h: { succeeded: number; failed: number };
    oldestQueuedAgeSeconds: number | null;
    overdue: number;
    runningByKind: Record<string, number>;
    recentFailures: Array<{ id: number; kind: string; error: string; finishedAt: string | null }>;
  };
  workers: {
    active: Array<{ id: string; runningJobs: number; leaseUntil: string | null; leaseExpired: boolean }>;
    lastJobFinishedAt: string | null;
  };
  content: Record<string, number>;
}

export const adminApi = {
  serverStatus(): Promise<ServerStatus> {
    return request<ServerStatus>('GET', '/admin/status');
  },

  users(params?: UsersParams): Promise<UserRow[]> {
    return request<UserRow[]>(
      'GET',
      `/users${qs({ search: params?.search, role: params?.role })}`,
    );
  },

  createUser(body: CreateUserRequest): Promise<UserRow> {
    return request<UserRow>('POST', '/users', body);
  },

  patchUser(id: number, patch: UserPatch): Promise<UserRow> {
    return request<UserRow>('PATCH', `/users/${id}`, patch);
  },

  deleteUser(id: number): Promise<void> {
    return request<void>('DELETE', `/users/${id}`);
  },

  setPassword(id: number, password: string): Promise<void> {
    return request<void>('POST', `/users/${id}/password`, { password });
  },

  groups(): Promise<GroupRow[]> {
    return request<GroupRow[]>('GET', '/groups');
  },

  createGroup(name: string): Promise<GroupRow> {
    return request<GroupRow>('POST', '/groups', { name });
  },

  patchGroup(id: number, patch: GroupPatch): Promise<GroupRow> {
    return request<GroupRow>('PATCH', `/groups/${id}`, patch);
  },

  deleteGroup(id: number): Promise<void> {
    return request<void>('DELETE', `/groups/${id}`);
  },

  groupMembers(id: number): Promise<UserRow[]> {
    return request<UserRow[]>('GET', `/groups/${id}/members`);
  },

  setGroupMembers(id: number, userIds: number[]): Promise<void> {
    return request<void>('PUT', `/groups/${id}/members`, { userIds });
  },

  sites(): Promise<SiteRow[]> {
    return request<SiteRow[]>('GET', '/sites');
  },

  createSite(body: CreateSiteRequest): Promise<SiteRow> {
    return request<SiteRow>('POST', '/sites', body);
  },

  patchSite(id: number, patch: SitePatch): Promise<SiteRow> {
    return request<SiteRow>('PATCH', `/sites/${id}`, patch);
  },

  deleteSite(id: number): Promise<void> {
    return request<void>('DELETE', `/sites/${id}`);
  },

  usageLog(params?: UsageLogParams): Promise<UsageEvent[]> {
    return request<UsageEvent[]>(
      'GET',
      `/usage-log${qs({
        userId: params?.userId,
        action: params?.action,
        limit: params?.limit,
      })}`,
    );
  },
};
