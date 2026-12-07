// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { accountApi } from './account';
import { collectionsApi } from './collections';
import { adminApi } from './admin';
import { contentApi } from './content';
import { embedApi } from './embed/api';
import { request } from './core';
import { jobsApi } from './jobs';
import { socialApi } from './social';
import { ssoApi } from './sso';
import type { Me } from './types';

export { ApiError, setUnauthorizedHandler } from './core';

export interface AuthProvider {
  id: string;
  name: string;
}

export interface AuthProvidersResponse {
  providers: AuthProvider[];
}

const authApi = {
  signin(username: string, password: string, site?: string): Promise<Me> {
    return request<Me>('POST', '/auth/signin', { username, password, site });
  },

  signout(): Promise<void> {
    return request<void>('POST', '/auth/signout');
  },

  me(): Promise<Me> {
    return request<Me>('GET', '/auth/me');
  },

  switchSite(site: string): Promise<Me> {
    return request<Me>('POST', '/auth/switch-site', { site });
  },

  providers(): Promise<AuthProvidersResponse> {
    return request<AuthProvidersResponse>('GET', '/auth/providers');
  },
};

export const serverApi = {
  ...authApi,
  ...contentApi,
  ...socialApi,
  ...adminApi,
  ...jobsApi,
  ...ssoApi,
  ...embedApi,
  ...accountApi,
  ...collectionsApi,
};
