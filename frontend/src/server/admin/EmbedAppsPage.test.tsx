// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectedApp } from '../embed/api';
import { ApiError, serverApi } from '../serverApi';
import { useSession } from '../session';
import { EmbedAppsPage } from './EmbedAppsPage';

vi.mock('../serverApi', () => {
  class MockApiError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ApiError';
    }
  }

  return {
    ApiError: MockApiError,
    serverApi: {
      createEmbedApp: vi.fn(),
      deleteEmbedApp: vi.fn(),
      embedApps: vi.fn(),
      embedDomains: vi.fn(),
      patchEmbedApp: vi.fn(),
      rotateEmbedSecret: vi.fn(),
      setEmbedDomains: vi.fn(),
    },
  };
});

vi.mock('../session', () => ({
  useSession: vi.fn(),
}));

const baseApp: ConnectedApp = {
  id: 'app-1',
  name: 'Analytics portal',
  allowedDomains: ['https://one.example', 'https://two.example'],
  scopes: ['embed'],
  enabled: true,
  createdAt: '2025-01-01T00:00:00.000Z',
  lastUsedAt: null,
};

function setAdmin(isAdmin: boolean): void {
  vi.mocked(useSession).mockReturnValue({
    me: { isAdmin },
  } as unknown as ReturnType<typeof useSession>);
}

function apiError(message: string): Error {
  const ErrorConstructor = ApiError as unknown as {
    new (message: string): Error;
  };
  return new ErrorConstructor(message);
}

async function renderLoadedPage(): Promise<void> {
  render(<EmbedAppsPage />);
  await screen.findByText(baseApp.name);
}

