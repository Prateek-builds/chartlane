// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptyWorkbook } from '../types';
import { DesktopHost, installDesktop } from './install';
import type { OpenFromServerDialogProps } from './OpenFromServerDialog';
import type { PublishDialogProps } from './PublishDialog';
import type { SignInDialogProps } from './SignInDialog';

const mocks = vi.hoisted(() => ({
  signInProps: [] as unknown[],
  publishProps: [] as unknown[],
  openProps: [] as unknown[],
  signOut: vi.fn(),
  installBridge: vi.fn(),
  uninstallBridge: vi.fn(),
}));

vi.mock('./SignInDialog', () => ({
  SignInDialog: (props: unknown) => {
    mocks.signInProps.push(props);
    return null;
  },
  signOut: mocks.signOut,
}));

vi.mock('./PublishDialog', () => ({
  PublishDialog: (props: unknown) => {
    mocks.publishProps.push(props);
    return null;
  },
}));

vi.mock('./OpenFromServerDialog', () => ({
  OpenFromServerDialog: (props: unknown) => {
    mocks.openProps.push(props);
    return null;
  },
}));

vi.mock('./bridge', () => ({
  installDesktopBridge: mocks.installBridge,
}));

function latest<T>(values: unknown[]): T {
  expect(values.length).toBeGreaterThan(0);
  return values[values.length - 1] as T;
}

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function setDesktop(value: unknown): void {
  const target = window as Window & { chartlaneDesktop?: unknown };
  if (value === undefined) delete target.chartlaneDesktop;
  else target.chartlaneDesktop = value;
}

function emit(name: string, detail: unknown): void {
  act(() => {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  });
}

function menu(action: string): void {
  emit('chartlane:menu', { action });
}

let fetchMock: ReturnType<typeof vi.fn>;
let installed: (() => void) | null = null;

