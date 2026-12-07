// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type BridgeHandlers = Record<string, (...args: any[]) => unknown>;

function errorMessage(error: unknown): string {
  let message: unknown = error;

  if (error instanceof Error) {
    message = error.message;
  } else if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error
  ) {
    message = (error as { message: unknown }).message;
  }

  return String(message);
}

export function startBridge(opts: {
  parent: Window;
  ownOrigin: string;
  allowedOrigins: () => string[];
  handlers: BridgeHandlers;
  referrerOrigin?: string | null;
}): {
  emit: (event: string, data?: unknown) => void;
  stop: () => void;
} {
  let lastOrigin: string | null = null;

  const onMessage = (event: MessageEvent): void => {
    if (event.source !== opts.parent) {
      return;
    }

    if (
      event.origin !== opts.ownOrigin &&
      !opts.allowedOrigins().includes(event.origin)
    ) {
      return;
    }

    const data: unknown = event.data;
    if (data === null || typeof data !== 'object') {
      return;
    }

    const request = data as Record<string, unknown>;
    const id = request.id;
    const method = request.method;

    if (
      request.chartlane !== 1 ||
      typeof id !== 'string' ||
      typeof method !== 'string'
    ) {
      return;
    }

    lastOrigin = event.origin;

    if (!Object.prototype.hasOwnProperty.call(opts.handlers, method)) {
      opts.parent.postMessage(
        { chartlane: 1, id, error: 'Unknown method' },
        event.origin,
      );
      return;
    }

    const handler = opts.handlers[method]!;
    const args = Array.isArray(request.args) ? request.args : [];

    void (async () => {
      let result: unknown;

      try {
        result = await handler(...args);
      } catch (error) {
        opts.parent.postMessage(
          { chartlane: 1, id, error: errorMessage(error) },
          event.origin,
        );
        return;
      }

      opts.parent.postMessage(
        {
          chartlane: 1,
          id,
          result: result === undefined ? null : result,
        },
        event.origin,
      );
    })();
  };

  window.addEventListener('message', onMessage);

  opts.parent.postMessage(
    { chartlane: 1, event: 'ready' },
    opts.referrerOrigin ?? '*',
  );

  return {
    emit(event: string, data?: unknown): void {
      const origin = lastOrigin;
      if (origin === null) {
        return;
      }

      opts.parent.postMessage({ chartlane: 1, event, data }, origin);
    },

    stop(): void {
      window.removeEventListener('message', onMessage);
    },
  };
}
