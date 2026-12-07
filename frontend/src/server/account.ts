// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { request } from './core';

export interface Profile {
  username: string;
  displayName: string;
  email: string | null;
  authSource: string;
  identityManaged: boolean;
  preferences: { timeZone: string; language: string; startPage: string };
  options: { startPages: string[]; languages: string[] };
}

export type ProfilePatch = Partial<{
  displayName: string;
  email: string;
  timeZone: string;
  language: string;
  startPage: string;
}>;

export const accountApi = {
  profile(): Promise<Profile> {
    return request<Profile>('GET', '/auth/profile');
  },

  changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('POST', '/auth/password', { currentPassword, newPassword });
  },

  updateProfile(patch: ProfilePatch): Promise<Profile> {
    return request<Profile>('PATCH', '/auth/profile', patch);
  },
};
