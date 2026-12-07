// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { Project } from '../types';
import { MoveDialog } from './MoveDialog';

vi.mock('../serverApi', () => ({
  serverApi: {
    listProjects: vi.fn(),
    moveItem: vi.fn(),
  },
}));

const listProjectsMock = vi.mocked(serverApi.listProjects);
const moveItemMock = vi.mocked(serverApi.moveItem);

function project(
  id: number,
  name: string,
  options: { parentId?: number | null; path?: string; capabilities?: string[] } = {},
): Project {
  return {
    id,
    parentId: options.parentId ?? null,
    name,
    description: '',
    ownerId: 1,
    ownerName: 'Owner',
    contentPermissions: 'managed_by_owner',
    path: options.path ?? name,
    capabilities: options.capabilities ?? ['Write'],
    workbookCount: 0,
    datasourceCount: 0,
  };
}

function renderDialog() {
  const onMoved = vi.fn();
  render(
    <MoveDialog
      kind="workbooks"
      itemId={7}
      currentProjectId={1}
      onClose={vi.fn()}
      onMoved={onMoved}
    />,
  );
  return onMoved;
}

describe('MoveDialog', () => {
  beforeEach(() => {
    listProjectsMock.mockReset();
    moveItemMock.mockReset();
  });

  afterEach(cleanup);

  it('lists writable projects by path, indents children, and disables the current project', async () => {
    listProjectsMock.mockResolvedValue([
      project(2, 'Child', { parentId: 1, path: 'Root / Child' }),
      project(3, 'Read only', { capabilities: ['Read'] }),
      project(1, 'Root'),
    ]);
    renderDialog();

    const child = await screen.findByTestId('move-project-2');
    expect(listProjectsMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('value'))).toEqual([
      '1',
      '2',
    ]);
    expect(screen.getByTestId('move-project-1')).toBeDisabled();
    expect(child).toBeEnabled();
    expect(screen.queryByTestId('move-project-3')).not.toBeInTheDocument();
    expect(screen.getByTestId('move-project-row-2')).toHaveStyle('padding-left: 20px');
    expect(screen.getByTestId('move-submit')).toBeDisabled();
  });

  it('moves the item to the selected project and calls onMoved', async () => {
    listProjectsMock.mockResolvedValue([project(1, 'Root'), project(2, 'Destination')]);
    moveItemMock.mockResolvedValue(undefined);
    const onMoved = renderDialog();

    fireEvent.click(await screen.findByTestId('move-project-2'));
    fireEvent.click(screen.getByTestId('move-submit'));

    await waitFor(() => {
      expect(moveItemMock).toHaveBeenCalledWith('workbooks', 7, 2);
      expect(onMoved).toHaveBeenCalledTimes(1);
    });
  });

  it('shows a 409 name clash inline without closing or reporting success', async () => {
    listProjectsMock.mockResolvedValue([project(1, 'Root'), project(2, 'Destination')]);
    moveItemMock.mockRejectedValue(
      Object.assign(new Error('A workbook with the same name already exists in that project.'), {
        status: 409,
      }),
    );
    const onMoved = renderDialog();

    fireEvent.click(await screen.findByTestId('move-project-2'));
    fireEvent.click(screen.getByTestId('move-submit'));

    expect(await screen.findByTestId('move-error')).toHaveTextContent('same name already exists');
    expect(onMoved).not.toHaveBeenCalled();
    expect(screen.getByTestId('move-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('move-submit')).toBeEnabled();
  });

  it('shows project loading errors inline', async () => {
    listProjectsMock.mockRejectedValue(new Error('Project list unavailable'));
    renderDialog();

    expect(await screen.findByTestId('move-error')).toHaveTextContent(
      'Project list unavailable',
    );
    expect(screen.getByTestId('move-submit')).toBeDisabled();
    expect(moveItemMock).not.toHaveBeenCalled();
  });
});
