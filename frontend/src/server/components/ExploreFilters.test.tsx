// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import { ExploreFilters } from './ExploreFilters';
import type { ExploreFiltersProps } from './ExploreFilters';

vi.mock('../serverApi', () => ({
  serverApi: {
    tags: vi.fn(),
  },
}));

const mockTags = vi.mocked(serverApi.tags);

function renderFilters(overrides: Partial<ExploreFiltersProps> = {}) {
  const onChange = vi.fn();

  render(
    <ExploreFilters
      type="workbook"
      selectedTags={[]}
      certifiedOnly={false}
      onChange={onChange}
      {...overrides}
    />,
  );

  return onChange;
}

describe('ExploreFilters', () => {
  beforeEach(() => {
    mockTags.mockReset();
    mockTags.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('loads workbook tags, sorts them by count, and limits the chips to twelve', async () => {
    const rows = Array.from({ length: 13 }, (_, index) => ({
      tag: `tag-${index}`,
      count: index + 1,
    }));
    mockTags.mockResolvedValue(rows);

    renderFilters();

    expect(await screen.findByTestId('filter-tag-tag-12')).toHaveTextContent(
      'tag-12 (13)',
    );
    expect(mockTags).toHaveBeenCalledWith('workbook');

    const tagRow = screen.getByTestId('filter-tags');
    const chips = within(tagRow).getAllByRole('button');
    expect(chips).toHaveLength(12);
    expect(chips[0]).toHaveTextContent('tag-12 (13)');
    expect(screen.queryByTestId('filter-tag-tag-0')).not.toBeInTheDocument();
    expect(screen.queryByTestId('filter-clear')).not.toBeInTheDocument();
  });

  it('uses workbook tags for the all view and hides the certified checkbox', async () => {
    mockTags.mockResolvedValue([{ tag: 'sales', count: 4 }]);

    renderFilters({ type: 'all' });

    await screen.findByTestId('filter-tag-sales');
    expect(mockTags).toHaveBeenCalledWith('workbook');
    expect(screen.queryByTestId('filter-certified')).not.toBeInTheDocument();
  });

  it('toggles tag chips and reports the new selection', async () => {
    mockTags.mockResolvedValue([
      { tag: 'sales', count: 8 },
      { tag: 'operations', count: 3 },
    ]);
    const onChange = renderFilters({ selectedTags: ['operations'] });

    const sales = await screen.findByTestId('filter-tag-sales');
    const operations = screen.getByTestId('filter-tag-operations');

    expect(sales).toHaveAttribute('aria-pressed', 'false');
    expect(operations).toHaveAttribute('aria-pressed', 'true');
    expect(sales).toHaveTextContent('sales (8)');

    fireEvent.click(sales);
    expect(onChange).toHaveBeenLastCalledWith({
      tags: ['operations', 'sales'],
      certifiedOnly: false,
    });

    fireEvent.click(operations);
    expect(onChange).toHaveBeenLastCalledWith({
      tags: [],
      certifiedOnly: false,
    });
  });

  it('loads datasource tags and reports certified-only changes', async () => {
    mockTags.mockResolvedValue([{ tag: 'finance', count: 6 }]);
    const onChange = renderFilters({
      type: 'datasource',
      selectedTags: ['finance'],
    });

    await screen.findByTestId('filter-tag-finance');
    expect(mockTags).toHaveBeenCalledWith('datasource');

    const checkbox = screen.getByTestId('filter-certified');
    expect(screen.getByLabelText('Certified only')).toBe(checkbox);
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith({
      tags: ['finance'],
      certifiedOnly: true,
    });
  });

  it('shows Clear filters for an active filter and clears both filter values', () => {
    const onChange = renderFilters({
      type: 'datasource',
      certifiedOnly: true,
    });

    const clear = screen.getByTestId('filter-clear');
    expect(clear).toHaveTextContent('Clear filters');

    fireEvent.click(clear);
    expect(onChange).toHaveBeenCalledWith({
      tags: [],
      certifiedOnly: false,
    });
  });

  it('silently hides tag chips when loading tags fails', async () => {
    mockTags.mockRejectedValueOnce(new Error('Tags are unavailable'));

    renderFilters();

    await waitFor(() => expect(mockTags).toHaveBeenCalledWith('workbook'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('explore-filters')).toBeInTheDocument();
    expect(screen.queryByTestId('filter-tags')).not.toBeInTheDocument();
  });

  it('silently hides tag chips when serverApi.tags is missing', () => {
    const api = serverApi as unknown as { tags?: unknown };
    const originalTags = api.tags;
    api.tags = undefined;

    try {
      renderFilters();

      expect(screen.getByTestId('explore-filters')).toBeInTheDocument();
      expect(screen.queryByTestId('filter-tags')).not.toBeInTheDocument();
    } finally {
      api.tags = originalTags;
    }
  });
});
