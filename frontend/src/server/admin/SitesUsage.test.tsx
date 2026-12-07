// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { SiteRow, UsageEvent } from '../types';
import { SitesPage } from './SitesPage';
import { UsageLogPage } from './UsageLogPage';

const sessionState = vi.hoisted(() => ({ serverAdmin: true }));

vi.mock('../session', () => ({
  useSession: () => ({
    me: {
      user: {
        serverAdmin: sessionState.serverAdmin,
      },
    },
  }),
}));

vi.mock('../serverApi', () => ({
  serverApi: {
    sites: vi.fn(),
    createSite: vi.fn(),
    patchSite: vi.fn(),
    deleteSite: vi.fn(),
    usageLog: vi.fn(),
  },
}));

const defaultSite: SiteRow = {
  id: 1,
  name: 'Default',
  contentUrl: 'default',
  state: 'active',
};

const westSite: SiteRow = {
  id: 2,
  name: 'West',
  contentUrl: 'west',
  state: 'active',
};

const limitedSite: SiteRow = {
  ...westSite,
  limits: {
    maxWorkbooks: 500,
    maxDatasources: 250,
    maxUsers: 1000,
    maxContentMb: 2048,
  },
};

const viewEvent: UsageEvent = {
  id: 1,
  userId: 7,
  userName: 'Ada',
  action: 'view',
  itemType: 'workbook',
  itemId: 11,
  detail: { name: 'Quarterly report' },
  createdAt: '2025-01-02T03:04:05Z',
};

const deniedEvent: UsageEvent = {
  id: 2,
  userId: null,
  userName: '',
  action: 'denied',
  itemType: 'datasource',
  itemId: 12,
  detail: '{"name":"Secret datasource"}',
  createdAt: '2025-01-02T04:05:06Z',
};

const sitesMock = vi.mocked(serverApi.sites);
const createSiteMock = vi.mocked(serverApi.createSite);
const patchSiteMock = vi.mocked(serverApi.patchSite);
const deleteSiteMock = vi.mocked(serverApi.deleteSite);
const usageLogMock = vi.mocked(serverApi.usageLog);

function renderSites(): void {
  render(
    <ToastProvider>
      <SitesPage />
    </ToastProvider>,
  );
}

