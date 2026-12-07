// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbedRoute } from './EmbedPage';
import type { BridgeHandlers } from './bridge';

interface RenderProps {
  workbookId: number;
  view: string;
  live?: boolean;
  filters?: string;
  parameters?: Record<string, string>;
  device?: 'desktop' | 'tablet' | 'phone' | null;
}

interface BridgeOptions {
  parent: Window;
  ownOrigin: string;
  referrerOrigin?: string | null;
  allowedOrigins: () => string[];
  handlers: BridgeHandlers;
}

const mocks = vi.hoisted(() => ({
  renderPage: vi.fn(),
  startBridge: vi.fn(),
  emit: vi.fn(),
  stop: vi.fn(),
  embedConfig: vi.fn(),
  embedLogin: vi.fn(),
  getWorkbook: vi.fn(),
  useSession: vi.fn(),
  refresh: vi.fn(),
  signIn: vi.fn(),
}));

vi.mock('../components/RenderPage', () => ({
  RenderPage: (props: RenderProps) => {
    mocks.renderPage(props);
    return <div data-testid="render-page" data-render-ready="true" />;
  },
}));

vi.mock('./bridge', () => ({
  startBridge: mocks.startBridge,
}));

vi.mock('../serverApi', () => ({
  serverApi: {
    embedConfig: mocks.embedConfig,
    embedLogin: mocks.embedLogin,
    getWorkbook: mocks.getWorkbook,
  },
  ApiError: class ApiError extends Error {
    status = 500;
  },
}));

vi.mock('../session', () => ({
  useSession: mocks.useSession,
}));

const signedInMe = {
  user: {
    id: 1,
    username: 'ada',
    displayName: 'Ada',
    email: null,
    serverAdmin: false,
  },
};

const workbookViews = [
  { name: 'Overview', kind: 'sheet', position: 0 },
  { name: 'Details', kind: 'dashboard', position: 1 },
];

function renderEmbed(queryString = '', view = 'Overview') {
  return render(
    <EmbedRoute
      workbookId={7}
      view={view}
      query={new URLSearchParams(queryString)}
    />,
  );
}

function bridgeOptions(): BridgeOptions {
  const call = mocks.startBridge.mock.calls[0];
  if (!call) {
    throw new Error('The embed bridge was not started');
  }
  return call[0] as BridgeOptions;
}

function lastRenderProps(): RenderProps {
  const calls = mocks.renderPage.mock.calls;
  const call = calls[calls.length - 1];
  if (!call) {
    throw new Error('RenderPage was not rendered');
  }
  return call[0] as RenderProps;
}

function renderedFilters(): unknown {
  const raw = lastRenderProps().filters;
  return raw === undefined ? undefined : (JSON.parse(raw) as unknown);
}

