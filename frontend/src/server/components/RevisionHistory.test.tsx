// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { Revision, WorkbookDetail } from '../types';
import { RevisionHistory } from './RevisionHistory';

vi.mock('../serverApi', () => ({
  serverApi: {
    revisions: vi.fn(),
    restoreRevision: vi.fn(),
    downloadUrl: vi.fn(),
  },
}));

const revisionsMock = vi.mocked(serverApi.revisions);
const restoreMock = vi.mocked(serverApi.restoreRevision);
const downloadUrlMock = vi.mocked(serverApi.downloadUrl);

const history: Revision[] = [
  {
    number: 1,
    publisherId: 2,
    publisherName: 'Ada',
    createdAt: '2024-01-01T10:00:00Z',
    size: 1024,
    comment: 'First version',
    current: false,
  },
  {
    number: 2,
    publisherId: 3,
    publisherName: 'Grace',
    createdAt: '2024-02-01T10:00:00Z',
    size: 2048,
    comment: 'Current version',
    current: true,
  },
];

const restoredWorkbook: WorkbookDetail = {
  id: 7,
  name: 'Sales workbook',
  description: '',
  projectId: 1,
  projectPath: 'Default',
  ownerId: 2,
  ownerName: 'Ada',
  updatedAt: '2024-02-01T10:00:00Z',
  currentRevision: 2,
  tags: [],
  viewCount: 0,
  favorite: false,
  thumbnailUrl: '',
  views: [],
  usesDatasources: [],
  capabilities: [],
  revisions: 2,
};

type HistoryProps = ComponentProps<typeof RevisionHistory>;

function renderHistory(overrides: Partial<HistoryProps> = {}): HistoryProps {
  const props: HistoryProps = {
    kind: 'workbooks',
    itemId: 7,
    canRestore: true,
    canDownload: true,
    onClose: vi.fn(),
    onRestored: vi.fn(),
    ...overrides,
  };
  render(<RevisionHistory {...props} />);
  return props;
}

async function confirmFirstRestore(): Promise<void> {
  fireEvent.click(await screen.findByTestId('restore-1'));
  const confirmDialog = screen.getAllByRole('dialog').pop();
  if (!confirmDialog) throw new Error('Confirmation dialog not found');
  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Restore' }));
}

describe('RevisionHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    revisionsMock.mockResolvedValue([...history]);
    restoreMock.mockResolvedValue(restoredWorkbook);
    downloadUrlMock.mockImplementation(
      (kind, id, revision) => `/files/${kind}/${id}/${revision ?? 'current'}`,
    );
  });

  it('shows revisions newest first with the current badge and permitted actions', async () => {
    renderHistory();

    await screen.findByTestId('revision-row-2');
    const rows = screen.getAllByTestId(/^revision-row-/);
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'revision-row-2',
      'revision-row-1',
    ]);
    expect(within(rows[0] as HTMLElement).getByText('Current')).toBeInTheDocument();
    expect(screen.queryByTestId('restore-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('restore-1')).toBeInTheDocument();
    expect(screen.getByTestId('download-1')).toHaveAttribute(
      'href',
      '/files/workbooks/7/1',
    );
    expect(revisionsMock).toHaveBeenCalledWith(7, 'workbooks');
  });

  it('hides restore and download actions when permissions do not allow them', async () => {
    renderHistory({ canRestore: false, canDownload: false });

    await screen.findByTestId('revision-row-1');
    expect(screen.queryByTestId('restore-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('download-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('download-2')).not.toBeInTheDocument();
  });

  it('confirms a restore, calls the API and notifies the parent', async () => {
    const props = renderHistory();

    await confirmFirstRestore();

    await waitFor(() => expect(restoreMock).toHaveBeenCalledWith(7, 1, 'workbooks'));
    await waitFor(() => expect(props.onRestored).toHaveBeenCalledTimes(1));
  });

  it('shows revision loading errors inline', async () => {
    revisionsMock.mockRejectedValue(new Error('History unavailable'));
    renderHistory();

    expect(await screen.findByTestId('revision-error')).toHaveTextContent(
      'History unavailable',
    );
  });

  it('shows restore errors inline without notifying the parent', async () => {
    restoreMock.mockRejectedValue(new Error('Restore failed'));
    const props = renderHistory();

    await confirmFirstRestore();

    expect(await screen.findByTestId('revision-error')).toHaveTextContent('Restore failed');
    expect(props.onRestored).not.toHaveBeenCalled();
  });
});
