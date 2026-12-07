// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { DesktopExtras } from './DesktopExtras';

vi.mock('./ExtractDialog', () => ({
  ExtractDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="extract-dialog" /> : null,
}));

vi.mock('./PreferencesDialog', () => ({
  PreferencesDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="preferences-dialog" /> : null,
}));

vi.mock('./AboutDialog', () => ({
  AboutDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="about-dialog" /> : null,
}));

vi.mock('./StartPage', () => ({
  StartPage: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="start-page">
      <button type="button" onClick={onClose}>
        Close mocked start page
      </button>
    </div>
  ),
}));

function jsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(payload),
  } as unknown as Response;
}

function menu(action: string): void {
  act(() => {
    window.dispatchEvent(
      new CustomEvent('chartlane:menu', { detail: { action } }),
    );
  });
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  fetchMock = vi.fn((input: unknown) => {
    const url = String(input);
    if (url === '/api/desktop/preferences') {
      return Promise.resolve(jsonResponse({ openStartPage: false }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('DesktopExtras', () => {
  it('shows the start page when openStartPage is true', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ openStartPage: true }));

    render(<DesktopExtras />);

    expect(await screen.findByTestId('start-page')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/desktop/preferences',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('does not show the start page when openStartPage is false', async () => {
    const preferences = jsonResponse({ openStartPage: false });
    fetchMock.mockResolvedValue(preferences);

    render(<DesktopExtras />);

    await waitFor(() => expect(preferences.json).toHaveBeenCalled());
    await flushPromises();
    expect(screen.queryByTestId('start-page')).toBeNull();
  });

  it('does not request start-page preferences with a view query parameter', async () => {
    window.history.replaceState(null, '', '/?view=Sheet+1');

    render(<DesktopExtras />);
    await flushPromises();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('start-page')).toBeNull();
  });

  it('opens the requested child dialogs from menu events', () => {
    render(<DesktopExtras />);

    menu('data:extract');
    expect(screen.getByTestId('extract-dialog')).not.toBeNull();

    menu('data:refresh-dialog');
    expect(screen.getByTestId('extract-dialog')).not.toBeNull();

    menu('app:preferences');
    expect(screen.queryByTestId('extract-dialog')).toBeNull();
    expect(screen.getByTestId('preferences-dialog')).not.toBeNull();

    menu('help:about');
    expect(screen.queryByTestId('preferences-dialog')).toBeNull();
    expect(screen.getByTestId('about-dialog')).not.toBeNull();
  });

  it('shows a notice toast and hides it after four seconds', () => {
    vi.useFakeTimers();
    render(<DesktopExtras />);

    act(() => {
      window.dispatchEvent(
        new CustomEvent('chartlane:desktop-notice', {
          detail: { message: 'Extract refreshed.' },
        }),
      );
    });

    expect(screen.getByRole('status').textContent).toBe('Extract refreshed.');

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByRole('status')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('opens a named workbook through the encoded API URL', async () => {
    const workbook = {
      ...useStore.getState().workbook,
      name: 'Sample Workbook',
    };
    fetchMock.mockImplementation((input: unknown) => {
      const url = String(input);
      if (url === '/api/desktop/preferences') {
        return Promise.resolve(jsonResponse({ openStartPage: false }));
      }
      if (url === '/api/workbooks/Sample%20Workbook') {
        return Promise.resolve(jsonResponse(workbook));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    render(<DesktopExtras />);
    menu('file:open-name:Sample Workbook');

    await waitFor(() => {
      expect(useStore.getState().workbook.name).toBe('Sample Workbook');
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workbooks/Sample%20Workbook',
      expect.objectContaining({
        headers: { Accept: 'application/json' },
      }),
    );
  });

  it('dispatches a desktop error when a named workbook cannot be opened', async () => {
    fetchMock.mockImplementation((input: unknown) => {
      const url = String(input);
      if (url === '/api/desktop/preferences') {
        return Promise.resolve(jsonResponse({ openStartPage: false }));
      }
      return Promise.reject(new Error('Workbook is missing'));
    });
    const messages: string[] = [];
    const onError = (event: Event): void => {
      const message = (event as CustomEvent<{ message?: unknown }>).detail?.message;
      if (typeof message === 'string') messages.push(message);
    };
    window.addEventListener('chartlane:desktop-error', onError);

    try {
      render(<DesktopExtras />);
      menu('file:open-name:Missing');
      await waitFor(() => expect(messages).toEqual(['Workbook is missing']));
    } finally {
      window.removeEventListener('chartlane:desktop-error', onError);
    }
  });

  it('closes the start page for file menu actions', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ openStartPage: true }));
    render(<DesktopExtras />);
    expect(await screen.findByTestId('start-page')).not.toBeNull();

    menu('file:open');

    expect(screen.queryByTestId('start-page')).toBeNull();
  });

  it('closes the start page when the workbook identity changes', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ openStartPage: true }));
    render(<DesktopExtras />);
    expect(await screen.findByTestId('start-page')).not.toBeNull();

    const replacement = { ...useStore.getState().workbook };
    act(() => {
      useStore.getState().setWorkbook(replacement);
    });

    expect(screen.queryByTestId('start-page')).toBeNull();
  });
});
