// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutDialog } from './AboutDialog';

const fetchMock = vi.fn();

function response(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
  } as unknown as Response;
}

function aboutPayload(): Record<string, unknown> {
  return {
    name: 'ChartLane Desktop',
    version: '2.4.0',
    python: '3.11.8',
    platform: 'Linux x86_64',
    backend: 'chartlane-desktop-sidecar',
    home: '/home/analyst/.chartlane',
    copyright: 'Copyright © 2026 ChartLane',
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

describe('AboutDialog', () => {
  it('does not render or request information while closed', () => {
    render(<AboutDialog open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads and displays the desktop application information', async () => {
    fetchMock.mockResolvedValue(response(aboutPayload()));
    render(<AboutDialog open onClose={vi.fn()} />);

    expect(await screen.findByText('2.4.0')).toBeTruthy();
    expect(
      screen.getByRole('dialog', { name: 'About ChartLane Desktop' }),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/desktop/about');
    expect(screen.getByText('ChartLane Desktop')).toBeTruthy();
    expect(screen.getByText('Python').parentElement?.textContent).toContain(
      '3.11.8',
    );
    expect(screen.getByText('Platform').parentElement?.textContent).toContain(
      'Linux x86_64',
    );
    expect(
      screen.getByText('Data folder').parentElement?.textContent,
    ).toContain('/home/analyst/.chartlane');
    expect(screen.getByText('Copyright').parentElement?.textContent).toContain(
      'Copyright © 2026 ChartLane',
    );
  });

  it('closes with its Close button and with Escape', async () => {
    fetchMock.mockResolvedValue(response(aboutPayload()));
    const onClose = vi.fn();
    render(<AboutDialog open onClose={onClose} />);

    expect(await screen.findByText('2.4.0')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows the server error text', async () => {
    fetchMock.mockResolvedValue(
      response({ detail: 'About information is unavailable' }, false, 500),
    );
    render(<AboutDialog open onClose={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('About information is unavailable');
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });
});
