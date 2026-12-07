// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from './core';
import { ApiError, serverApi, setUnauthorizedHandler } from './serverApi';
import type { PermissionRule } from './types';

vi.stubGlobal('fetch', vi.fn());
const fetchMock = vi.mocked(globalThis.fetch);

function reply(body: unknown = {}, status = 200, statusText = ''): Response {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: { get: () => 'application/json' },
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(text),
  } as unknown as Response;
}

function expectLast(method: string, url: string, body?: unknown): void {
  const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  expect(call[0]).toBe(url);
  expect(call[1]).toMatchObject({ method });
  if (body !== undefined) {
    expect(JSON.parse(String(call[1]?.body))).toEqual(body);
  }
}

function lastUrl(): URL {
  const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  return new URL(String(call[0]), 'http://chartlane.test');
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(reply());
  setUnauthorizedHandler(() => undefined);
});
afterAll(() => {
  setUnauthorizedHandler(() => undefined);
  vi.unstubAllGlobals();
});

describe('request', () => {
  it('prefixes URLs and sends credentials, JSON and client headers', async () => {
    const body = { username: 'ada', password: 'secret' };
    fetchMock.mockResolvedValueOnce(reply({ ok: true }));
    await request('POST', '/auth/signin', body);
    expect(fetchMock).toHaveBeenCalledWith('/api/server/auth/signin', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-ChartLane-Client': 'web' },
      body: JSON.stringify(body),
    });
  });

  it('throws ApiError with the response detail and status', async () => {
    fetchMock.mockResolvedValueOnce(reply({ detail: 'Invalid username or password' }, 401, 'Unauthorized'));
    const error = await serverApi.signin('ada', 'bad').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, message: 'Invalid username or password' });
  });

  it('uses object detail messages and preserves the whole detail object', async () => {
    const detail = {
      code: 'WORKBOOK_NOT_FOUND',
      message: 'Workbook 5 was not found',
      itemId: 5,
      context: { projectId: 2 },
    };
    fetchMock.mockResolvedValueOnce(reply({ detail }, 404, 'Not Found'));

    const error = await request<void>('GET', '/workbooks/5').catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 404,
      message: 'Workbook 5 was not found',
      detail,
    });
  });

  it('falls back from object detail messages to codes and status text', async () => {
    const codedDetail = { code: 'VALIDATION_FAILED', fields: ['name'] };
    fetchMock.mockResolvedValueOnce(
      reply({ detail: codedDetail }, 422, 'Unprocessable Entity'),
    );
    const codedError = await request<void>('GET', '/coded-error').catch(
      (caught: unknown) => caught,
    );
    expect(codedError).toMatchObject({
      status: 422,
      message: 'VALIDATION_FAILED',
      detail: codedDetail,
    });

    const detailWithoutMessage = { reason: 'unavailable' };
    fetchMock.mockResolvedValueOnce(
      reply({ detail: detailWithoutMessage }, 503, 'Service Unavailable'),
    );
    const statusTextError = await request<void>('GET', '/status-text-error').catch(
      (caught: unknown) => caught,
    );
    expect(statusTextError).toMatchObject({
      status: 503,
      message: 'Service Unavailable',
      detail: detailWithoutMessage,
    });
  });

  it('returns undefined for 204 responses', async () => {
    fetchMock.mockResolvedValueOnce(reply(undefined, 204, 'No Content'));
    await expect(request<void>('DELETE', '/projects/4')).resolves.toBeUndefined();
  });

  it('handles unauthorized responses except during sign-in', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    fetchMock.mockResolvedValue(reply({ detail: 'Sign in required' }, 401, 'Unauthorized'));
    await expect(serverApi.me()).rejects.toThrow(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(serverApi.signin('ada', 'bad')).rejects.toThrow(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('URLs and query strings', () => {
  it('builds workbook list queries, omitting undefined and retaining zero', async () => {
    await serverApi.listWorkbooks({
      projectId: undefined,
      q: 'R&D 100%',
      sort: 'updated',
      limit: 0,
      offset: undefined,
    });
    const url = lastUrl();
    expect(url.pathname).toBe('/api/server/workbooks');
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'R&D 100%', sort: 'updated', limit: '0' });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/q=R%26D(?:%20|\+)100%25/);
  });

  it('builds usage-log queries without undefined values', async () => {
    await serverApi.usageLog({ userId: undefined, action: 'data export', limit: 25 });
    const url = lastUrl();
    expect(url.pathname).toBe('/api/server/usage-log');
    expect(Object.fromEntries(url.searchParams)).toEqual({ action: 'data export', limit: '25' });
  });

  it('encodes search text and joins result types', async () => {
    await serverApi.search('sales & ops', ['workbook', 'datasource']);
    const url = lastUrl();
    expect(url.pathname).toBe('/api/server/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'sales & ops', types: 'workbook,datasource' });
  });

  it('returns download and thumbnail URLs without fetching', () => {
    expect(serverApi.downloadUrl('workbooks', 5)).toBe('/api/server/workbooks/5/download');
    expect(serverApi.downloadUrl('workbooks', 5, 2)).toBe('/api/server/workbooks/5/download?revision=2');
    expect(serverApi.thumbnailUrl('datasources', 8)).toBe('/api/server/datasources/8/thumbnail');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('API method groups', () => {
  it('uses auth methods and paths', async () => {
    await serverApi.signout();
    expectLast('POST', '/api/server/auth/signout');
    await serverApi.switchSite('east');
    expectLast('POST', '/api/server/auth/switch-site', { site: 'east' });
    await serverApi.providers();
    expectLast('GET', '/api/server/auth/providers');
  });

  it('uses project methods and paths', async () => {
    await serverApi.createProject({ name: 'Sales', parentId: 2 });
    expectLast('POST', '/api/server/projects', { name: 'Sales', parentId: 2 });
    await serverApi.updateProject(3, { description: 'Team' });
    expectLast('PATCH', '/api/server/projects/3', { description: 'Team' });
    await serverApi.deleteProject(3);
    expectLast('DELETE', '/api/server/projects/3');
  });

  it('uses permission methods, paths and rule bodies', async () => {
    const rules: PermissionRule[] = [
      { granteeType: 'user', granteeId: 2, capabilities: { Read: 'allow' } },
    ];
    await serverApi.putPermissions('workbooks', 5, rules);
    expectLast('PUT', '/api/server/workbooks/5/permissions', { rules });
    await serverApi.putDefaultPermissions(2, 'datasources', rules);
    expectLast('PUT', '/api/server/projects/2/default-permissions/datasources', { rules });
    await serverApi.effective('projects', 2, 9);
    expectLast('GET', '/api/server/projects/2/permissions/effective?userId=9');
  });

  it('uses workbook content and revision paths', async () => {
    await serverApi.getContent(5, 2);
    expectLast('GET', '/api/server/workbooks/5/content?revision=2');
    await serverApi.saveContent(5, { sheets: {} }, 'update');
    expectLast('PUT', '/api/server/workbooks/5/content', { content: { sheets: {} }, comment: 'update' });
    await serverApi.restoreRevision(5, 2);
    expectLast('POST', '/api/server/workbooks/5/revisions/2/restore');
  });

  it('uses datasource methods and paths', async () => {
    await serverApi.certify(8, true, 'Approved');
    expectLast('POST', '/api/server/datasources/8/certify', { certified: true, note: 'Approved' });
    await serverApi.datasourceUsage(8);
    expectLast('GET', '/api/server/datasources/8/usage');
    await serverApi.patchDatasource(8, { connectionType: 'postgres' });
    expectLast('PATCH', '/api/server/datasources/8', { connectionType: 'postgres' });
  });

  it('uses shared move and delete paths', async () => {
    await serverApi.moveItem('workbooks', 5, 9);
    expectLast('POST', '/api/server/workbooks/5/move', { projectId: 9 });
    await serverApi.deleteItem('datasources', 8);
    expectLast('DELETE', '/api/server/datasources/8');
  });

  it('uses social methods and paths', async () => {
    await serverApi.addFavorite('workbook', 5);
    expectLast('PUT', '/api/server/favorites/workbook/5');
    await serverApi.logView('workbook', 5);
    expectLast('POST', '/api/server/usage', { itemType: 'workbook', itemId: 5, action: 'view' });
    await serverApi.addComment(5, 'Looks good', 'Sheet 1');
    expectLast('POST', '/api/server/workbooks/5/comments', { body: 'Looks good', viewName: 'Sheet 1' });
  });

  it('uses admin user, group and site paths', async () => {
    await serverApi.setPassword(3, 'new-password');
    expectLast('POST', '/api/server/users/3/password', { password: 'new-password' });
    await serverApi.setGroupMembers(4, [1, 2]);
    expectLast('PUT', '/api/server/groups/4/members', { userIds: [1, 2] });
    await serverApi.createSite({ name: 'East', contentUrl: 'east' });
    expectLast('POST', '/api/server/sites', { name: 'East', contentUrl: 'east' });
  });
});
