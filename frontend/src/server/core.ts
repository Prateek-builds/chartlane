// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export class ApiError extends Error {
  status: number;
  detail?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    if (detail !== undefined) {
      this.detail = detail;
    }
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

interface ParsedErrorDetail {
  message: string;
  detail?: Record<string, unknown>;
}

function parseErrorDetail(
  payload: unknown,
  fallback: string,
): ParsedErrorDetail {
  if (typeof payload !== 'object' || payload === null || !('detail' in payload)) {
    return { message: fallback };
  }

  const detail = (payload as { detail?: unknown }).detail;
  if (!detail) {
    return { message: fallback };
  }
  if (typeof detail === 'string') {
    return { message: detail };
  }
  if (typeof detail === 'object' && !Array.isArray(detail)) {
    const objectDetail = detail as Record<string, unknown>;
    const detailMessage = objectDetail.message;
    const detailCode = objectDetail.code;

    return {
      message:
        typeof detailMessage === 'string'
          ? detailMessage
          : typeof detailCode === 'string'
            ? detailCode
            : fallback,
      detail: objectDetail,
    };
  }

  return { message: JSON.stringify(detail) ?? fallback };
}

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch('/api/server' + path, {
    method,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-ChartLane-Client': 'web',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.status === 401 && path !== '/auth/signin') {
    unauthorizedHandler?.();
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();

  if (!response.ok) {
    let message = response.statusText;
    let detail: Record<string, unknown> | undefined;
    if (text.trim() !== '') {
      try {
        const payload: unknown = JSON.parse(text);
        const parsed = parseErrorDetail(payload, message);
        message = parsed.message;
        detail = parsed.detail;
      } catch {
        // Non-JSON error responses use the HTTP status text.
      }
    }
    throw new ApiError(response.status, message, detail);
  }

  if (text.trim() === '') {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

export function qs(
  params: Record<
    string,
    | string
    | number
    | boolean
    | Array<string | number | boolean>
    | undefined
    | null
  >,
): string {
  const parts: string[] = [];

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        parts.push(
          `${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`,
        );
      }
      continue;
    }

    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }

  return parts.length === 0 ? '' : `?${parts.join('&')}`;
}
