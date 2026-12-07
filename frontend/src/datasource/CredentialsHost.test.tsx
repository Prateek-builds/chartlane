// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { askCredentials, CredentialsHost } from './CredentialsHost';
import type { ViewerCredentials } from './credentials';

afterEach(() => {
  cleanup();
});

function requestPrompt(key: string): Promise<ViewerCredentials | null> {
  let request!: Promise<ViewerCredentials | null>;
  act(() => {
    request = askCredentials(key);
  });
  return request;
}

function enterCredentials(user: string, password: string): void {
  fireEvent.change(screen.getByLabelText('User'), {
    target: { value: user },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: password },
  });
}

describe('CredentialsHost', () => {
  it('resolves null when no host is registered', async () => {
    await expect(askCredentials('ds1')).resolves.toBeNull();
  });

  it('shows the requested datasource and resolves submitted credentials', async () => {
    render(<CredentialsHost />);
    expect(screen.queryByRole('dialog')).toBeNull();

    const request = requestPrompt('ds1');

    expect(
      screen.getByRole('dialog', { name: 'Sign in to ds1' }),
    ).toBeTruthy();

    enterCredentials('alice', 'secret');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await expect(request).resolves.toEqual({
        user: 'alice',
        password: 'secret',
      });
    });

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('resolves null and closes the prompt when cancelled', async () => {
    render(<CredentialsHost />);
    const request = requestPrompt('ds1');

    expect(
      screen.getByRole('dialog', { name: 'Sign in to ds1' }),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await expect(request).resolves.toBeNull();
    });

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('queues a second request behind the open prompt', async () => {
    render(<CredentialsHost />);
    const firstRequest = requestPrompt('ds1');
    const secondRequest = requestPrompt('ds2');

    expect(
      screen.getByRole('dialog', { name: 'Sign in to ds1' }),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await expect(firstRequest).resolves.toBeNull();
    });

    expect(
      screen.getByRole('dialog', { name: 'Sign in to ds2' }),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await expect(secondRequest).resolves.toBeNull();
    });

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
