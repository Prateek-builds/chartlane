// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { qs, request } from './core';
import type {
  WorkbookView,
  ContentKind,
  CreateProjectRequest,
  DatasourceDetail,
  DatasourcePatch,
  DatasourceSummary,
  DatasourceUsage,
  EffectivePermissions,
  FilterValues,
  ListDatasourcesParams,
  ListWorkbooksParams,
  Page,
  PermissionKind,
  PermissionRule,
  PermissionsInfo,
  Project,
  ProjectPatch,
  PublishWorkbookRequest,
  Revision,
  TagCount,
  ViewFilterField,
  WorkbookDetail,
  WorkbookPatch,
  WorkbookSummary,
} from './types';

export const contentApi = {
  listProjects(): Promise<Project[]> {
    return request<Project[]>('GET', '/projects');
  },

  createProject(body: CreateProjectRequest): Promise<Project> {
    return request<Project>('POST', '/projects', body);
  },

  updateProject(id: number, patch: ProjectPatch): Promise<Project> {
    return request<Project>('PATCH', `/projects/${id}`, patch);
  },

  deleteProject(id: number): Promise<void> {
    return request<void>('DELETE', `/projects/${id}`);
  },

  getPermissions(kind: PermissionKind, id: number): Promise<PermissionsInfo> {
    return request<PermissionsInfo>('GET', `/${kind}/${id}/permissions`);
  },

  putPermissions(
    kind: PermissionKind,
    id: number,
    rules: PermissionRule[],
  ): Promise<PermissionsInfo> {
    return request<PermissionsInfo>('PUT', `/${kind}/${id}/permissions`, { rules });
  },

  getDefaultPermissions(
    projectId: number,
    kind: ContentKind,
  ): Promise<PermissionsInfo> {
    return request<PermissionsInfo>(
      'GET',
      `/projects/${projectId}/default-permissions/${kind}`,
    );
  },

  putDefaultPermissions(
    projectId: number,
    kind: ContentKind,
    rules: PermissionRule[],
  ): Promise<PermissionsInfo> {
    return request<PermissionsInfo>(
      'PUT',
      `/projects/${projectId}/default-permissions/${kind}`,
      { rules },
    );
  },

  effective(
    kind: PermissionKind,
    id: number,
    userId?: number,
  ): Promise<EffectivePermissions> {
    return request<EffectivePermissions>(
      'GET',
      `/${kind}/${id}/permissions/effective${qs({ userId })}`,
    );
  },

  listWorkbooks(
    params: ListWorkbooksParams = {},
  ): Promise<Page<WorkbookSummary>> {
    return request<Page<WorkbookSummary>>(
      'GET',
      `/workbooks${qs({ ...params })}`,
    );
  },

  getWorkbook(id: number): Promise<WorkbookDetail> {
    return request<WorkbookDetail>('GET', `/workbooks/${id}`);
  },

  getContent(id: number, revision?: number): Promise<unknown> {
    return request<unknown>(
      'GET',
      `/workbooks/${id}/content${qs({ revision })}`,
    );
  },

  viewFilters(workbookId: number, view: string): Promise<ViewFilterField[]> {
    return request<ViewFilterField[]>(
      'GET',
      `/workbooks/${workbookId}/views/${encodeURIComponent(view)}/filters`,
    );
  },

  filterValues(
    workbookId: number,
    view: string,
    field: string,
    limit?: number,
  ): Promise<FilterValues> {
    return request<FilterValues>(
      'GET',
      `/workbooks/${workbookId}/views/${encodeURIComponent(view)}/filter-values${qs({ field, limit })}`,
    );
  },

  saveContent(
    id: number,
    content: unknown,
    comment?: string,
  ): Promise<WorkbookDetail> {
    return request<WorkbookDetail>('PUT', `/workbooks/${id}/content`, {
      content,
      comment,
    });
  },

  setViewTags(workbookId: number, view: string, tags: string[]): Promise<WorkbookView> {
    return request<WorkbookView>('PUT', `/workbooks/${workbookId}/views/${encodeURIComponent(view)}/tags`, { tags });
  },

  datasourceContent(id: number): Promise<Record<string, unknown>> {
    return request<Record<string, unknown>>('GET', `/datasources/${id}/content`);
  },

  saveDatasourceContent(id: number, content: unknown, comment?: string): Promise<unknown> {
    return request<unknown>('PUT', `/datasources/${id}/content`, { content, comment });
  },

  revisions(id: number, kind: 'workbooks' | 'datasources' = 'workbooks'): Promise<Revision[]> {
    return request<Revision[]>('GET', `/${kind}/${id}/revisions`);
  },

  restoreRevision(id: number, n: number, kind: 'workbooks' | 'datasources' = 'workbooks'): Promise<WorkbookDetail> {
    return request<WorkbookDetail>(
      'POST',
      `/${kind}/${id}/revisions/${n}/restore`,
    );
  },

  patchWorkbook(id: number, patch: WorkbookPatch): Promise<WorkbookDetail> {
    return request<WorkbookDetail>('PATCH', `/workbooks/${id}`, patch);
  },

  publishWorkbook(body: PublishWorkbookRequest): Promise<WorkbookDetail> {
    return request<WorkbookDetail>('POST', '/workbooks/publish', body);
  },

  downloadUrl(kind: ContentKind, id: number, revision?: number, format?: 'twb' | 'twbx'): string {
    return `/api/server/${kind}/${id}/download${qs({ revision, format })}`;
  },

  shareView(
    workbookId: number,
    body: { view: string; recipients: string[]; message?: string },
  ): Promise<{ sent: number; results: Array<{ recipient: string; status: string }> }> {
    return request('POST', `/workbooks/${workbookId}/share`, body);
  },

  thumbnailUrl(kind: ContentKind, id: number): string {
    return `/api/server/${kind}/${id}/thumbnail`;
  },

  listDatasources(
    params: ListDatasourcesParams = {},
  ): Promise<Page<DatasourceSummary>> {
    return request<Page<DatasourceSummary>>(
      'GET',
      `/datasources${qs({ ...params })}`,
    );
  },

  getDatasource(id: number): Promise<DatasourceDetail> {
    return request<DatasourceDetail>('GET', `/datasources/${id}`);
  },

  certify(
    id: number,
    certified: boolean,
    note?: string,
  ): Promise<DatasourceDetail> {
    return request<DatasourceDetail>('POST', `/datasources/${id}/certify`, {
      certified,
      note,
    });
  },

  datasourceUsage(id: number): Promise<DatasourceUsage> {
    return request<DatasourceUsage>('GET', `/datasources/${id}/usage`);
  },

  patchDatasource(
    id: number,
    patch: DatasourcePatch,
  ): Promise<DatasourceDetail> {
    return request<DatasourceDetail>('PATCH', `/datasources/${id}`, patch);
  },

  publishDatasource(
    body: PublishWorkbookRequest & { connectionType?: string },
  ): Promise<DatasourceDetail> {
    return request<DatasourceDetail>('POST', '/datasources/publish', body);
  },

  moveItem(kind: ContentKind, id: number, projectId: number): Promise<void> {
    return request<void>('POST', `/${kind}/${id}/move`, { projectId });
  },

  copyItem(
    kind: 'workbooks' | 'datasources',
    id: number,
    body: { name?: string; projectId?: number },
  ): Promise<WorkbookDetail | DatasourceDetail> {
    return request<WorkbookDetail | DatasourceDetail>(
      'POST',
      `/${kind}/${id}/copy`,
      body,
    );
  },

  deleteItem(kind: ContentKind, id: number): Promise<void> {
    return request<void>('DELETE', `/${kind}/${id}`);
  },

  tags(type: 'workbook' | 'datasource' = 'workbook'): Promise<TagCount[]> {
    return request<TagCount[]>('GET', `/tags${qs({ type })}`);
  },
};
