// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MigrationDashboard } from './MigrationDashboard';
import type { MigrationSummary } from './types';

const summary: MigrationSummary = {
  waves: [
    {
      name: 'Wave 1',
      workbooks: [
        { id: 'w1', name: 'Retail', projectPath: 'Finance/Sales', colour: 'green', views: 617, moved: true, chartlaneId: 11, parity: 'diff', codes: [] },
        { id: 'w2', name: 'Trino Revenue', projectPath: 'Finance/Sales', colour: 'amber', views: 70, moved: false, chartlaneId: null, parity: 'pending', codes: ['style_unmapped', 'folders_not_mapped'] },
      ],
      datasources: [{ id: 'd1', name: 'Shared Sales', projectPath: 'Finance', colour: 'green', moved: true, chartlaneId: 5 }],
    },
    {
      name: 'Wave 2',
      workbooks: [{ id: 'w3', name: 'Ops Orders', projectPath: 'Ops', colour: 'red', views: 3, moved: false, chartlaneId: null, parity: 'pending', codes: ['relationships_not_in_phase_one'] }],
      datasources: [],
    },
  ],
  excluded: [
    { id: 'w9', kind: 'workbook', name: 'Broken', reason: 'analysis error: not a workbook', colour: 'red', codes: [], projectPath: 'Ops' },
  ],
  totals: { workbooks: 3, moved: 1, parityMatch: 0, parityDiff: 1, parityPending: 2, byColour: { green: 1, amber: 1, red: 1 } },
};

function mockFetch(payload: unknown, ok = true, status = 200) {
  const fn = vi.fn(async () => ({ ok, status, json: async () => payload }) as Response);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('MigrationDashboard', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it('shows totals, waves, workbooks with colour, moved state and parity', async () => {
    const fetchMock = mockFetch(summary);
    render(<MigrationDashboard />);
    expect(await screen.findByText('Wave 1')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/migrate/summary', expect.anything());
    expect(screen.getByTestId('totals')).toHaveTextContent('3 workbooks');
    expect(screen.getByTestId('totals')).toHaveTextContent('1 moved');
    const row = screen.getByTestId('wb-w1');
    expect(within(row).getByText('Retail')).toBeInTheDocument();
    expect(row).toHaveAttribute('data-colour', 'green');
    expect(row).toHaveAttribute('data-moved', 'true');
    expect(row).toHaveAttribute('data-parity', 'diff');
    expect(within(row).getByText('Finance/Sales')).toBeInTheDocument();
    expect(within(row).getByText('617')).toBeInTheDocument();
    expect(screen.getByTestId('wb-w2')).toHaveAttribute('data-moved', 'false');
    expect(screen.getByTestId('wb-w3')).toHaveAttribute('data-colour', 'red');
    expect(screen.getByText('Wave 2')).toBeInTheDocument();
    expect(screen.getByTestId('ds-d1')).toHaveTextContent('Shared Sales');
  });

  it('shows the import codes of a workbook and the excluded items with their reason', async () => {
    mockFetch(summary);
    render(<MigrationDashboard />);
    await screen.findByText('Wave 1');
    expect(screen.getByTestId('codes-w2')).toHaveTextContent('style_unmapped, folders_not_mapped');
    expect(screen.getByTestId('codes-w1')).toHaveTextContent('');
    const ex = screen.getByTestId('excluded');
    expect(within(ex).getByText('Broken')).toBeInTheDocument();
    expect(ex).toHaveTextContent('analysis error: not a workbook');
    expect(ex).toHaveTextContent('Ops');
  });

  it('moved workbooks link to their ChartLane page', async () => {
    mockFetch(summary);
    render(<MigrationDashboard />);
    const link = await screen.findByRole('link', { name: 'Retail' });
    expect(link).toHaveAttribute('href', '/server/workbooks/11');
    expect(screen.queryByRole('link', { name: 'Trino Revenue' })).toBeNull();
  });

  it('filters workbooks by colour', async () => {
    mockFetch(summary);
    render(<MigrationDashboard />);
    await screen.findByText('Wave 1');
    fireEvent.click(screen.getByRole('button', { name: 'red' }));
    expect(screen.queryByTestId('wb-w1')).toBeNull();
    expect(screen.getByTestId('wb-w3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'all' }));
    expect(screen.getByTestId('wb-w1')).toBeInTheDocument();
  });

  it('shows the server error and can refresh', async () => {
    const fetchMock = mockFetch({ detail: 'Forbidden' }, false, 403);
    render(<MigrationDashboard />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden');
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => summary }) as Response);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByText('Wave 1')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('says so when there is no plan yet', async () => {
    mockFetch({ waves: [], excluded: [], totals: { workbooks: 0, moved: 0, parityMatch: 0, parityDiff: 0, parityPending: 0, byColour: { green: 0, amber: 0, red: 0 } } });
    render(<MigrationDashboard />);
    expect(await screen.findByText(/no waves planned/i)).toBeInTheDocument();
  });
});
