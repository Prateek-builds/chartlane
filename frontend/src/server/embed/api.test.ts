// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { embedApi } from './api';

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
  if (body === undefined) {
    expect(call[1]?.body).toBeUndefined();
  } else {
    expect(JSON.parse(String(call[1]?.body))).toEqual(body);
  }
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(reply());
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('embedApi connected apps', () => {
  it('lists connected apps', async () => {
    await embedApi.embedApps();
    expectLast('GET', '/api/server/admin/embed/apps');
  });

  it('creates a connected app with its allowed domains', async () => {
    const allowedDomains = ['https://portal.example.com', 'https://example.org'];
    await embedApi.createEmbedApp('Executive portal', allowedDomains);
    expectLast('POST', '/api/server/admin/embed/apps', {
      name: 'Executive portal',
      allowedDomains,
    });
  });

  it('patches a connected app without changing the patch body', async () => {
    const patch = {
      name: 'Partner portal',
      allowedDomains: [],
      enabled: false,
    };
    await embedApi.patchEmbedApp('app-123', patch);
    expectLast('PATCH', '/api/server/admin/embed/apps/app-123', patch);
  });

  it('rotates a connected app secret without a request body', async () => {
    await embedApi.rotateEmbedSecret('app-123');
    expectLast('POST', '/api/server/admin/embed/apps/app-123/secret');
  });

  it('deletes a connected app', async () => {
    fetchMock.mockResolvedValueOnce(reply({}, 204, 'No Content'));
    await expect(embedApi.deleteEmbedApp('app-123')).resolves.toBeUndefined();
    expectLast('DELETE', '/api/server/admin/embed/apps/app-123');
  });
});

describe('embedApi domains and configuration', () => {
  it('gets the administrative allowed-domain list', async () => {
    await embedApi.embedDomains();
    expectLast('GET', '/api/server/admin/embed/domains');
  });

  it('replaces the administrative allowed-domain list', async () => {
    const allowedDomains = ['https://portal.example.com'];
    await embedApi.setEmbedDomains(allowedDomains);
    expectLast('PUT', '/api/server/admin/embed/domains', { allowedDomains });
  });

  it('gets the public embed configuration', async () => {
    await embedApi.embedConfig();
    expectLast('GET', '/api/server/embed/config');
  });
});

describe('embedApi authentication', () => {
  it('exchanges a JWT with its origin', async () => {
    await embedApi.embedLogin('signed-jwt', 'https://portal.example.com');
    expectLast('POST', '/api/server/auth/embed/jwt', {
      token: 'signed-jwt',
      origin: 'https://portal.example.com',
    });
  });

  it('preserves a null origin in the JWT exchange body', async () => {
    await embedApi.embedLogin('signed-jwt', null);
    expectLast('POST', '/api/server/auth/embed/jwt', {
      token: 'signed-jwt',
      origin: null,
    });
  });
});
