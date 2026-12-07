// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { saveCredentials } from './api2';

const CREDENTIALS_REQUIRED = 'credentials_required';
const CREDENTIALS_KEY_PREFIX = `${CREDENTIALS_REQUIRED}:`;

export interface ViewerCredentials {
  user: string;
  password: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function httpStatus(error: unknown): number | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  if (typeof error.status === 'number') {
    return error.status;
  }

  if (
    isRecord(error.response) &&
    typeof error.response.status === 'number'
  ) {
    return error.response.status;
  }

  return undefined;
}

function credentialsDetail(error: unknown): string | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const status = httpStatus(error);
  if (status !== undefined && status !== 403) {
    return undefined;
  }

  // api.ts currently throws Error(detail), without retaining the HTTP status.
  // Honor status metadata when another caller provides it; otherwise the
  // server-issued detail prefix is the available credentials-required signal.
  const candidates = [error.detail, error.message];
  for (const candidate of candidates) {
    if (
      typeof candidate === 'string' &&
      (candidate === CREDENTIALS_REQUIRED ||
        candidate.startsWith(CREDENTIALS_KEY_PREFIX))
    ) {
      return candidate;
    }
  }

  return undefined;
}

export function isCredentialsRequired(error: unknown): boolean {
  return credentialsDetail(error) !== undefined;
}

export function datasourceKeyFromError(error: unknown): string {
  const detail = credentialsDetail(error);
  if (detail === undefined || !detail.startsWith(CREDENTIALS_KEY_PREFIX)) {
    return '';
  }

  return detail.slice(CREDENTIALS_KEY_PREFIX.length).trim();
}

/**
 * Runs an operation, prompting once when the server requests viewer
 * credentials. Cancellation rethrows the original error, and a failure from
 * the retry is allowed to propagate without prompting again.
 */
export async function withCredentialsPrompt<T>(
  run: () => Promise<T>,
  prompt: (key: string) => Promise<ViewerCredentials | null>,
  save: typeof saveCredentials,
): Promise<T> {
  try {
    return await run();
  } catch (error: unknown) {
    if (!isCredentialsRequired(error)) {
      throw error;
    }

    const key = datasourceKeyFromError(error);
    if (!key) {
      throw error;
    }

    const credentials = await prompt(key);
    if (credentials === null) {
      throw error;
    }

    await save(key, credentials.user, credentials.password);
    return run();
  }
}
