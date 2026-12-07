// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { WorkbookDetail } from '../types';
import { WorkbookOverview } from './WorkbookOverview';

vi.mock('../serverApi', () => ({
  serverApi: {
    getWorkbook: vi.fn(),
    logView: vi.fn(),
    addFavorite: vi.fn(),
    removeFavorite: vi.fn(),
  },
}));
vi.mock('../session', () => ({
  useSession: () => ({ me: { user: { id: 7 }, isAdmin: false } }),
}));
vi.mock('../router', () => ({
  navigate: vi.fn(),
  routeHref: vi.fn(
    (name: string, params?: Record<string, string | number>) => {
      if (name === 'workbook') {
        return params?.view === undefined
          ? `#/workbooks/${params?.id}`
          : `#/workbooks/${params?.id}/views/${params?.view}`;
      }
      if (name === 'datasource') {
        return `#/datasources/${params?.id}`;
      }
      if (name === 'explore' && params?.projectId !== undefined) {
        return `#/explore/projects/${params.projectId}`;
      }
      return '#/explore';
    },
  ),
}));
vi.mock('./ItemActions', () => ({
  ItemActions: () => <div data-testid="actions-menu" />,
}));
vi.mock('./ExportMenu', () => ({
  ExportMenu: ({ view }: { view: string }) => (
    <div data-testid={`export-menu-${view}`} />
  ),
}));
vi.mock('./CustomViews', () => ({
  CustomViews: () => <div data-testid="custom-views" />,
}));

const detail: WorkbookDetail = {
  id: 12,
  name: 'Sales overview',
  description: 'Quarterly sales',
  projectId: 3,
  projectPath: 'Default / Sales',
  ownerId: 7,
  ownerName: 'Ada',
  updatedAt: '2024-01-02T00:00:00Z',
  currentRevision: 2,
  tags: ['sales'],
  viewCount: 2,
  favorite: false,
  thumbnailUrl: '/unused.png',
  views: [
    { name: 'Overview', kind: 'dashboard', position: 0 },
    { name: 'Details', kind: 'sheet', position: 1 },
  ],
  usesDatasources: [
    { id: 4, name: 'Orders', certified: true, accessible: true },
  ],
  capabilities: ['Read', 'ViewComments', 'AddComment'],
  revisions: 2,
};

const api = vi.mocked(serverApi);

beforeEach(() => {
  vi.clearAllMocks();
  api.getWorkbook.mockResolvedValue(detail);
  api.logView.mockResolvedValue(undefined);
  api.addFavorite.mockResolvedValue(undefined);
  api.removeFavorite.mockResolvedValue(undefined);
});

describe('WorkbookOverview', () => {
  it('shows the workbook name, owner, and tags in the header', async () => {
    render(<WorkbookOverview workbookId={12} />);

    expect(await screen.findByTestId('workbook-title')).toHaveTextContent(
      'Sales overview',
    );
    expect(screen.getByTestId('workbook-overview')).toHaveTextContent(
      'Owner Ada',
    );
    expect(
      screen.getByRole('list', { name: 'Workbook tags' }),
    ).toHaveTextContent('sales');
    expect(screen.getByTestId('open-in-editor')).toHaveAttribute(
      'href',
      '/?server=12&view=Overview',
    );

    await waitFor(() =>
      expect(api.logView).toHaveBeenCalledWith('workbook', 12),
    );
    expect(api.logView).toHaveBeenCalledTimes(1);
  });

  it('lists one row per view with links to the view routes', async () => {
    render(<WorkbookOverview workbookId={12} />);

    const views = await screen.findByTestId('wbo-views');
    expect(views.querySelectorAll('.srv-wbo-view-row')).toHaveLength(2);
    expect(screen.getByTestId('wbo-view-Overview')).toHaveAttribute(
      'href',
      '#/workbooks/12/views/Overview',
    );
    expect(screen.getByTestId('wbo-view-Details')).toHaveAttribute(
      'href',
      '#/workbooks/12/views/Details',
    );
  });

  it('shows the data source list when the Data Sources tab is selected', async () => {
    render(<WorkbookOverview workbookId={12} />);

    const tab = await screen.findByTestId('wbo-tab-datasources');
    fireEvent.click(tab);

    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('uses-datasources')).toHaveTextContent('Orders');
    expect(screen.getByTestId('uses-datasources')).toHaveTextContent(
      'Certified',
    );
    expect(screen.queryByTestId('wbo-views')).toBeNull();
  });

  it('adds a favorite and removes it on the second click', async () => {
    render(<WorkbookOverview workbookId={12} />);

    const toggle = await screen.findByTestId('fav-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(api.addFavorite).toHaveBeenCalledWith('workbook', 12);
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect((toggle as HTMLButtonElement).disabled).toBe(false);
    });
    expect(api.removeFavorite).not.toHaveBeenCalled();

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(api.removeFavorite).toHaveBeenCalledWith('workbook', 12);
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });
    expect(api.addFavorite).toHaveBeenCalledTimes(1);
    expect(api.removeFavorite).toHaveBeenCalledTimes(1);
  });

  it('shows an alert when the workbook is not found', async () => {
    api.getWorkbook.mockRejectedValueOnce(
      Object.assign(new Error('Not found'), { status: 404 }),
    );
    render(<WorkbookOverview workbookId={12} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This workbook does not exist or you cannot see it',
    );
    expect(screen.getByRole('link', { name: 'Back to explore' })).toHaveAttribute(
      'href',
      '#/explore',
    );
  });
});
