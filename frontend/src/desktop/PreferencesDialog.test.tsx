// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesDialog } from './PreferencesDialog';

const fetchMock = vi.fn();

function response(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
  } as unknown as Response;
}

function serverPreferences(): Record<string, unknown> {
  return {
    theme: 'light',
    confirmOnClose: false,
    openStartPage: false,
    checkUpdates: true,
    defaultProjectName: 'Analytics',
    extractDirectory: '/tmp/extracts',
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PreferencesDialog', () => {
  it('does not render or request preferences while closed', () => {
    render(<PreferencesDialog open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads preferences and saves all edited values', async () => {
    fetchMock
      .mockResolvedValueOnce(response(serverPreferences()))
      .mockResolvedValueOnce(response(serverPreferences()));
    const onClose = vi.fn();
    render(<PreferencesDialog open onClose={onClose} />);

    const project = await screen.findByLabelText('Default project name');
    await waitFor(() => {
      expect((project as HTMLInputElement).value).toBe('Analytics');
    });

    expect((screen.getByLabelText('Theme') as HTMLSelectElement).value).toBe(
      'light',
    );
    expect(
      (screen.getByLabelText('Confirm on close') as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      (screen.getByLabelText('Show start page on launch') as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(
      (screen.getByLabelText('Check for updates') as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByLabelText('Extract directory') as HTMLInputElement).value,
    ).toBe('/tmp/extracts');

    fireEvent.change(screen.getByLabelText('Theme'), {
      target: { value: 'dark' },
    });
    fireEvent.click(screen.getByLabelText('Confirm on close'));
    fireEvent.click(screen.getByLabelText('Show start page on launch'));
    fireEvent.click(screen.getByLabelText('Check for updates'));
    fireEvent.change(project, { target: { value: 'Finance' } });
    fireEvent.change(screen.getByLabelText('Extract directory'), {
      target: { value: '/data/extracts' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/desktop/preferences');

    const request = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/desktop/preferences');
    expect(request.method).toBe('PUT');
    expect(request.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(request.body))).toEqual({
      theme: 'dark',
      confirmOnClose: true,
      openStartPage: true,
      checkUpdates: false,
      defaultProjectName: 'Finance',
      extractDirectory: '/data/extracts',
    });
  });

  it('closes from Cancel and Escape without saving', async () => {
    fetchMock.mockResolvedValue(response(serverPreferences()));
    const onClose = vi.fn();
    render(<PreferencesDialog open onClose={onClose} />);

    await waitFor(() => {
      expect(
        (screen.getByLabelText('Default project name') as HTMLInputElement)
          .value,
      ).toBe('Analytics');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the server error when preferences cannot be loaded', async () => {
    fetchMock.mockResolvedValue(
      response({ detail: 'Preferences are unavailable' }, false, 503),
    );
    render(<PreferencesDialog open onClose={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Preferences are unavailable');
  });

  it('shows a save error and remains open', async () => {
    fetchMock
      .mockResolvedValueOnce(response(serverPreferences()))
      .mockResolvedValueOnce(
        response({ detail: 'Extract directory is not writable' }, false, 400),
      );
    const onClose = vi.fn();
    render(<PreferencesDialog open onClose={onClose} />);

    await waitFor(() => {
      expect(
        (screen.getByLabelText('Default project name') as HTMLInputElement)
          .value,
      ).toBe('Analytics');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Extract directory is not writable');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