function renderUsage(): void {
  render(
    <ToastProvider>
      <UsageLogPage />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionState.serverAdmin = true;
  sitesMock.mockResolvedValue([defaultSite, westSite]);
  usageLogMock.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

it('lists sites and does not offer deletion for the default site', async () => {
  renderSites();

  expect(await screen.findByTestId('site-row-1')).toBeInTheDocument();
  expect(screen.getByTestId('sites-table')).toHaveTextContent('West');
  expect(screen.queryByTestId('site-delete-1')).not.toBeInTheDocument();
  expect(screen.getByTestId('site-delete-2')).toBeInTheDocument();
});

it('summarises limits and reports sites without limits', async () => {
  sitesMock.mockResolvedValue([defaultSite, limitedSite]);
  renderSites();

  expect(await screen.findByTestId('site-limits-summary-1')).toHaveTextContent(
    'No limits',
  );
  expect(screen.getByTestId('site-limits-summary-2')).toHaveTextContent(
    'Workbooks 500, Data sources 250, Users 1000, Content size 2048 MB',
  );
  expect(screen.getByTestId('site-limits-2')).toBeInTheDocument();
});

it('only shows the limits button to server administrators', async () => {
  sessionState.serverAdmin = false;
  sitesMock.mockResolvedValue([defaultSite, limitedSite]);
  renderSites();

  expect(await screen.findByTestId('site-row-1')).toBeInTheDocument();
  expect(screen.queryByTestId('site-limits-1')).not.toBeInTheDocument();
  expect(screen.queryByTestId('site-limits-2')).not.toBeInTheDocument();
  expect(screen.getByTestId('site-limits-summary-2')).toHaveTextContent(
    'Workbooks 500',
  );
});

it('pre-fills limits, saves empty fields as null and reloads the sites', async () => {
  const updatedSite: SiteRow = {
    ...limitedSite,
    limits: {
      maxWorkbooks: 750,
      maxDatasources: null,
      maxUsers: 1000,
      maxContentMb: null,
    },
  };
  sitesMock.mockResolvedValueOnce([defaultSite, limitedSite]);
  sitesMock.mockResolvedValueOnce([defaultSite, updatedSite]);
  patchSiteMock.mockResolvedValue(updatedSite);
  renderSites();

  fireEvent.click(await screen.findByTestId('site-limits-2'));

  expect(await screen.findByTestId('limits-form')).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Site limits' })).toBeInTheDocument();
  expect(screen.getByLabelText('Max workbooks')).toHaveValue(500);
  expect(screen.getByLabelText('Max data sources')).toHaveValue(250);
  expect(screen.getByLabelText('Max users')).toHaveValue(1000);
  expect(screen.getByLabelText('Max content size (MB)')).toHaveValue(2048);

  fireEvent.change(screen.getByLabelText('Max workbooks'), {
    target: { value: '750' },
  });
  fireEvent.change(screen.getByLabelText('Max data sources'), {
    target: { value: '' },
  });
  fireEvent.change(screen.getByLabelText('Max content size (MB)'), {
    target: { value: '' },
  });
  fireEvent.submit(screen.getByTestId('limits-form'));

  await waitFor(() => {
    expect(patchSiteMock).toHaveBeenCalledWith(2, {
      limits: {
        maxWorkbooks: 750,
        maxDatasources: null,
        maxUsers: 1000,
        maxContentMb: null,
      },
    });
  });
  await waitFor(() => {
    expect(sitesMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('limits-form')).not.toBeInTheDocument();
  });

  expect(screen.getByTestId('toast')).toHaveTextContent('Site limits saved.');
  expect(screen.getByTestId('site-limits-summary-2')).toHaveTextContent(
    'Workbooks 750, Users 1000',
  );
});

it('validates limits locally as whole numbers greater than or equal to one', async () => {
  renderSites();

  fireEvent.click(await screen.findByTestId('site-limits-2'));
  fireEvent.change(screen.getByLabelText('Max workbooks'), {
    target: { value: '0' },
  });
  fireEvent.submit(screen.getByTestId('limits-form'));

  expect(await screen.findByTestId('limits-error')).toHaveTextContent(
    'Max workbooks must be a whole number greater than or equal to 1',
  );
  expect(patchSiteMock).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Max workbooks'), {
    target: { value: '1.5' },
  });
  fireEvent.submit(screen.getByTestId('limits-form'));

  expect(screen.getByTestId('limits-error')).toHaveTextContent(
    'Max workbooks must be a whole number greater than or equal to 1',
  );
  expect(patchSiteMock).not.toHaveBeenCalled();
  expect(sitesMock).toHaveBeenCalledTimes(1);

  fireEvent.change(screen.getByLabelText('Max workbooks'), {
    target: { value: '2' },
  });
  expect(screen.queryByTestId('limits-error')).not.toBeInTheDocument();
});

it('shows limit API errors with a toast and keeps the form open', async () => {
  patchSiteMock.mockRejectedValue(new Error('Site limits are read only'));
  renderSites();

  fireEvent.click(await screen.findByTestId('site-limits-2'));
  fireEvent.submit(screen.getByTestId('limits-form'));

  await waitFor(() => {
    expect(patchSiteMock).toHaveBeenCalledWith(2, {
      limits: {
        maxWorkbooks: null,
        maxDatasources: null,
        maxUsers: null,
        maxContentMb: null,
      },
    });
  });
  expect(await screen.findByTestId('toast')).toHaveTextContent(
    'Site limits are read only',
  );
  expect(screen.getByTestId('limits-form')).toBeInTheDocument();
  expect(sitesMock).toHaveBeenCalledTimes(1);
});

