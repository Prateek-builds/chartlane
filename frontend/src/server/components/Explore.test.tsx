// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { ContentKind, Project, WorkbookSummary } from '../types';
import type { ContentGridItem } from './ContentGrid';
import { Explore } from './Explore';

vi.mock('../serverApi', () => ({
  serverApi: {
    listProjects: vi.fn(),
    listWorkbooks: vi.fn(),
    listDatasources: vi.fn(),
    addFavorite: vi.fn(),
    removeFavorite: vi.fn(),
    createProject: vi.fn(),
  },
}));

vi.mock('../router', () => ({
  navigate: vi.fn(),
  routeHref: vi.fn(() => '#/explore'),
}));

vi.mock('../session', () => ({
  useSession: () => ({ me: { isAdmin: false } }),
}));

vi.mock('./ProjectTree', () => ({
  ProjectTree: ({ projects }: { projects: Project[] }) => (
    <div data-testid="project-tree">
      {projects.map((project) => (
        <span key={project.id}>{project.name}</span>
      ))}
    </div>
  ),
}));

vi.mock('./ContentGrid', () => ({
  ContentGrid: ({ items, emptyMessage, onToggleFavorite }: {
    items: ContentGridItem[];
    emptyMessage: string;
    onToggleFavorite: (kind: ContentKind, id: number) => void;
  }) => (
    <div data-testid="content-grid">
      {items.length === 0 && <p>{emptyMessage}</p>}
      {items.map(({ kind, item }) => (
        <div key={`${kind}-${item.id}`}>
          <span>{item.name}</span>
          <button
            type="button"
            data-testid="fav-toggle"
            onClick={() => onToggleFavorite(kind, item.id)}
          >
            Favourite
          </button>
        </div>
      ))}
    </div>
  ),
}));

const project: Project = {
  id: 2, parentId: null, name: 'Operations', description: '', ownerId: 3,
  ownerName: 'Ada', contentPermissions: 'managed_by_owner', path: 'Operations',
  capabilities: [], workbookCount: 1, datasourceCount: 0,
};

const workbook: WorkbookSummary = {
  id: 1, name: 'Sales', description: '', projectId: 2, projectPath: 'Operations',
  ownerId: 3, ownerName: 'Ada', updatedAt: '2024-01-02T00:00:00Z',
  currentRevision: 1, tags: [], viewCount: 4, favorite: false, thumbnailUrl: '/sales.png',
};

const api = vi.mocked(serverApi);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.listProjects.mockResolvedValue([]);
  api.listWorkbooks.mockResolvedValue({ items: [], total: 0 });
  api.listDatasources.mockResolvedValue({ items: [], total: 0 });
  api.addFavorite.mockResolvedValue(undefined);
});

describe('Explore', () => {
  it('loads projects and content and renders the explore controls', async () => {
    api.listProjects.mockResolvedValue([project]);
    api.listWorkbooks.mockResolvedValue({ items: [workbook], total: 1 });

    render(<Explore projectId={null} />);

    expect(await screen.findByText('Operations')).toBeInTheDocument();
    expect(await screen.findByText('Sales')).toBeInTheDocument();
    expect(screen.getByTestId('content-grid')).toBeInTheDocument();
    expect(screen.getByTestId('tab-all')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('sort-select')).toHaveValue('updated');
    expect(screen.getByTestId('view-toggle')).toHaveTextContent('List view');
    expect(api.listWorkbooks).toHaveBeenCalledWith({
      projectId: undefined, sort: 'updated', limit: 48, offset: 0,
    });
    expect(api.listDatasources).toHaveBeenCalledWith({
      projectId: undefined, sort: 'updated', limit: 48, offset: 0,
    });
  });

  it('adds a favourite through the API when toggled', async () => {
    api.listWorkbooks.mockResolvedValue({ items: [workbook], total: 1 });

    render(<Explore projectId={null} />);
    await screen.findByText('Sales');
    fireEvent.click(screen.getByTestId('fav-toggle'));

    await waitFor(() => {
      expect(api.addFavorite).toHaveBeenCalledWith('workbook', workbook.id);
    });
    expect(api.removeFavorite).not.toHaveBeenCalled();
  });

  it('shows the empty state when there is no content', async () => {
    render(<Explore projectId={null} />);

    expect(await screen.findByText(
      'No content found. There are no workbooks or data sources to show.',
    )).toBeInTheDocument();
    expect(screen.queryByTestId('load-more')).not.toBeInTheDocument();
  });

  it('shows the request error when content loading fails', async () => {
    api.listWorkbooks.mockRejectedValue(new Error('Content unavailable'));

    render(<Explore projectId={null} />);

    const toast = await screen.findByTestId('toast');
    expect(toast).toHaveAttribute('role', 'alert');
    expect(toast).toHaveTextContent('Content unavailable');
  });
});