describe('EmbedAppsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setAdmin(true);
    vi.mocked(serverApi.embedApps).mockResolvedValue([baseApp]);
    vi.mocked(serverApi.embedDomains).mockResolvedValue({
      allowedDomains: ['https://site.example'],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('requires an administrator and does not load embed settings', () => {
    setAdmin(false);

    render(<EmbedAppsPage />);

    expect(screen.getByTestId('embed-forbidden').textContent).toBe(
      'Administrator required',
    );
    expect(screen.queryByTestId('embed-page')).toBeNull();
    expect(serverApi.embedApps).not.toHaveBeenCalled();
    expect(serverApi.embedDomains).not.toHaveBeenCalled();
  });

  it('loads and displays connected apps and site allowed domains', async () => {
    await renderLoadedPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Connected apps' }),
    ).toBeTruthy();
    expect(screen.getByTestId('embed-page')).toBeTruthy();

    const table = screen.getByTestId('embed-apps');
    expect(within(table).getByText(baseApp.name)).toBeTruthy();
    expect(
      within(table).getByText(
        'https://one.example, https://two.example',
      ),
    ).toBeTruthy();
    expect(within(table).getByText('never')).toBeTruthy();
    expect(
      (screen.getByTestId('embed-enabled-app-1') as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      (screen.getByTestId('embed-site-domains') as HTMLTextAreaElement)
        .value,
    ).toBe('https://site.example');

    await waitFor(() => {
      expect(serverApi.embedApps).toHaveBeenCalledTimes(1);
      expect(serverApi.embedDomains).toHaveBeenCalledTimes(1);
    });
  });

  it('patches an app when its enabled checkbox changes', async () => {
    vi.mocked(serverApi.patchEmbedApp).mockResolvedValue({
      ...baseApp,
      enabled: false,
    });

    await renderLoadedPage();

    fireEvent.click(screen.getByTestId('embed-enabled-app-1'));

    await waitFor(() => {
      expect(serverApi.patchEmbedApp).toHaveBeenCalledWith('app-1', {
        enabled: false,
      });
    });
    await waitFor(() => {
      expect(
        (screen.getByTestId('embed-enabled-app-1') as HTMLInputElement)
          .checked,
      ).toBe(false);
    });
  });

  it('creates an app, displays its one-time secret, and copies it', async () => {
    const createdApp: ConnectedApp = {
      id: 'app-2',
      name: 'New app',
      allowedDomains: ['https://new.example', 'https://other.example'],
      scopes: ['embed'],
      enabled: true,
      createdAt: '2025-02-01T00:00:00.000Z',
      lastUsedAt: null,
      secret: 'created-secret',
    };
    vi.mocked(serverApi.embedApps).mockResolvedValue([]);
    vi.mocked(serverApi.createEmbedApp).mockResolvedValue(createdApp);

    render(<EmbedAppsPage />);

    await waitFor(() => {
      expect(
        (screen.getByTestId('embed-add') as HTMLButtonElement).disabled,
      ).toBe(false);
    });

    fireEvent.click(screen.getByTestId('embed-add'));
    fireEvent.change(screen.getByTestId('embed-name'), {
      target: { value: 'New app' },
    });
    fireEvent.change(screen.getByTestId('embed-domains-input'), {
      target: {
        value:
          ' https://new.example \n\nhttps://other.example\r\n',
      },
    });
    fireEvent.click(screen.getByTestId('embed-create'));

    await waitFor(() => {
      expect(serverApi.createEmbedApp).toHaveBeenCalledWith('New app', [
        'https://new.example',
        'https://other.example',
      ]);
    });

    const secretPanel = await screen.findByTestId('embed-secret');
    expect(secretPanel.textContent).toContain('created-secret');
    expect(secretPanel.textContent).toContain(
      'Copy it now: it is shown only once',
    );
    expect(
      within(screen.getByTestId('embed-apps')).getByText('New app'),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    fireEvent.click(screen.getByTestId('embed-secret-copy'));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('created-secret');
    });
  });

  it('confirms secret rotation before showing the new secret', async () => {
    vi.mocked(serverApi.rotateEmbedSecret).mockResolvedValue({
      secret: 'rotated-secret',
    });

    await renderLoadedPage();

    fireEvent.click(screen.getByTestId('embed-rotate-app-1'));

    expect(screen.getByRole('dialog').textContent).toContain(
      'Rotate the secret for Analytics portal?',
    );
    expect(serverApi.rotateEmbedSecret).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('confirm-ok'));

    const secretPanel = await screen.findByTestId('embed-secret');
    expect(secretPanel.textContent).toContain('rotated-secret');
    expect(secretPanel.textContent).toContain(
      'Copy it now: it is shown only once',
    );
    expect(serverApi.rotateEmbedSecret).toHaveBeenCalledWith('app-1');

    fireEvent.click(screen.getByTestId('embed-secret-dismiss'));
    expect(screen.queryByTestId('embed-secret')).toBeNull();
  });

  it('confirms deletion before removing an app', async () => {
    vi.mocked(serverApi.deleteEmbedApp).mockResolvedValue(undefined);

    await renderLoadedPage();

    fireEvent.click(screen.getByTestId('embed-delete-app-1'));

    expect(screen.getByRole('dialog').textContent).toContain(
      'Delete Analytics portal?',
    );
    expect(serverApi.deleteEmbedApp).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('confirm-ok'));

    await waitFor(() => {
      expect(serverApi.deleteEmbedApp).toHaveBeenCalledWith('app-1');
    });
    await waitFor(() => {
      expect(
        within(screen.getByTestId('embed-apps')).queryByText(baseApp.name),
      ).toBeNull();
    });
  });

  it('saves site allowed domains as one origin per line', async () => {
    vi.mocked(serverApi.setEmbedDomains).mockResolvedValue({
      allowedDomains: ['https://new.example', 'https://second.example'],
    });

    await renderLoadedPage();

    fireEvent.change(screen.getByTestId('embed-site-domains'), {
      target: {
        value: 'https://new.example\n\n https://second.example ',
      },
    });
    fireEvent.click(screen.getByTestId('embed-site-save'));

    await waitFor(() => {
      expect(serverApi.setEmbedDomains).toHaveBeenCalledWith([
        'https://new.example',
        'https://second.example',
      ]);
    });
    await waitFor(() => {
      expect(
        (screen.getByTestId('embed-site-domains') as HTMLTextAreaElement)
          .value,
      ).toBe('https://new.example\nhttps://second.example');
    });
    expect(screen.getByTestId('embed-page').textContent).toContain(
      'frame-ancestors',
    );
  });

  it('shows ApiError messages in an alert', async () => {
    vi.mocked(serverApi.embedApps).mockRejectedValue(
      apiError('Connected apps are unavailable'),
    );

    render(<EmbedAppsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-testid')).toBe('embed-error');
    expect(alert.textContent).toContain('Connected apps are unavailable');
    expect(serverApi.embedDomains).toHaveBeenCalledTimes(1);
  });
});