it('validates the content URL and creates a site', async () => {
  const created: SiteRow = {
    id: 3,
    name: 'Finance',
    contentUrl: 'finance_1',
    state: 'active',
  };
  sitesMock.mockResolvedValue([]);
  createSiteMock.mockResolvedValue(created);
  renderSites();

  await screen.findByText('No sites found.');
  fireEvent.click(screen.getByTestId('site-add'));
  fireEvent.change(screen.getByTestId('site-name'), {
    target: { value: 'Finance' },
  });
  fireEvent.change(screen.getByTestId('site-content-url'), {
    target: { value: 'Finance!' },
  });
  fireEvent.submit(screen.getByTestId('site-add-form'));

  expect(await screen.findByTestId('toast')).toHaveTextContent(
    'Content URL may contain only lowercase letters',
  );
  expect(createSiteMock).not.toHaveBeenCalled();

  fireEvent.change(screen.getByTestId('site-content-url'), {
    target: { value: 'finance_1' },
  });
  fireEvent.submit(screen.getByTestId('site-add-form'));

  await waitFor(() => {
    expect(createSiteMock).toHaveBeenCalledWith({
      name: 'Finance',
      contentUrl: 'finance_1',
    });
  });
  expect(await screen.findByTestId('site-row-3')).toHaveTextContent('finance_1');
  expect(screen.queryByTestId('site-add-dialog')).not.toBeInTheDocument();
});

it('suspends an active site through patchSite', async () => {
  patchSiteMock.mockResolvedValue({ ...westSite, state: 'suspended' });
  renderSites();

  fireEvent.click(await screen.findByTestId('site-toggle-2'));

  await waitFor(() => {
    expect(patchSiteMock).toHaveBeenCalledWith(2, { state: 'suspended' });
    expect(screen.getByTestId('site-state-2')).toHaveTextContent('Suspended');
  });
  expect(screen.getByTestId('site-toggle-2')).toHaveTextContent('Activate');
});

it('deletes a non-default site only after confirmation', async () => {
  deleteSiteMock.mockResolvedValue(undefined);
  renderSites();

  fireEvent.click(await screen.findByTestId('site-delete-2'));
  expect(screen.getByRole('dialog', { name: 'Delete site' })).toBeInTheDocument();
  expect(deleteSiteMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('confirm-ok'));

  await waitFor(() => {
    expect(deleteSiteMock).toHaveBeenCalledWith(2);
    expect(screen.queryByTestId('site-row-2')).not.toBeInTheDocument();
  });
});

it('shows usage detail names and highlights denied events', async () => {
  usageLogMock.mockResolvedValue([viewEvent, deniedEvent]);
  renderUsage();

  const deniedRow = await screen.findByTestId('usage-row-2');
  expect(usageLogMock).toHaveBeenCalledWith({
    action: undefined,
    userId: undefined,
    limit: 200,
  });
  expect(screen.getByTestId('usage-row-1')).toHaveTextContent('Quarterly report');
  expect(deniedRow).toHaveClass('srv-usage-denied');
  expect(deniedRow).toHaveTextContent('Secret datasource');
  expect(deniedRow).toHaveTextContent('System');
});

it('reloads usage events when action and user filters change', async () => {
  renderUsage();
  await screen.findByText('No usage events found.');

  fireEvent.change(screen.getByTestId('usage-action'), {
    target: { value: 'download' },
  });
  await waitFor(() => {
    expect(usageLogMock).toHaveBeenLastCalledWith({
      action: 'download',
      userId: undefined,
      limit: 200,
    });
  });
  await screen.findByText('No usage events found.');

  fireEvent.change(screen.getByTestId('usage-user'), {
    target: { value: '7' },
  });
  fireEvent.submit(screen.getByTestId('usage-filters'));

  await waitFor(() => {
    expect(usageLogMock).toHaveBeenLastCalledWith({
      action: 'download',
      userId: 7,
      limit: 200,
    });
  });
  await screen.findByText('No usage events found.');
  expect(usageLogMock).toHaveBeenCalledTimes(3);
});
