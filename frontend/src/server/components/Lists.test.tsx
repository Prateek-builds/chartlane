// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Favorites } from './Favorites';
import { Recents } from './Recents';
import { SearchResults } from './SearchResults';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';

vi.mock('../serverApi', () => ({
  serverApi: {
    search: vi.fn(),
    favorites: vi.fn(),
    removeFavorite: vi.fn(),
    recents: vi.fn(),
    thumbnailUrl: vi.fn(),
  },
}));

vi.mock('../router', () => ({
  navigate: vi.fn(),
  routeHref: vi.fn(),
}));

const searchMock = vi.mocked(serverApi.search);
const favoritesMock = vi.mocked(serverApi.favorites);
const removeFavoriteMock = vi.mocked(serverApi.removeFavorite);
const recentsMock = vi.mocked(serverApi.recents);
const thumbnailUrlMock = vi.mocked(serverApi.thumbnailUrl);
const routeHrefMock = vi.mocked(routeHref);
const navigateMock = vi.mocked(navigate);

beforeEach(() => {
  vi.resetAllMocks();
  routeHrefMock.mockImplementation((name, params = {}) => {
    if (name === 'workbook') {
      return `#/workbooks/${String(params.id)}`;
    }
    if (name === 'datasource') {
      return `#/datasources/${String(params.id)}`;
    }
    if (name === 'explore' && params.projectId !== undefined) {
      return `#/explore/p/${String(params.projectId)}`;
    }
    return '#/explore';
  });
  searchMock.mockResolvedValue([]);
  favoritesMock.mockResolvedValue([]);
  removeFavoriteMock.mockResolvedValue(undefined);
  recentsMock.mockResolvedValue([]);
  thumbnailUrlMock.mockImplementation(
    (kind, id) => `/thumbnails/${kind}/${id}.png`,
  );
});

afterEach(() => {
  cleanup();
});

