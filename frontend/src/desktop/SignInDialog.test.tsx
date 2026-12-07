// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignInDialog, signOut } from './SignInDialog';

const fetchMock = vi.fn();

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

function fillRequiredFields(): void {
  fireEvent.change(screen.getByLabelText('Server URL'), {
    target: { value: 'https://chartlane.example.com/' },
  });
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: 'alex' },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'secret' },
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SignInDialog', () => {
  it('renders nothing while closed', () => {
    const { container } = render(
      <SignInDialog
        open={false}
        onClose={vi.fn()}
        onSignedIn={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('submits all fields, returns server info, and clears the password', async () => {
    const info = { url: 'https://chartlane.example.com', user: 'alex', site: 'sales' };
    const onSignedIn = vi.fn();
    fetchMock.mockResolvedValue(jsonResponse(true, 200, info));

    render(
      <SignInDialog open onClose={vi.fn()} onSignedIn={onSignedIn} />,
    );

    expect((screen.getByLabelText('Site') as HTMLInputElement).value).toBe('');
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Site'), {
      target: { value: 'sales' },
    });
    fireEvent.click(screen.getByLabelText('Remember me'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(info));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(endpoint).toBe('/api/desktop/server/signin');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://chartlane.example.com/',
      user: 'alex',
      password: 'secret',
      site: 'sales',
      remember: true,
    });
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
  });

  it('shows the detail returned by the server on failure', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(false, 500, { detail: 'Server is unavailable' }),
    );
    render(
      <SignInDialog open onClose={vi.fn()} onSignedIn={vi.fn()} />,
    );
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Server is unavailable');
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe(
      'secret',
    );
  });

  it('uses the credential-specific message for a 401 response', async () => {
    const onSignedIn = vi.fn();
    fetchMock.mockResolvedValue(
      jsonResponse(false, 401, { detail: 'Authentication failed' }),
    );
    render(
      <SignInDialog open onClose={vi.fn()} onSignedIn={onSignedIn} />,
    );
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Wrong user name or password');
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('closes when Escape is pressed', () => {
    const onClose = vi.fn();
    render(
      <SignInDialog open onClose={onClose} onSignedIn={vi.fn()} />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables the submit button and prevents duplicate requests while busy', async () => {
    let resolveResponse!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const onSignedIn = vi.fn();
    fetchMock.mockReturnValue(pending);

    render(
      <SignInDialog open onClose={vi.fn()} onSignedIn={onSignedIn} />,
    );
    fillRequiredFields();
    const button = screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveResponse(jsonResponse(true, 200, { user: 'alex' }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(button.disabled).toBe(false);
  });
});

describe('signOut', () => {
  it('posts to the desktop sign-out endpoint', async () => {
    fetchMock.mockResolvedValue(jsonResponse(true, 200, {}));
    await signOut();
    expect(fetchMock).toHaveBeenCalledWith('/api/desktop/server/signout', {
      method: 'POST',
    });
  });

  it('surfaces the server detail when signing out fails', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(false, 409, { detail: 'not signed in' }),
    );
    await expect(signOut()).rejects.toThrow('not signed in');
  });
});
