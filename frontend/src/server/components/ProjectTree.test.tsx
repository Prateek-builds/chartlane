// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../types';
import { ProjectTree } from './ProjectTree';

vi.mock('../serverApi', () => ({ serverApi: {} }));

afterEach(cleanup);

function makeProject(
  id: number,
  name: string,
  parentId: number | null = null,
  patch: Partial<Project> = {},
): Project {
  return {
    id,
    parentId,
    name,
    description: '',
    ownerId: 1,
    ownerName: 'Owner',
    contentPermissions: 'managed_by_owner',
    path: `/${name}`,
    capabilities: [],
    workbookCount: 0,
    datasourceCount: 0,
    ...patch,
  };
}

describe('ProjectTree', () => {
  it('nests and sorts children, surfaces orphans, and shows counts and locks', () => {
    render(
      <ProjectTree
        projects={[
          makeProject(1, 'Parent', null, { workbookCount: 1 }),
          makeProject(3, 'Zulu', 1),
          makeProject(2, 'Alpha', 1, {
            workbookCount: 2,
            datasourceCount: 1,
            contentPermissions: 'locked_to_project',
          }),
          makeProject(4, 'Orphan', 99),
        ]}
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByTestId('tree-node-4')).toBeInTheDocument();
    expect(screen.queryByTestId('tree-node-2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Parent' }));

    const group = screen.getByRole('group', { name: 'Parent' });
    expect(Array.from(group.querySelectorAll('.srv-tree-name')).map((el) => el.textContent))
      .toEqual(['Alpha', 'Zulu']);
    expect(screen.getByTestId('tree-node-1')).toHaveTextContent('1');

    const alpha = screen.getByTestId('tree-node-2');
    expect(alpha).toHaveTextContent('3');
    expect(within(alpha).getByTitle('Content permissions are locked')).toBeInTheDocument();
  });

  it('expands only the selected path by default and marks the selection', () => {
    render(
      <ProjectTree
        projects={[
          makeProject(1, 'Parent'),
          makeProject(2, 'Child', 1),
          makeProject(3, 'Leaf', 2),
          makeProject(4, 'Other'),
          makeProject(5, 'Hidden', 4),
        ]}
        selectedId={3}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByTestId('tree-node-1')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tree-node-2')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tree-node-3')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('tree-node-4')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('tree-node-5')).not.toBeInTheDocument();
    expect(screen.getByTestId('tree-all')).toHaveAttribute('aria-selected', 'false');
  });

  it('selects with click or Enter and supports All content', () => {
    const onSelect = vi.fn();
    render(
      <ProjectTree projects={[makeProject(1, 'Parent')]} selectedId={null} onSelect={onSelect} />,
    );

    const node = screen.getByTestId('tree-node-1');
    fireEvent.click(node);
    fireEvent.keyDown(node, { key: 'Enter' });
    expect(onSelect).toHaveBeenNthCalledWith(1, 1);
    expect(onSelect).toHaveBeenNthCalledWith(2, 1);

    expect(screen.getByTestId('tree-all')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByTestId('tree-all'));
    expect(onSelect).toHaveBeenNthCalledWith(3, null);
  });

  it('expands and collapses with chevrons and arrow keys', () => {
    render(
      <ProjectTree
        projects={[makeProject(1, 'Parent'), makeProject(2, 'Child', 1)]}
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    const parent = screen.getByTestId('tree-node-1');
    expect(parent).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(parent, { key: 'ArrowRight' });
    expect(screen.getByTestId('tree-node-2')).toBeInTheDocument();
    fireEvent.keyDown(parent, { key: 'ArrowLeft' });
    expect(screen.queryByTestId('tree-node-2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand Parent' }));
    expect(screen.getByTestId('tree-node-2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Parent' }));
    expect(screen.queryByTestId('tree-node-2')).not.toBeInTheDocument();
  });
});
