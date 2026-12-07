// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { ViewFilterValue } from '../types';
import ViewFilters from './ViewFilters';

vi.mock('../serverApi', () => ({
  serverApi: {
    viewFilters: vi.fn(),
    filterValues: vi.fn(),
  },
}));

const viewFiltersMock = vi.mocked(serverApi.viewFilters);
const filterValuesMock = vi.mocked(serverApi.filterValues);

describe('ViewFilters', () => {
  beforeEach(() => {
    viewFiltersMock.mockReset();
    filterValuesMock.mockReset();
  });

  it('loads fields and lazily loads values as strings', async () => {
    viewFiltersMock.mockResolvedValue([
      { field: 'Region', kind: 'categorical' },
    ]);
    filterValuesMock.mockResolvedValue({
      field: 'Region',
      values: ['East', 2],
      truncated: true,
    });

    render(
      <ViewFilters
        workbookId={7}
        view="Sales"
        value={[
          { field: 'Region', values: ['East'], exclude: false },
        ]}
        onChange={vi.fn()}
      />,
    );

    const section = await screen.findByTestId('view-filter-Region');
    expect(viewFiltersMock).toHaveBeenCalledWith(7, 'Sales');
    expect(filterValuesMock).not.toHaveBeenCalled();
    expect(within(section).queryByLabelText('East')).not.toBeInTheDocument();

    const toggle = within(section).getByRole('button', {
      name: 'Region',
    });
    fireEvent.click(toggle);

    const east = await within(section).findByLabelText('East');
    expect(east).toBeChecked();
    expect(within(section).getByLabelText('2')).not.toBeChecked();
    expect(within(section).getByLabelText('Exclude')).not.toBeChecked();
    expect(
      within(section).getByText('Showing the first 2 values'),
    ).toBeInTheDocument();
    expect(filterValuesMock).toHaveBeenCalledWith(7, 'Sales', 'Region');

    fireEvent.click(toggle);
    expect(within(section).queryByLabelText('East')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(within(section).getByLabelText('East')).toBeInTheDocument();
    expect(filterValuesMock).toHaveBeenCalledTimes(1);
  });

  it('toggles a value and emits the complete filter array', async () => {
    viewFiltersMock.mockResolvedValue([
      { field: 'Region', kind: 'categorical' },
    ]);
    filterValuesMock.mockResolvedValue({
      field: 'Region',
      values: ['East', 'West'],
      truncated: false,
    });

    const categoryFilter: ViewFilterValue = {
      field: 'Category',
      values: ['A'],
      exclude: false,
    };
    const onChange = vi.fn();

    render(
      <ViewFilters
        workbookId={7}
        view="Sales"
        value={[categoryFilter]}
        onChange={onChange}
      />,
    );

    const section = await screen.findByTestId('view-filter-Region');
    fireEvent.click(
      within(section).getByRole('button', { name: 'Region' }),
    );

    const east = await within(section).findByLabelText('East');
    expect(east).toBeChecked();
    expect(within(section).getByLabelText('West')).toBeChecked();

    fireEvent.click(east);

    expect(onChange).toHaveBeenCalledWith([
      categoryFilter,
      { field: 'Region', values: ['West'], exclude: false },
    ]);
  });

  it('drops the entry when selecting every value', async () => {
    viewFiltersMock.mockResolvedValue([
      { field: 'Region', kind: 'categorical' },
    ]);
    filterValuesMock.mockResolvedValue({
      field: 'Region',
      values: ['East', 'West'],
      truncated: false,
    });

    const onChange = vi.fn();
    render(
      <ViewFilters
        workbookId={7}
        view="Sales"
        value={[
          { field: 'Region', values: ['East'], exclude: false },
        ]}
        onChange={onChange}
      />,
    );

    const section = await screen.findByTestId('view-filter-Region');
    fireEvent.click(
      within(section).getByRole('button', { name: 'Region' }),
    );
    await within(section).findByLabelText('West');

    fireEvent.click(
      within(section).getByRole('button', { name: 'Select all' }),
    );

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('updates exclude mode without changing the selected values', async () => {
    viewFiltersMock.mockResolvedValue([
      { field: 'Region', kind: 'categorical' },
    ]);
    filterValuesMock.mockResolvedValue({
      field: 'Region',
      values: ['East', 'West'],
      truncated: false,
    });

    const onChange = vi.fn();
    render(
      <ViewFilters
        workbookId={7}
        view="Sales"
        value={[
          { field: 'Region', values: ['East'], exclude: false },
        ]}
        onChange={onChange}
      />,
    );

    const section = await screen.findByTestId('view-filter-Region');
    fireEvent.click(
      within(section).getByRole('button', { name: 'Region' }),
    );
    await within(section).findByLabelText('East');

    fireEvent.click(within(section).getByLabelText('Exclude'));

    expect(onChange).toHaveBeenCalledWith([
      { field: 'Region', values: ['East'], exclude: true },
    ]);
  });

  it('clears all filters without loading their values', async () => {
    viewFiltersMock.mockResolvedValue([
      { field: 'Region', kind: 'categorical' },
    ]);

    const onChange = vi.fn();
    render(
      <ViewFilters
        workbookId={7}
        view="Sales"
        value={[
          { field: 'Region', values: ['East'], exclude: false },
          { field: 'Category', values: ['A'], exclude: true },
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.click(await screen.findByTestId('view-filters-clear'));

    expect(onChange).toHaveBeenCalledWith([]);
    expect(filterValuesMock).not.toHaveBeenCalled();
  });

  it('shows a muted message when the view has no filters', async () => {
    viewFiltersMock.mockResolvedValue([]);

    render(
      <ViewFilters
        workbookId={7}
        view="Dashboard"
        value={[]}
        onChange={vi.fn()}
      />,
    );

    expect(
      await screen.findByText('This view has no filters'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('view-filters-clear'),
    ).not.toBeInTheDocument();
  });
});
