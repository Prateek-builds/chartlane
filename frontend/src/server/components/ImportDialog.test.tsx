// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportButton, ImportDialog } from './ImportDialog';

const publishWorkbookMock = vi.hoisted(() => vi.fn());

vi.mock('../serverApi', () => ({
  serverApi: {
    publishWorkbook: publishWorkbookMock,
  },
}));

const report = (status: string, entries: unknown[], counts: Record<string, number>) => ({ status, counts, entries });
const GREEN = report('amber', [
  { kind: 'worksheet', name: 'S1', status: 'green', code: null, message: '' },
  { kind: 'datasource', name: 'orders', status: 'amber', code: 'credentials_needed', message: 'connection details were kept without secrets' },
], { green: 1, amber: 1, red: 0 });
const RED = report('red', [
  { kind: 'workbook', name: 'x.twb', status: 'red', code: 'relationships_not_in_phase_one', message: 'relationships are not supported' },
], { green: 3, amber: 0, red: 1 });

const CHARTLANE_CONTENT = {
  version: 1,
  sheets: {
    Overview: {
      name: 'Overview',
      kind: 'sheet',
    },
  },
};

function mockFetch(...answers: Array<{ ok?: boolean; status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers.shift() ?? { body: {} };
    return { ok: a.ok ?? true, status: a.status ?? 200, json: async () => a.body } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

function choose(file: File) {
  fireEvent.change(screen.getByTestId('import-file'), { target: { files: [file] } });
}

const FILE = new File(['<workbook/>'], 'orders.twb', { type: 'application/xml' });

describe('ImportDialog', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    publishWorkbookMock.mockReset();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('previews the report after choosing a file and saves nothing yet', async () => {
    const calls = mockFetch({ body: { saved: false, workbookName: 'orders', report: GREEN } });
    render(<ImportDialog projectId={7} onClose={() => {}} />);
    expect(screen.getByTestId('import-file')).toHaveAttribute('accept', expect.stringContaining('.twbx'));
    expect(screen.getByTestId('import-file')).toHaveAttribute('accept', expect.stringContaining('.json'));
    choose(FILE);
    const rep = await screen.findByTestId('import-report');
    expect(rep).toHaveTextContent('1 green');
    expect(rep).toHaveTextContent('1 amber');
    expect(rep).toHaveTextContent('0 red');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/server/workbooks/import');
    const form = calls[0].init.body as FormData;
    expect(form.get('projectId')).toBe('7');
    expect(form.get('commit')).toBe('0');
    expect((form.get('file') as File).name).toBe('orders.twb');
    expect(new Headers(calls[0].init.headers).get('X-ChartLane-Client')).toBe('web');
    const entries = screen.getAllByTestId('import-entry');
    expect(entries).toHaveLength(1);                                    // green entries are folded away
    expect(entries[0]).toHaveTextContent('credentials_needed');
    expect(entries[0]).toHaveTextContent('connection details were kept without secrets');
  });

  it('Import saves and then offers Open and View links', async () => {
    const calls = mockFetch(
      { body: { saved: false, workbookName: 'orders', report: GREEN } },
      { body: { saved: true, workbook: { id: 42, name: 'orders', views: [{ name: 'S1', kind: 'sheet', position: 0 }] }, report: GREEN } },
    );
    const onSaved = vi.fn();
    render(<ImportDialog projectId={7} onClose={() => {}} onSaved={onSaved} />);
    choose(FILE);
    await screen.findByTestId('import-report');
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const open = await screen.findByRole('link', { name: 'Open' });
    expect(open).toHaveAttribute('href', '/?server=42&view=S1');
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute('href', '/server#/workbooks/42');
    const form = calls[1].init.body as FormData;
    expect(form.get('commit')).toBe('1');
    expect(form.get('overwrite')).toBe('0');
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
  });

  it('publishes a ChartLane JSON workbook with its parsed content', async () => {
    const calls = mockFetch();
    const onSaved = vi.fn();
    publishWorkbookMock.mockResolvedValue({
      id: 64,
      name: 'sales',
      views: [{ name: 'Overview', kind: 'sheet', position: 0 }],
    });

    render(<ImportDialog projectId={7} onClose={() => {}} onSaved={onSaved} />);
    choose(new File([JSON.stringify(CHARTLANE_CONTENT)], 'sales.json', { type: 'application/json' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled());
    expect(screen.queryByTestId('import-report')).toBeNull();
    expect(calls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const open = await screen.findByRole('link', { name: 'Open' });

    expect(publishWorkbookMock).toHaveBeenCalledTimes(1);
    expect(publishWorkbookMock).toHaveBeenCalledWith({
      name: 'sales',
      projectId: 7,
      content: CHARTLANE_CONTENT,
      overwrite: false,
    });
    expect(open).toHaveAttribute('href', '/?server=64&view=Overview');
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute('href', '/server#/workbooks/64');
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 64 }));
    expect(calls).toHaveLength(0);
  });

  it('shows an inline error for invalid JSON and does not publish it', async () => {
    const calls = mockFetch();
    render(<ImportDialog projectId={7} onClose={() => {}} />);
    choose(new File(['{not valid JSON'], 'broken.json', { type: 'application/json' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This file is not a ChartLane workbook');
    await waitFor(() => expect(screen.getByTestId('import-file')).toBeEnabled());
    expect(screen.queryByTestId('import-report')).toBeNull();
    expect(publishWorkbookMock).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('shows an inline error for JSON without a sheets object', async () => {
    const calls = mockFetch();
    render(<ImportDialog projectId={7} onClose={() => {}} />);
    choose(new File([JSON.stringify({ name: 'not a workbook' })], 'invalid.json', { type: 'application/json' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This file is not a ChartLane workbook');
    await waitFor(() => expect(screen.getByTestId('import-file')).toBeEnabled());
    expect(publishWorkbookMock).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('a red report shows its reasons and Cancel saves nothing', async () => {
    const calls = mockFetch({ body: { saved: false, workbookName: 'x', report: RED } });
    const onClose = vi.fn();
    render(<ImportDialog projectId={1} onClose={onClose} />);
    choose(FILE);
    const entry = await screen.findByTestId('import-entry');
    expect(entry).toHaveTextContent('relationships are not supported');
    expect(screen.getByTestId('import-report')).toHaveTextContent('1 red');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(calls).toHaveLength(1);                                       // only the preview was sent
  });

  it('shows the server error and keeps Replace as an explicit choice after a 409', async () => {
    const calls = mockFetch(
      { body: { saved: false, workbookName: 'orders', report: GREEN } },
      { ok: false, status: 409, body: { detail: 'already exists' } },
      { body: { saved: true, workbook: { id: 5, name: 'orders', views: [] }, report: GREEN } },
    );
    render(<ImportDialog projectId={7} onClose={() => {}} />);
    choose(FILE);
    await screen.findByTestId('import-report');
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
    fireEvent.click(screen.getByLabelText('Replace if it exists'));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'View' })).toBeInTheDocument());
    expect((calls[2].init.body as FormData).get('overwrite')).toBe('1');
  });

  it('a preview failure is shown as an alert', async () => {
    mockFetch({ ok: false, status: 422, body: { detail: 'not a Tableau file' } });
    render(<ImportDialog projectId={7} onClose={() => {}} />);
    choose(FILE);
    expect(await screen.findByRole('alert')).toHaveTextContent('not a Tableau file');
    expect(screen.queryByTestId('import-report')).toBeNull();
  });
});

describe('ImportButton', () => {
  it('opens the dialog from an Upload workbook button and closes it again', () => {
    render(<ImportButton projectId={3} />);
    expect(screen.queryByTestId('import-file')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Upload workbook' }));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getByTestId('import-file')).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders nothing without a project', () => {
    render(<ImportButton projectId={null} />);
    expect(screen.queryByRole('button', { name: 'Upload workbook' })).toBeNull();
  });
});