function signedInStatus(): void {
  fetchMock.mockResolvedValue(jsonResponse({
    version: '1',
    server: {
      url: 'https://chartlane.example.com/',
      user: 'alice',
      site: 'default',
    },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.signInProps.length = 0;
  mocks.publishProps.length = 0;
  mocks.openProps.length = 0;
  mocks.signOut.mockResolvedValue(undefined);
  mocks.installBridge.mockReturnValue(mocks.uninstallBridge);
  fetchMock = vi.fn().mockResolvedValue(jsonResponse({ server: null }));
  vi.stubGlobal('fetch', fetchMock);
  useStore.getState().setWorkbook(emptyWorkbook('Test Book'));
  setDesktop(undefined);
});

afterEach(() => {
  if (installed) {
    const uninstall = installed;
    installed = null;
    act(() => uninstall());
  }
  cleanup();
  setDesktop(undefined);
  vi.unstubAllGlobals();
});

describe('installDesktop', () => {
  it('is a noop outside the Electron shell', () => {
    const uninstall = installDesktop();
    uninstall();
    expect(mocks.installBridge).not.toHaveBeenCalled();
    expect(document.getElementById('chartlane-desktop-host')).toBeNull();
  });

  it('installs the bridge and host, and cleans both up', async () => {
    setDesktop({ isDesktop: true });
    act(() => {
      installed = installDesktop();
    });

    expect(mocks.installBridge).toHaveBeenCalledTimes(1);
    expect(document.getElementById('chartlane-desktop-host')).not.toBeNull();
    await waitFor(() => expect(mocks.signInProps.length).toBeGreaterThan(0));

    const uninstall = installed;
    installed = null;
    act(() => uninstall?.());
    expect(mocks.uninstallBridge).toHaveBeenCalledTimes(1);
    expect(document.getElementById('chartlane-desktop-host')).toBeNull();

    act(() => uninstall?.());
    expect(mocks.uninstallBridge).toHaveBeenCalledTimes(1);
  });
});

describe('DesktopHost server actions', () => {
  it('shows the signed-in server badge', async () => {
    signedInStatus();
    render(<DesktopHost />);
    expect(
      await screen.findByText('Server: alice@chartlane.example.com'),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/desktop/status',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('opens sign-in directly', async () => {
    render(<DesktopHost />);
    menu('server:signin');
    await waitFor(() => {
      expect(latest<SignInDialogProps>(mocks.signInProps).open).toBe(true);
    });
  });

  it('signs in before continuing a workbook publish', async () => {
    render(<DesktopHost />);
    const workbook = useStore.getState().workbook;
    menu('server:publish-workbook');

    await waitFor(() => {
      expect(latest<SignInDialogProps>(mocks.signInProps).open).toBe(true);
    });
    const signIn = latest<SignInDialogProps>(mocks.signInProps);
    act(() => signIn.onSignedIn({ user: 'alice' }));

    await waitFor(() => {
      const props = latest<PublishDialogProps>(mocks.publishProps);
      expect(props.open).toBe(true);
      expect(props.kind).toBe('workbooks');
      expect(props.workbook).toBe(workbook);
      expect(props.defaultName).toBe('Test Book');
    });
  });

  it('passes the whole workbook when publishing a datasource', async () => {
    signedInStatus();
    render(<DesktopHost />);
    await screen.findByText('Server: alice@chartlane.example.com');
    const workbook = useStore.getState().workbook;
    menu('server:publish-datasource');

    await waitFor(() => {
      const props = latest<PublishDialogProps>(mocks.publishProps);
      expect(props.open).toBe(true);
      expect(props.kind).toBe('datasources');
      expect(props.workbook).toBe(workbook);
      expect(props.defaultName).toBe('Test Book');
    });
    expect(latest<SignInDialogProps>(mocks.signInProps).open).toBe(false);
  });

  it.each(['server:open', 'server:browse'])(
    '%s opens the server browser and installs an opened workbook',
    async (action) => {
      signedInStatus();
      render(<DesktopHost />);
      await screen.findByText('Server: alice@chartlane.example.com');
      menu(action);

      await waitFor(() => {
        expect(latest<OpenFromServerDialogProps>(mocks.openProps).open).toBe(true);
      });
      const content = emptyWorkbook(`Opened by ${action}`);
      const props = latest<OpenFromServerDialogProps>(mocks.openProps);
      act(() => {
        props.onOpened({
          kind: 'workbooks',
          id: 'wb-1',
          name: content.name,
          content,
        });
      });

      expect(useStore.getState().workbook).toBe(content);
      await waitFor(() => {
        expect(latest<OpenFromServerDialogProps>(mocks.openProps).open).toBe(false);
      });
    },
  );

  it('signs out, removes the badge, and shows a toast', async () => {
    signedInStatus();
    render(<DesktopHost />);
    await screen.findByText('Server: alice@chartlane.example.com');
    menu('server:signout');

    expect(await screen.findByText('Signed out of ChartLane Server.')).toBeTruthy();
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Server: alice@chartlane.example.com')).toBeNull();
  });

  it('dispatches chartlane:server-changed after sign-in and sign-out succeed', async () => {
    const onServerChanged = vi.fn();
    window.addEventListener('chartlane:server-changed', onServerChanged);

    try {
      render(<DesktopHost />);
      menu('server:signin');
      await waitFor(() => {
        expect(latest<SignInDialogProps>(mocks.signInProps).open).toBe(true);
      });

      const signIn = latest<SignInDialogProps>(mocks.signInProps);
      act(() => signIn.onSignedIn({ user: 'alice' }));
      expect(onServerChanged).toHaveBeenCalledTimes(1);

      menu('server:signout');
      expect(await screen.findByText('Signed out of ChartLane Server.')).toBeTruthy();
      expect(onServerChanged).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener('chartlane:server-changed', onServerChanged);
    }
  });
});

describe('DesktopHost notifications', () => {
  it('shows and dismisses desktop errors', async () => {
    render(<DesktopHost />);
    emit('chartlane:desktop-error', { message: 'Could not open workbook' });

    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('Could not open workbook');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders conversion counts and generic JSON-safe report items', async () => {
    render(<DesktopHost />);
    emit('chartlane:import-report', {
      report: {
        counts: { sheets: 2, datasources: 1 },
        items: [{ sheet: 'Sheet 1', message: 'Skipped unsupported mark' }],
        ok: true,
      },
    });

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Import conversion report');
    expect(dialog.textContent).toContain('sheets: 2');
    expect(dialog.textContent).toContain('datasources: 1');
    expect(dialog.textContent).toContain('1 item');
    expect(dialog.textContent).toContain('Skipped unsupported mark');

    fireEvent.click(screen.getByRole('button', { name: 'Close conversion report' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
