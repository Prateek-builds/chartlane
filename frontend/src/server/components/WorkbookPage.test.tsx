// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigate } from '../router';
import { serverApi } from '../serverApi';
import type { WorkbookDetail } from '../types';
import { WorkbookPage } from './WorkbookPage';

vi.mock('../serverApi', () => ({
  serverApi: {
    getWorkbook: vi.fn(),
    logView: vi.fn(),
    addFavorite: vi.fn(),
    removeFavorite: vi.fn(),
    thumbnailUrl: vi.fn(),
  },
}));
vi.mock('../session', () => ({
  useSession: () => ({ me: { user: { id: 7 }, isAdmin: false } }),
}));
vi.mock('../router', () => ({
  navigate: vi.fn(),
  routeHref: vi.fn(
    (name: string, params?: Record<string, string | number>) =>
      name === 'workbook'
        ? `#/workbooks/${params?.id}/v/${params?.view}`
        : '#/explore',
  ),
}));
vi.mock('./Comments', () => ({
  Comments: () => <div data-testid="comments-panel" />,
}));
vi.mock('./CustomViews', () => ({
  CustomViews: () => <div data-testid="custom-views" />,
}));
vi.mock('./ItemActions', () => ({
  ItemActions: () => <div data-testid="actions-menu" />,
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
  api.thumbnailUrl.mockReturnValue('/workbook-thumb.png');
});

describe('WorkbookPage', () => {
  it('renders workbook details and logs a single view', async () => {
    render(<WorkbookPage workbookId={12} />);

    expect(await screen.findByTestId('workbook-title')).toHaveTextContent(
      'Sales overview',
    );
    expect(screen.getByTestId('view-tab-Overview')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('uses-datasources')).toHaveTextContent('Orders');
    expect(screen.getByTestId('uses-datasources')).toHaveTextContent('Certified');
    expect(screen.getByTestId('open-in-editor')).toHaveAttribute(
      'href',
      '/?server=12&view=Overview',
    );
    expect(api.thumbnailUrl).toHaveBeenCalledWith('workbooks', 12);
    await waitFor(() =>
      expect(api.logView).toHaveBeenCalledWith('workbook', 12),
    );
    expect(api.logView).toHaveBeenCalledTimes(1);
  });

  it('adds a favorite and updates the toggle state', async () => {
    render(<WorkbookPage workbookId={12} />);
    const toggle = await screen.findByTestId('fav-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(api.addFavorite).toHaveBeenCalledWith('workbook', 12);
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });
    expect(api.removeFavorite).not.toHaveBeenCalled();
  });

  it('navigates when another view tab is selected', async () => {
    render(<WorkbookPage workbookId={12} />);

    fireEvent.click(await screen.findByTestId('view-tab-Details'));

    expect(navigate).toHaveBeenCalledWith('#/workbooks/12/v/Details');
  });

  it('shows a load error and recovers with Try again', async () => {
    api.getWorkbook.mockRejectedValueOnce(
      Object.assign(new Error('Server unavailable'), { status: 500 }),
    );
    render(<WorkbookPage workbookId={12} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Server unavailable',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByTestId('workbook-title')).toHaveTextContent(
      'Sales overview',
    );
    expect(api.getWorkbook).toHaveBeenCalledTimes(2);
  });
});
