// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { startBridge } from './bridge';
import type { BridgeHandlers } from './bridge';

const OWN_ORIGIN = 'https://chartlane.example';
const HOST_ORIGIN = 'https://host.example';
const OTHER_HOST_ORIGIN = 'https://other-host.example';

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('startBridge', () => {
  const stops: Array<() => void> = [];

  afterEach(() => {
    for (const stop of stops.splice(0)) {
      stop();
    }
  });

  function setup(
    options: {
      handlers?: BridgeHandlers;
      allowedOrigins?: string[];
      referrerOrigin?: string | null;
    } = {},
  ) {
    const postMessage = vi.fn();
    const parent = { postMessage } as unknown as Window;

    const bridge = startBridge({
      parent,
      ownOrigin: OWN_ORIGIN,
      allowedOrigins: () =>
        options.allowedOrigins ?? [HOST_ORIGIN, OTHER_HOST_ORIGIN],
      handlers: options.handlers ?? {},
      referrerOrigin: options.referrerOrigin ?? null,
    });

    stops.push(bridge.stop);

    const send = (
      data: unknown,
      origin: string = HOST_ORIGIN,
      source: Window = parent,
    ): void => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data,
          origin,
          source,
        }),
      );
    };

    return { bridge, postMessage, send };
  }

  it('posts ready immediately without data and uses the referrer origin when given', () => {
    const withoutReferrer = setup();

    expect(withoutReferrer.postMessage.mock.calls).toStrictEqual([
      [{ chartlane: 1, event: 'ready' }, '*'],
    ]);

    const withReferrer = setup({ referrerOrigin: HOST_ORIGIN });

    expect(withReferrer.postMessage.mock.calls).toStrictEqual([
      [{ chartlane: 1, event: 'ready' }, HOST_ORIGIN],
    ]);
  });

  it('accepts a valid request, passes its args, and replies to the message origin', async () => {
    const handler = vi.fn((left: number, right: number) => left + right);
    const { postMessage, send } = setup({
      handlers: { sum: handler },
    });

    send(
      {
        chartlane: 1,
        id: 'request-1',
        method: 'sum',
        args: [2, 3],
      },
      OTHER_HOST_ORIGIN,
    );

    await settle();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(2, 3);
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { chartlane: 1, id: 'request-1', result: 5 },
      OTHER_HOST_ORIGIN,
    );
  });

  it('accepts the own origin, defaults args to an empty array, and converts undefined to null', async () => {
    const handler = vi.fn(() => undefined);
    const { postMessage, send } = setup({
      handlers: { ping: handler },
      allowedOrigins: [],
    });

    send(
      {
        chartlane: 1,
        id: 'request-own-origin',
        method: 'ping',
        args: 'not-an-array',
      },
      OWN_ORIGIN,
    );

    await settle();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith();
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { chartlane: 1, id: 'request-own-origin', result: null },
      OWN_ORIGIN,
    );
  });

  it('silently ignores a message from a disallowed origin', async () => {
    const handler = vi.fn();
    const { postMessage, send } = setup({
      handlers: { run: handler },
      allowedOrigins: [HOST_ORIGIN],
    });

    send(
      { chartlane: 1, id: 'wrong-origin', method: 'run' },
      'https://malicious.example',
    );

    await settle();

    expect(handler).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('silently ignores a message whose source is not the parent', async () => {
    const handler = vi.fn();
    const { postMessage, send } = setup({
      handlers: { run: handler },
    });
    const otherSource = { postMessage: vi.fn() } as unknown as Window;

    send(
      { chartlane: 1, id: 'wrong-source', method: 'run' },
      HOST_ORIGIN,
      otherSource,
    );

    await settle();

    expect(handler).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('silently ignores a request without the numeric chartlane flag', async () => {
    const handler = vi.fn();
    const { postMessage, send } = setup({
      handlers: { run: handler },
    });

    send({ id: 'missing-flag', method: 'run' });
    send({ chartlane: '1', id: 'string-flag', method: 'run' });

    await settle();

    expect(handler).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('silently ignores malformed payloads', async () => {
    const handler = vi.fn();
    const { postMessage, send } = setup({
      handlers: { run: handler },
    });

    const payloads: unknown[] = [
      null,
      'request',
      42,
      { chartlane: 1, id: 7, method: 'run' },
      { chartlane: 1, id: 'invalid-method', method: 7 },
      { chartlane: 1, id: 'missing-method' },
    ];

    for (const payload of payloads) {
      send(payload);
    }

    await settle();

    expect(handler).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('answers unknown and inherited method names with Unknown method', async () => {
    const { postMessage, send } = setup({
      handlers: { known: vi.fn() },
    });

    send({ chartlane: 1, id: 'unknown-1', method: 'missing' });
    send({ chartlane: 1, id: 'unknown-2', method: 'toString' });

    await settle();

    expect(postMessage).toHaveBeenCalledTimes(3);
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { chartlane: 1, id: 'unknown-1', error: 'Unknown method' },
      HOST_ORIGIN,
    );
    expect(postMessage).toHaveBeenNthCalledWith(
      3,
      { chartlane: 1, id: 'unknown-2', error: 'Unknown method' },
      HOST_ORIGIN,
    );
  });

  it('posts a handler error message to the request origin', async () => {
    const handler = vi.fn(() => {
      throw new Error('boom');
    });
    const { postMessage, send } = setup({
      handlers: { fail: handler },
    });

    send(
      { chartlane: 1, id: 'failed-request', method: 'fail' },
      OTHER_HOST_ORIGIN,
    );

    await settle();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { chartlane: 1, id: 'failed-request', error: 'boom' },
      OTHER_HOST_ORIGIN,
    );
  });

  it('awaits an asynchronous handler before posting its result', async () => {
    let resolveHandler!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      resolveHandler = resolve;
    });
    const handler = vi.fn(() => pending);
    const { postMessage, send } = setup({
      handlers: { asynchronous: handler },
    });

    send({
      chartlane: 1,
      id: 'async-request',
      method: 'asynchronous',
    });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);

    resolveHandler('finished');
    await settle();

    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      { chartlane: 1, id: 'async-request', result: 'finished' },
      HOST_ORIGIN,
    );
  });

  it('does not emit before an accepted message and emits to the last accepted origin afterwards', async () => {
    const handler = vi.fn(() => 'ok');
    const { bridge, postMessage, send } = setup({
      handlers: { run: handler },
    });

    bridge.emit('firstinteractive');
    expect(postMessage).toHaveBeenCalledTimes(1);

    send(
      { chartlane: 1, id: 'accepted', method: 'run' },
      OTHER_HOST_ORIGIN,
    );
    await settle();

    const eventData = { field: 'Region', values: ['West'] };
    bridge.emit('filterchanged', eventData);

    expect(postMessage).toHaveBeenCalledTimes(3);
    expect(postMessage).toHaveBeenNthCalledWith(
      3,
      { chartlane: 1, event: 'filterchanged', data: eventData },
      OTHER_HOST_ORIGIN,
    );
  });

  it('stop removes the global message listener', async () => {
    const handler = vi.fn();
    const { bridge, postMessage, send } = setup({
      handlers: { run: handler },
    });

    bridge.stop();
    send({ chartlane: 1, id: 'after-stop', method: 'run' });

    await settle();

    expect(handler).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });
});