beforeEach(() => {
  mocks.renderPage.mockReset();
  mocks.startBridge.mockReset();
  mocks.emit.mockReset();
  mocks.stop.mockReset();
  mocks.embedConfig.mockReset();
  mocks.embedLogin.mockReset();
  mocks.getWorkbook.mockReset();
  mocks.useSession.mockReset();
  mocks.refresh.mockReset();
  mocks.signIn.mockReset();

  mocks.startBridge.mockReturnValue({
    emit: mocks.emit,
    stop: mocks.stop,
  });
  mocks.embedConfig.mockResolvedValue({
    allowedDomains: ['https://host.example'],
  });
  mocks.embedLogin.mockResolvedValue(signedInMe);
  mocks.getWorkbook.mockResolvedValue({ views: workbookViews });
  mocks.refresh.mockResolvedValue(undefined);
  mocks.signIn.mockResolvedValue(undefined);
  mocks.useSession.mockReturnValue({
    me: signedInMe,
    loading: false,
    signIn: mocks.signIn,
    signOut: vi.fn(),
    switchSite: vi.fn(),
    refresh: mocks.refresh,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('EmbedRoute', () => {
  for (const placement of ['top', 'bottom'] as const) {
    it(`places the toolbar at the ${placement}`, () => {
      renderEmbed(`:toolbar=${placement}&:tabs=no`);

      const page = screen.getByTestId('embed-page');
      const toolbar = screen.getByTestId('embed-toolbar');

      expect(toolbar.getAttribute('data-position')).toBe(placement);
      if (placement === 'top') {
        expect(page.firstElementChild).toBe(toolbar);
      } else {
        expect(page.lastElementChild).toBe(toolbar);
      }

      expect(screen.getByTestId('embed-refresh').textContent).toBe('Refresh');
      expect(screen.getByTestId('embed-revert').textContent).toBe('Revert all');
      expect(screen.getByTestId('embed-png').textContent).toBe(
        'Download image',
      );
      expect(screen.getByTestId('embed-pdf').textContent).toBe('PDF');
    });
  }

  it('omits the toolbar when toolbar is no', () => {
    renderEmbed(':toolbar=no&:tabs=no');

    expect(screen.queryByTestId('embed-toolbar')).toBeNull();
    expect(screen.getByTestId('render-page')).not.toBeNull();
  });

  it('hides tabs when tabs are disabled', () => {
    renderEmbed(':tabs=no');

    expect(screen.queryByTestId('embed-tabs')).toBeNull();
    expect(mocks.getWorkbook).not.toHaveBeenCalled();
  });

  it('shows workbook tabs and preserves the query when navigating', async () => {
    renderEmbed(':toolbar=no&Region=West');

    const tabs = screen.getByTestId('embed-tabs');
    await waitFor(() => {
      expect(tabs.querySelectorAll('button')).toHaveLength(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    expect(window.location.hash).toContain('#/embed/7/Details?');
    expect(window.location.hash).toContain('toolbar=no');
    expect(window.location.hash).toContain('Region=West');
  });

  it('passes query filters, parameters, and device to RenderPage', () => {
    renderEmbed(
      ':toolbar=no&:tabs=no&Region=West,%20East&!Category=Office&p.Threshold=10&:device=phone',
    );

    const props = lastRenderProps();
    expect(props.workbookId).toBe(7);
    expect(props.view).toBe('Overview');
    expect(props.live).toBe(true);
    expect(renderedFilters()).toEqual([
      { field: 'Region', values: ['West', 'East'], exclude: false },
      { field: 'Category', values: ['Office'], exclude: true },
    ]);
    expect(props.parameters).toEqual({ Threshold: '10' });
    expect(props.device).toBe('phone');
  });

  it('updates RenderPage props through the bridge handlers', async () => {
    renderEmbed(':toolbar=no&:tabs=no&Region=West&p.Threshold=1');
    await waitFor(() => expect(mocks.startBridge).toHaveBeenCalled());
    const { handlers } = bridgeOptions();

    await act(async () => {
      await handlers.applyFilterAsync('Region', ['East'], { exclude: true });
    });

    expect(renderedFilters()).toEqual([
      { field: 'Region', values: ['East'], exclude: true },
    ]);
    expect(mocks.emit).toHaveBeenCalledWith('filterchanged', {
      field: 'Region',
      values: ['East'],
    });
    expect(await handlers.getFiltersAsync()).toEqual([
      { field: 'Region', values: ['East'], exclude: true },
    ]);

    await act(async () => {
      await handlers.changeParameterValueAsync('Threshold', '2');
    });

    expect(lastRenderProps().parameters).toEqual({ Threshold: '2' });
    expect(mocks.emit).toHaveBeenCalledWith('parameterchanged', {
      name: 'Threshold',
      value: '2',
    });

    await act(async () => {
      await handlers.clearFilterAsync('Region');
    });
    expect(renderedFilters()).toEqual([]);

    await act(async () => {
      await handlers.revertAllAsync();
    });
    expect(renderedFilters()).toEqual([
      { field: 'Region', values: ['West'], exclude: false },
    ]);
    expect(lastRenderProps().parameters).toEqual({ Threshold: '1' });

    const renderCount = mocks.renderPage.mock.calls.length;
    await act(async () => {
      await handlers.refreshDataAsync();
    });
    expect(mocks.renderPage.mock.calls.length).toBeGreaterThan(renderCount);
  });

  it('authenticates through embedLogin and refreshes the session', async () => {
    vi.spyOn(document, 'referrer', 'get').mockReturnValue(
      'https://host.example/embedding/application',
    );

    mocks.useSession.mockReturnValue({
      me: null,
      loading: false,
      signIn: mocks.signIn,
      signOut: vi.fn(),
      switchSite: vi.fn(),
      refresh: mocks.refresh,
    });
    renderEmbed(':toolbar=no&:tabs=no');
    await waitFor(() => expect(mocks.startBridge).toHaveBeenCalled());
    const options = bridgeOptions();

    expect(options.parent).toBe(window.parent);
    expect(options.ownOrigin).toBe(window.location.origin);
    expect(options.referrerOrigin).toBe('https://host.example');

    await waitFor(() => {
      expect(options.allowedOrigins()).toEqual(['https://host.example']);
    });
    expect(mocks.embedConfig).toHaveBeenCalledTimes(1);

    await act(async () => {
      await options.handlers.authenticate('signed-jwt');
    });

    expect(mocks.embedLogin).toHaveBeenCalledWith(
      'signed-jwt',
      'https://host.example',
    );
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not send a token again when already signed in', async () => {
    renderEmbed(':toolbar=no&:tabs=no');
    await waitFor(() => expect(mocks.startBridge).toHaveBeenCalled());
    await act(async () => {
      await bridgeOptions().handlers.authenticate('signed-jwt');
    });
    expect(mocks.embedLogin).not.toHaveBeenCalled();
  });

  it('fetches and parses summary CSV data', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () =>
        'Region,Amount\r\n"West, North","1,200"\r\n"East","900"\r\n',
    });
    vi.stubGlobal('fetch', fetchMock);

    renderEmbed(':toolbar=no&:tabs=no');
    await waitFor(() => expect(mocks.startBridge).toHaveBeenCalled());
    const summary = await bridgeOptions().handlers.getSummaryDataAsync();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/server/workbooks/7/views/Overview/export?format=csv',
      { credentials: 'include' },
    );
    expect(summary).toEqual({
      columns: [{ name: 'Region' }, { name: 'Amount' }],
      data: [
        ['West, North', '1,200'],
        ['East', '900'],
      ],
    });
  });
});
