// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EditPublishedPage from './EditPublishedPage';
import { previewData } from './api';
import { fetchPublishedDraft, publishRevision } from './api2';
import type { DatasourceDraftPublished } from './types2';

vi.mock('./api', () => ({
  previewData: vi.fn(),
  testConnection: vi.fn(),
}));

vi.mock('./api2', () => ({
  fetchPublishedDraft: vi.fn(),
  publishRevision: vi.fn(),
  runExtractWithOptions: vi.fn(),
  uploadExtractFile: vi.fn(),
}));

function makeDraft(
  overrides: Partial<DatasourceDraftPublished> = {},
): DatasourceDraftPublished {
  return {
    id: 7,
    name: 'Sales warehouse',
    projectId: 2,
    revision: 2,
    kind: 'trino',
    connection: {
      host: 'warehouse.example.com',
      port: 8080,
      database: 'sales',
      schema: 'analytics',
      identity: 'none',
      initialSql: '',
      options: {},
      credentials: 'embedded',
      hasCredentials: true,
      user: '',
    },
    table: 'ORDERS',
    customSql: '',
    parameters: [],
    mode: 'extract',
    extract: { mode: 'full', key: '' },
    filters: [],
    ...overrides,
  };
}

function renderPage(
  onDone = vi.fn(),
  onCancel = vi.fn(),
): { onDone: ReturnType<typeof vi.fn>; onCancel: ReturnType<typeof vi.fn> } {
  render(
    <EditPublishedPage
      id={7}
      onDone={onDone}
      onCancel={onCancel}
      parameters={[]}
    />,
  );
  return { onDone, onCancel };
}

describe('EditPublishedPage', () => {
  beforeEach(() => {
    vi.mocked(fetchPublishedDraft).mockReset().mockResolvedValue(makeDraft());
    vi.mocked(previewData).mockReset().mockResolvedValue({
      columns: [{ name: 'Order ID', type: 'INTEGER' }],
      rows: [[42]],
      truncated: false,
      ms: 4,
    });
    vi.mocked(publishRevision).mockReset().mockResolvedValue({
      id: '7',
      revision: 3,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('loads the revision, previews data and publishes a changed draft', async () => {
    const { onDone } = renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Sales warehouse' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Revision 2')).toBeInTheDocument();
    expect(screen.getByTestId('ds-edit-connection-summary')).toHaveTextContent(
      'warehouse.example.com:8080',
    );

    const publish = screen.getByRole('button', {
      name: 'Publish changes',
    }) as HTMLButtonElement;
    expect(publish).toBeDisabled();
    expect(await screen.findByText('Order ID')).toBeInTheDocument();
    expect(previewData).toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Table'), {
      target: { value: 'ORDERS_NEW' },
    });
    expect(publish).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Comment'), {
      target: { value: 'Use the new orders table' },
    });
    fireEvent.click(publish);

    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith({ id: '7', revision: 3 }),
    );
    expect(publishRevision).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ table: 'ORDERS_NEW' }),
      'Use the new orders table',
    );
  });

  it('prefills the connection and supports prompt credentials', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Sales warehouse' });

    fireEvent.click(screen.getByRole('button', { name: 'Edit connection…' }));
    expect(screen.getByLabelText('Server')).toHaveValue(
      'warehouse.example.com',
    );
    expect(screen.getByLabelText('Catalog')).toHaveValue('sales');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(
      screen.getByText('Leave empty to keep the saved credentials'),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('radio', {
        name: 'Ask users for their own username and password',
      }),
    );
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(screen.queryByTestId('ds-server-dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeEnabled();
  });

  it('edits custom SQL and enables publishing', async () => {
    vi.mocked(fetchPublishedDraft).mockResolvedValue(
      makeDraft({ table: '', customSql: 'SELECT 1 AS value' }),
    );
    renderPage();
    await screen.findByRole('heading', { name: 'Sales warehouse' });

    fireEvent.click(screen.getByRole('button', { name: 'Edit custom SQL' }));
    fireEvent.change(screen.getByLabelText('SQL'), {
      target: { value: 'SELECT 2 AS value' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('SELECT 2 AS value')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeEnabled();
  });

  it('calls onCancel without publishing', async () => {
    const onCancel = vi.fn();
    renderPage(vi.fn(), onCancel);
    await screen.findByRole('heading', { name: 'Sales warehouse' });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(publishRevision).not.toHaveBeenCalled();
  });
});
