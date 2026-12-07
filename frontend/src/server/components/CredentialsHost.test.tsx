// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCredentialsPrompter } from '../../api';
import { CredentialsHost } from './CredentialsHost';

vi.mock('../../api', () => ({
  setCredentialsPrompter: vi.fn(),
}));

interface Credentials {
  user: string;
  password: string;
}

type Prompter = (key: string) => Promise<Credentials | null>;

function registeredPrompter(): Prompter {
  const calls = vi.mocked(setCredentialsPrompter).mock.calls;
  const latestRegistration = calls[calls.length - 1]?.[0];
  if (typeof latestRegistration !== 'function') {
    throw new Error('CredentialsHost did not register a credentials prompter.');
  }
  return latestRegistration;
}

function requestCredentials(prompter: Prompter, key: string) {
  let pending!: Promise<Credentials | null>;
  act(() => {
    pending = prompter(key);
  });
  return pending;
}

function enterCredentials(user: string, password: string): void {
  fireEvent.change(screen.getByLabelText('User'), {
    target: { value: user },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: password },
  });
}

afterEach(() => {
  cleanup();
  vi.mocked(setCredentialsPrompter).mockReset();
});

describe('CredentialsHost', () => {
  it('shows the prompt and resolves the submitted credentials', async () => {
    render(
      <CredentialsHost>
        <div>Workbook contents</div>
      </CredentialsHost>,
    );

    expect(screen.getByText('Workbook contents')).toBeTruthy();
    const pending = requestCredentials(registeredPrompter(), 'warehouse');

    expect(screen.getByText('Sign in to warehouse')).toBeTruthy();
    const overlay = document.querySelector('.srv-cred-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute('role')).toBe('dialog');
    expect(overlay?.getAttribute('aria-modal')).toBe('true');

    enterCredentials('alice', 'secret');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await expect(pending).resolves.toEqual({
        user: 'alice',
        password: 'secret',
      });
    });

    expect(document.querySelector('.srv-cred-overlay')).toBeNull();
    expect(screen.getByText('Workbook contents')).toBeTruthy();
  });

  it('resolves null and closes the overlay when cancelled', async () => {
    render(
      <CredentialsHost>
        <span>Server workbook</span>
      </CredentialsHost>,
    );

    const pending = requestCredentials(registeredPrompter(), 'analytics');
    expect(screen.getByText('Sign in to analytics')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await expect(pending).resolves.toBeNull();
    });

    expect(document.querySelector('.srv-cred-overlay')).toBeNull();
    expect(screen.getByText('Server workbook')).toBeTruthy();
  });

  it('shares concurrent same-key prompts and unregisters on unmount', async () => {
    const view = render(
      <CredentialsHost>
        <div>Workbook</div>
      </CredentialsHost>,
    );
    const prompter = registeredPrompter();

    const first = requestCredentials(prompter, 'shared-source');
    let second!: Promise<Credentials | null>;
    act(() => {
      second = prompter('shared-source');
    });

    expect(second).toBe(first);
    expect(screen.getAllByText('Sign in to shared-source')).toHaveLength(1);

    view.unmount();

    const calls = vi.mocked(setCredentialsPrompter).mock.calls;
    expect(calls[calls.length - 1]?.[0]).toBeNull();
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
  });
});
