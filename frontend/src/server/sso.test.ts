// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ssoApi } from './sso';
import type {
  OidcDiscovery,
  SamlMetadataFields,
  SsoOverview,
  SsoProvider,
  SsoView,
} from './sso';

vi.stubGlobal('fetch', vi.fn());
const fetchMock = vi.mocked(globalThis.fetch);

function reply(body: unknown): Response {
  const text = JSON.stringify(body);
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json' },
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(text),
  } as unknown as Response;
}

function expectLast(method: string, url: string, body?: unknown): void {
  expect(fetchMock).toHaveBeenCalledTimes(1);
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
  fetchMock.mockResolvedValue(reply({}));
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('ssoApi', () => {
  it('gets SSO providers and returns the providers array', async () => {
    const providers: SsoProvider[] = [
      {
        protocol: 'saml',
        label: 'Corporate SAML',
        loginUrl: '/api/server/auth/sso/saml/login',
      },
      {
        protocol: 'oidc',
        label: 'Corporate OIDC',
        loginUrl: '/api/server/auth/sso/oidc/login',
      },
    ];
    fetchMock.mockResolvedValueOnce(reply({ providers }));

    await expect(ssoApi.ssoProviders()).resolves.toEqual(providers);
    expectLast('GET', '/api/server/auth/sso/providers');
  });

  it('gets the SSO overview without a request body', async () => {
    const overview: SsoOverview = {
      saml: {
        enabled: true,
        configured: true,
        config: { idpEntityId: 'https://saml.example.com' },
      },
      oidc: {
        enabled: false,
        configured: true,
        config: { clientId: 'chartlane', hasClientSecret: true },
      },
    };
    fetchMock.mockResolvedValueOnce(reply(overview));

    await expect(ssoApi.ssoOverview()).resolves.toEqual(overview);
    expectLast('GET', '/api/server/admin/sso');
  });

  it('saves SSO settings with the enabled flag and configuration', async () => {
    const config: Record<string, unknown> = {
      clientId: 'chartlane',
      issuer: 'https://oidc.example.com',
    };
    const view: SsoView = {
      enabled: true,
      configured: true,
      config: { ...config, hasClientSecret: true },
    };
    fetchMock.mockResolvedValueOnce(reply(view));

    await expect(ssoApi.saveSso('oidc', true, config)).resolves.toEqual(view);
    expectLast('PUT', '/api/server/admin/sso/oidc', {
      enabled: true,
      config,
    });
  });

  it('posts SAML metadata XML for parsing', async () => {
    const xml = '<EntityDescriptor entityID="https://saml.example.com" />';
    const fields: SamlMetadataFields = {
      idpEntityId: 'https://saml.example.com',
      idpSsoUrl: 'https://saml.example.com/sso',
      idpCertificate: 'certificate-contents',
    };
    fetchMock.mockResolvedValueOnce(reply(fields));

    await expect(ssoApi.parseSamlMetadata(xml)).resolves.toEqual(fields);
    expectLast('POST', '/api/server/admin/sso/saml/idp-metadata', { xml });
  });

  it('posts an OIDC discovery URL', async () => {
    const url = 'https://oidc.example.com/.well-known/openid-configuration';
    const discovery: OidcDiscovery = {
      issuer: 'https://oidc.example.com',
      authorizationEndpoint: 'https://oidc.example.com/authorize',
      tokenEndpoint: 'https://oidc.example.com/token',
      jwksUri: 'https://oidc.example.com/jwks',
    };
    fetchMock.mockResolvedValueOnce(reply(discovery));

    await expect(ssoApi.discoverOidc(url)).resolves.toEqual(discovery);
    expectLast('POST', '/api/server/admin/sso/oidc/discover', { url });
  });
});
