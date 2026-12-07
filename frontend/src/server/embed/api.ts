// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { request } from '../core';
import type { Me } from '../types';

export interface ConnectedApp {
  id: string;
  name: string;
  allowedDomains: string[];
  scopes: string[];
  enabled: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  secret?: string;
}

export const embedApi = {
  embedApps(): Promise<ConnectedApp[]> {
    return request<ConnectedApp[]>('GET', '/admin/embed/apps');
  },

  createEmbedApp(
    name: string,
    allowedDomains: string[],
  ): Promise<ConnectedApp> {
    return request<ConnectedApp>('POST', '/admin/embed/apps', {
      name,
      allowedDomains,
    });
  },

  patchEmbedApp(
    id: string,
    patch: {
      name?: string;
      allowedDomains?: string[];
      enabled?: boolean;
    },
  ): Promise<ConnectedApp> {
    return request<ConnectedApp>('PATCH', `/admin/embed/apps/${id}`, patch);
  },

  rotateEmbedSecret(id: string): Promise<{ secret: string }> {
    return request<{ secret: string }>(
      'POST',
      `/admin/embed/apps/${id}/secret`,
    );
  },

  deleteEmbedApp(id: string): Promise<void> {
    return request<void>('DELETE', `/admin/embed/apps/${id}`);
  },

  embedDomains(): Promise<{ allowedDomains: string[] }> {
    return request<{ allowedDomains: string[] }>(
      'GET',
      '/admin/embed/domains',
    );
  },

  setEmbedDomains(
    allowedDomains: string[],
  ): Promise<{ allowedDomains: string[] }> {
    return request<{ allowedDomains: string[] }>(
      'PUT',
      '/admin/embed/domains',
      { allowedDomains },
    );
  },

  embedConfig(): Promise<{ allowedDomains: string[] }> {
    return request<{ allowedDomains: string[] }>('GET', '/embed/config');
  },

  embedLogin(token: string, origin: string | null): Promise<Me> {
    return request<Me>('POST', '/auth/embed/jwt', { token, origin });
  },
};
