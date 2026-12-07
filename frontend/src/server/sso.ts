// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { request } from './core';

export type SsoProtocol = 'saml' | 'oidc';

export interface SsoProvider {
  protocol: SsoProtocol;
  label: string;
  loginUrl: string;
}

export interface SsoView {
  enabled: boolean;
  configured: boolean;
  config: Record<string, any>;
}

export interface SsoOverview {
  saml: SsoView;
  oidc: SsoView;
}

export interface SamlMetadataFields {
  idpEntityId: string;
  idpSsoUrl: string;
  idpCertificate: string;
}

export interface OidcDiscovery {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
}

export const ssoApi = {
  async ssoProviders(): Promise<SsoProvider[]> {
    const response = await request<{ providers: SsoProvider[] }>(
      'GET',
      '/auth/sso/providers',
    );
    return response.providers;
  },

  ssoOverview(): Promise<SsoOverview> {
    return request<SsoOverview>('GET', '/admin/sso');
  },

  saveSso(
    protocol: SsoProtocol,
    enabled: boolean,
    config: Record<string, unknown>,
  ): Promise<SsoView> {
    return request<SsoView>('PUT', `/admin/sso/${protocol}`, {
      enabled,
      config,
    });
  },

  parseSamlMetadata(xml: string): Promise<SamlMetadataFields> {
    return request<SamlMetadataFields>('POST', '/admin/sso/saml/idp-metadata', {
      xml,
    });
  },

  discoverOidc(url: string): Promise<OidcDiscovery> {
    return request<OidcDiscovery>('POST', '/admin/sso/oidc/discover', { url });
  },
};
