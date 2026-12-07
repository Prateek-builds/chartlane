// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatasourcePage } from './DatasourcePage';
import type { DatasourceDetail, DatasourceUsage } from '../types';

const mocks = vi.hoisted(() => ({
  getDatasource: vi.fn(),
  datasourceUsage: vi.fn(),
  logView: vi.fn(),
  addFavorite: vi.fn(),
  removeFavorite: vi.fn(),
  certify: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('../serverApi', () => ({
  serverApi: {
    getDatasource: mocks.getDatasource,
    datasourceUsage: mocks.datasourceUsage,
    logView: mocks.logView,
    addFavorite: mocks.addFavorite,
    removeFavorite: mocks.removeFavorite,
    certify: mocks.certify,
  },
}));

vi.mock('../router', () => ({
  navigate: vi.fn(),
  routeHref: vi.fn((name: string) =>
    name === 'explore' ? '#/explore' : '#/workbook',
  ),
}));

vi.mock('../session', () => ({
  useSession: () => ({ me: { isAdmin: true } }),
}));

vi.mock('../components/Toast', () => ({
  useToast: () => ({ show: mocks.showToast }),
}));

vi.mock('../components/ItemActions', () => ({
  ItemActions: () => null,
}));

function makeDatasource(
  overrides: Partial<DatasourceDetail> = {},
): DatasourceDetail {
  return {
    id: 7,
    name: 'Sales warehouse',
    description: 'Curated sales data',
    projectId: 2,
    projectPath: 'Operations / Sales',
    ownerId: 3,
    ownerName: 'Ada Lovelace',
    updatedAt: '2025-01-02T03:04:05.000Z',
    currentRevision: 4,
    tags: [],
    viewCount: 0,
    favorite: false,
    thumbnailUrl: '',
    connectionType: 'PostgreSQL',
    certified: false,
    certificationNote: '',
    capabilities: ['Read'],
    revisions: 4,
    ...overrides,
  };
}

const usage: DatasourceUsage = {
  workbooks: [{ id: 11, name: 'Revenue', projectPath: 'Operations' }],
  hidden: 2,
};

describe('DatasourcePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDatasource.mockResolvedValue(makeDatasource());
    mocks.datasourceUsage.mockResolvedValue(usage);
    mocks.logView.mockResolvedValue(undefined);
    mocks.addFavorite.mockResolvedValue(undefined);
    mocks.removeFavorite.mockResolvedValue(undefined);
    mocks.certify.mockResolvedValue(undefined);
  });

  it('renders datasource details and workbook usage, logging the view once', async () => {
    render(<DatasourcePage datasourceId={7} />);

    expect(await screen.findByTestId('datasource-title')).toHaveTextContent(
      'Sales warehouse',
    );
    expect(screen.getByTestId('used-by')).toHaveTextContent(
      'Used by 1 workbooks',
    );
    expect(screen.getByTestId('hidden-count')).toHaveTextContent(
      '(2 more you cannot see)',
    );
    expect(screen.getByRole('link', { name: 'Revenue' })).toBeInTheDocument();
    expect(mocks.logView).toHaveBeenCalledWith('datasource', 7);
    expect(mocks.logView).toHaveBeenCalledTimes(1);
  });

  it('shows extract freshness and a failed refresh badge in the header meta', async () => {
    const lastRefreshed = '2025-01-03T04:05:06.000Z';
    mocks.getDatasource.mockResolvedValueOnce(
      makeDatasource({
        extract: {
          enabled: true,
          lastRefreshed,
          status: 'failed',
          rows: 1250,
          mode: 'full',
        },
      }),
    );

    render(<DatasourcePage datasourceId={7} />);

    const freshness = await screen.findByTestId('extract-freshness');
    expect(freshness.textContent).toContain(
      `Extract refreshed ${new Date(lastRefreshed).toLocaleString()} (1250 rows)`,
    );
    expect(screen.getByText('Last refresh failed')).toHaveClass(
      'srv-status-failed',
    );
  });

  it('certifies with a trimmed note and reloads the datasource', async () => {
    render(<DatasourcePage datasourceId={7} />);
    await screen.findByTestId('datasource-title');

    fireEvent.change(screen.getByTestId('certification-note-input'), {
      target: { value: '  Trusted source  ' },
    });
    fireEvent.click(screen.getByTestId('certify-toggle'));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith(
        'Data source certified.',
        'success',
      ),
    );
    expect(mocks.certify).toHaveBeenCalledWith(7, true, 'Trusted source');
    await waitFor(() => expect(mocks.getDatasource).toHaveBeenCalledTimes(2));
  });

  it('shows the API error when certification fails', async () => {
    mocks.certify.mockRejectedValueOnce({
      status: 403,
      message: 'Only project leaders can certify',
    });
    render(<DatasourcePage datasourceId={7} />);
    await screen.findByTestId('datasource-title');

    fireEvent.click(screen.getByTestId('certify-toggle'));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith(
        'Only project leaders can certify',
        'error',
      ),
    );
    expect(mocks.getDatasource).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('certify-toggle')).toHaveTextContent('Certify');
  });

  it('renders the not-found error state', async () => {
    mocks.getDatasource.mockRejectedValueOnce({ status: 404 });
    render(<DatasourcePage datasourceId={7} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Data source not found or you do not have access to it.',
    );
    expect(screen.getByRole('link', { name: 'Back to Explore' })).toHaveAttribute(
      'href',
      '#/explore',
    );
    expect(screen.queryByTestId('used-by')).not.toBeInTheDocument();
  });
});
