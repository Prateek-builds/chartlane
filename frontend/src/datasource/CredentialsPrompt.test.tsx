// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CredentialsPrompt from './CredentialsPrompt';

function enterCredentials(user: string, password: string): void {
  fireEvent.change(screen.getByLabelText('User'), {
    target: { value: user },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: password },
  });
}

describe('CredentialsPrompt', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the data source name and submits the viewer credentials', async () => {
    const onSubmit = vi.fn(
      async (_user: string, _password: string): Promise<void> => {},
    );
    const onCancel = vi.fn();

    render(
      <CredentialsPrompt
        datasourceName="Sales warehouse"
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    expect(
      screen.getByRole('dialog', { name: 'Sign in to Sales warehouse' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Remember for this data source')).toBeVisible();
    expect(screen.getByLabelText('Password')).toHaveAttribute(
      'type',
      'password',
    );

    enterCredentials('alice', 'viewer-secret');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith('alice', 'viewer-secret');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('trims the username but passes the password unchanged', async () => {
    const onSubmit = vi.fn(
      async (_user: string, _password: string): Promise<void> => {},
    );

    render(
      <CredentialsPrompt
        datasourceName="Warehouse"
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    enterCredentials('  viewer  ', '  keep these spaces  ');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        'viewer',
        '  keep these spaces  ',
      ),
    );
  });

  it('cancels without submitting credentials', () => {
    const onSubmit = vi.fn(
      async (_user: string, _password: string): Promise<void> => {},
    );
    const onCancel = vi.fn();

    render(
      <CredentialsPrompt
        datasourceName="Warehouse"
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    enterCredentials('alice', 'viewer-secret');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('requires both fields before calling onSubmit', async () => {
    const onSubmit = vi.fn(
      async (_user: string, _password: string): Promise<void> => {},
    );

    render(
      <CredentialsPrompt
        datasourceName="Warehouse"
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter a username and password.',
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows a safe error and never echoes a password from a rejection', async () => {
    const secret = 'do-not-display-this-password';
    const onSubmit = vi.fn(
      async (_user: string, password: string): Promise<void> => {
        throw new Error(`The server rejected ${password}`);
      },
    );

    render(
      <CredentialsPrompt
        datasourceName="Warehouse"
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    enterCredentials('alice', secret);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not save these credentials.',
    );
    expect(document.body.textContent).not.toContain(secret);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});
