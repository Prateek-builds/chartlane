// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyWorkbook } from '../types';
import { PublishDialog } from './PublishDialog';
import type { PublishDialogProps } from './PublishDialog';

const fetchMock = vi.fn();
const workbook = emptyWorkbook('Sales');

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function renderDialog(overrides: Partial<PublishDialogProps> = {}) {
  const onClose = vi.fn();
  const onPublished = vi.fn();
  const props: PublishDialogProps = {
    open: true,
    onClose,
    kind: 'workbooks',
    workbook,
    defaultName: 'Sales overview',
    onPublished,
    ...overrides,
  };
  render(<PublishDialog {...props} />);
  return { onClose, onPublished };
}

async function loadedProjectSelect(optionCount: number): Promise<HTMLSelectElement> {
  const select = screen.getByLabelText('Project') as HTMLSelectElement;
  await waitFor(() => expect(select.options.length).toBe(optionCount));
  return select;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PublishDialog', () => {
  it('does not load projects while closed', () => {
    const { container } = render(
      <PublishDialog
        open={false}
        onClose={vi.fn()}
        kind="workbooks"
        workbook={workbook}
        defaultName="Sales"
        onPublished={vi.fn()}
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads projects, selects the first, and indents nested names', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, [
      { id: 'root', name: 'Company' },
      { id: 'child', name: 'Finance', parentId: 'root' },
      { id: 'grandchild', name: 'EMEA', parentId: 'child' },
    ]));
    const { onClose } = renderDialog();

    const select = await loadedProjectSelect(3);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/desktop/server/projects');
    expect(select.value).toBe('root');

    const child = select.querySelector('option[value="child"]');
    const grandchild = select.querySelector('option[value="grandchild"]');
    expect(child?.textContent).toBe('\u00a0\u00a0Finance');
    expect(grandchild?.textContent).toBe('\u00a0\u00a0\u00a0\u00a0EMEA');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Sales overview');
    expect((screen.getByLabelText('Live connection') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Prompt users') as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('publishes all options and displays returned warnings', async () => {
    const result = {
      id: 'published-1',
      warnings: ['Extract upload is required', 'Check project permissions'],
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, [
        { id: 'root', name: 'Company' },
        { id: 'child', name: 'Finance', parentId: 'root' },
      ]))
      .mockResolvedValueOnce(jsonResponse(200, result));
    const { onPublished } = renderDialog();

    const select = await loadedProjectSelect(2);
    fireEvent.change(select, { target: { value: 'child' } });
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: '  Quarterly sales  ' },
    });
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Regional performance' },
    });
    fireEvent.change(screen.getByLabelText('Tags (comma separated)'), {
      target: { value: ' sales, finance , , quarterly ' },
    });
    fireEvent.click(screen.getByLabelText('Overwrite'));
    fireEvent.click(screen.getByLabelText('Extract'));
    fireEvent.click(screen.getByLabelText('Embed password'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(onPublished).toHaveBeenCalledWith(result);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const request = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/desktop/server/publish');
    expect(request?.method).toBe('POST');
    const payload = JSON.parse(String(request?.body)) as Record<string, unknown>;
    expect(payload).toEqual({
      kind: 'workbooks',
      projectId: 'child',
      name: 'Quarterly sales',
      workbook,
      overwrite: true,
      extractMode: 'extract',
      embedCredentials: true,
      permissions: 'project',
      includeExternalFiles: false,
      description: 'Regional performance',
      tags: ['sales', 'finance', 'quarterly'],
    });

    expect(screen.getByText('Published successfully.')).toBeTruthy();
    expect(screen.getByText('Extract upload is required')).toBeTruthy();
    expect(screen.getByText('Check project permissions')).toBeTruthy();
  });

  it('shows the overwrite guidance on a publish conflict', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, [{ id: 'root', name: 'Company' }]))
      .mockResolvedValueOnce(jsonResponse(409, { detail: 'already exists' }));
    const { onPublished } = renderDialog();

    await loadedProjectSelect(1);
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('already exists, tick Overwrite');
    expect(onPublished).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('surfaces project loading errors', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { detail: 'not signed in' }));
    renderDialog({ kind: 'datasources' });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('not signed in');
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('heading', { name: 'Publish data source' })).toBeTruthy();
  });
});