describe('server list pages', () => {
  it('groups search results, highlights names and builds item routes', async () => {
    searchMock.mockResolvedValue([
      {
        type: 'workbook',
        id: 11,
        name: 'Sales overview',
        projectPath: 'Finance / Revenue',
        description: 'Quarterly sales',
      },
      {
        type: 'datasource',
        id: 4,
        name: 'Sales warehouse',
        projectPath: 'Finance',
        certified: true,
      },
      { type: 'project', id: 8, name: 'Sales', projectPath: 'Sales' },
    ]);

    render(<SearchResults q="Sales" />);
    const workbook = await screen.findByTestId('search-result-workbook-11');

    expect(searchMock).toHaveBeenCalledWith('Sales');
    expect(screen.getByRole('heading', { name: 'Workbooks' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Data sources' })).toBeInTheDocument();
    expect(within(workbook).getByText('Sales', { selector: 'mark' })).toBeInTheDocument();
    expect(screen.getByText('Certified')).toBeInTheDocument();

    const open = within(workbook).getByRole('link');
    expect(open).toHaveAttribute('href', '#/workbooks/11');
    fireEvent.click(open);
    expect(navigateMock).toHaveBeenCalledWith('#/workbooks/11');

    const project = screen.getByTestId('search-result-project-8');
    expect(within(project).getByRole('link')).toHaveAttribute(
      'href',
      '#/explore/p/8',
    );
    expect(routeHrefMock).toHaveBeenCalledWith('explore', { projectId: 8 });
  });

  it('shows the search empty state', async () => {
    render(<SearchResults q="missing" />);
    expect(await screen.findByText('No results for missing')).toBeInTheDocument();
  });

  it('highlights literal markup as text without creating elements', async () => {
    searchMock.mockResolvedValue([
      {
        type: 'workbook',
        id: 1,
        name: 'Literal <img> value',
        projectPath: 'Safe',
        description: '<script>alert(1)</script>',
      },
    ]);

    render(<SearchResults q="<img>" />);
    const row = await screen.findByTestId('search-result-workbook-1');
    expect(within(row).getByText('<img>', { selector: 'mark' })).toBeInTheDocument();
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('script')).toBeNull();
  });

  it('opens favorite cards and removes them through the API', async () => {
    favoritesMock.mockResolvedValue([
      {
        itemType: 'workbook',
        itemId: 11,
        name: 'Executive dashboard',
        projectPath: 'Finance',
      },
    ]);

    render(<Favorites />);
    const card = await screen.findByTestId('favorite-workbook-11');
    expect(card).toHaveClass('srv-list-card');
    expect(screen.getByTestId('favorites-list')).toHaveClass('srv-list-cards');
    expect(card.querySelector('img')).toHaveAttribute(
      'src',
      '/thumbnails/workbooks/11.png',
    );
    expect(thumbnailUrlMock).toHaveBeenCalledWith('workbooks', 11);
    expect(within(card).getByText('Executive dashboard')).toBeInTheDocument();
    expect(within(card).getByText('Finance')).toBeInTheDocument();

    const open = within(card).getByRole('link', {
      name: 'Open Executive dashboard',
    });
    expect(open).toHaveAttribute('href', '#/workbooks/11');
    expect(open).toHaveAttribute('data-testid', 'favorite-open-workbook-11');
    fireEvent.click(open);
    expect(navigateMock).toHaveBeenCalledWith('#/workbooks/11');

    const removeButton = screen.getByTestId('favorite-remove-workbook-11');
    expect(removeButton.querySelector('svg')).not.toBeNull();
    expect(removeButton).toHaveAttribute(
      'aria-label',
      'Remove Executive dashboard from favorites',
    );
    fireEvent.click(removeButton);
    await waitFor(() =>
      expect(removeFavoriteMock).toHaveBeenCalledWith('workbook', 11),
    );
    await waitFor(() =>
      expect(screen.queryByTestId('favorite-workbook-11')).not.toBeInTheDocument(),
    );

    const emptyMessage = screen.getByText(
      'No favourites yet. Click the star on any workbook.',
    );
    expect(emptyMessage).toBeInTheDocument();
    expect(
      emptyMessage.closest('.srv-list-empty-state')?.querySelector('svg'),
    ).not.toBeNull();
    expect(screen.queryByTestId('favorites-list')).not.toBeInTheDocument();
  });

  it('uses a folder tile for favorite projects and opens the project', async () => {
    favoritesMock.mockResolvedValue([
      {
        itemType: 'project',
        itemId: 8,
        name: 'Sales',
        projectPath: 'Sales',
      },
    ]);

    render(<Favorites />);
    const card = await screen.findByTestId('favorite-project-8');

    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.srv-list-card-folder svg')).not.toBeNull();
    expect(thumbnailUrlMock).not.toHaveBeenCalled();

    const open = within(card).getByRole('link', { name: 'Open Sales' });
    expect(open).toHaveAttribute('href', '#/explore/p/8');
    fireEvent.click(open);
    expect(navigateMock).toHaveBeenCalledWith('#/explore/p/8');
  });

  it('loads 30 recents, displays thumbnails and relative times, and opens cards', async () => {
    recentsMock.mockResolvedValue([
      {
        itemType: 'datasource',
        itemId: 4,
        name: 'Revenue warehouse',
        projectPath: 'Finance / Revenue',
        viewedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      },
    ]);

    render(<Recents />);
    const card = await screen.findByTestId('recent-datasource-4');
    expect(recentsMock).toHaveBeenCalledWith(30);
    expect(card).toHaveClass('srv-list-card');
    expect(screen.getByTestId('recents-list')).toHaveClass('srv-list-cards');
    expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    expect(card).toHaveTextContent('Viewed 5 minutes ago');
    expect(within(card).getByText('Finance / Revenue')).toBeInTheDocument();
    expect(card.querySelector('img')).toHaveAttribute(
      'src',
      '/thumbnails/datasources/4.png',
    );
    expect(thumbnailUrlMock).toHaveBeenCalledWith('datasources', 4);

    const open = within(card).getByRole('link', {
      name: 'Open Revenue warehouse',
    });
    expect(open).toHaveAttribute('href', '#/datasources/4');
    expect(open).toHaveAttribute('data-testid', 'recent-open-datasource-4');
    fireEvent.click(open);
    expect(navigateMock).toHaveBeenCalledWith('#/datasources/4');
  });

  it('uses a folder tile for recent projects and preserves modified clicks', async () => {
    recentsMock.mockResolvedValue([
      {
        itemType: 'project',
        itemId: 8,
        name: 'Sales',
        projectPath: 'Sales',
        viewedAt: new Date().toISOString(),
      },
    ]);

    render(<Recents />);
    const card = await screen.findByTestId('recent-project-8');
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.srv-list-card-folder svg')).not.toBeNull();
    expect(thumbnailUrlMock).not.toHaveBeenCalled();
    expect(card).toHaveTextContent('Viewed just now');

    const open = within(card).getByRole('link', { name: 'Open Sales' });
    expect(open).toHaveAttribute('href', '#/explore/p/8');
    fireEvent.click(open, { ctrlKey: true });
    expect(navigateMock).not.toHaveBeenCalled();

    fireEvent.click(open);
    expect(navigateMock).toHaveBeenCalledWith('#/explore/p/8');
  });

  it('shows the recents empty state with an icon', async () => {
    render(<Recents />);

    const emptyMessage = await screen.findByText('Nothing viewed yet');
    expect(emptyMessage).toBeInTheDocument();
    expect(
      emptyMessage.closest('.srv-list-empty-state')?.querySelector('svg'),
    ).not.toBeNull();
    expect(screen.queryByTestId('recents-list')).not.toBeInTheDocument();
  });
});
