// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ExtractOptionsPanel, {
  type ExtractOptionsProps,
} from './ExtractOptions';
import type { ExtractOptions as ExtractOptionsData } from './types2';

const columns = [
  { name: 'Region', type: 'TEXT' },
  { name: 'Sales', type: 'DOUBLE' },
  { name: 'Profit', type: 'DOUBLE' },
];

function createProps(
  overrides: Partial<ExtractOptionsProps> = {},
): ExtractOptionsProps {
  return {
    options: {},
    onChange: vi.fn((_options: ExtractOptionsData): void => {}),
    columns,
    ...overrides,
  };
}

describe('ExtractOptions', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the filter count and saves filters through FiltersDialog', () => {
    const props = createProps({
      options: {
        filters: [{ field: 'Region', op: 'in', values: ['West'] }],
      },
    });
    render(<ExtractOptionsPanel {...props} />);

    expect(
      screen.getByTestId('extract-options-filter-count'),
    ).toHaveTextContent('1');
    expect(screen.getByTestId('extract-options-filters')).toHaveTextContent(
      'Filters (1)',
    );

    fireEvent.click(screen.getByTestId('extract-options-filters'));
    expect(
      screen.getByRole('heading', { name: 'Data source filters' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('ds-filter-values'), {
      target: { value: 'East, West' },
    });
    fireEvent.click(screen.getByTestId('ds-filters-ok'));

    expect(props.onChange).toHaveBeenCalledWith({
      filters: [{ field: 'Region', op: 'in', values: ['East', 'West'] }],
    });
    expect(
      screen.queryByRole('heading', { name: 'Data source filters' }),
    ).not.toBeInTheDocument();
  });

  it('builds aggregation settings from visible dimensions and measures', () => {
    const props = createProps({
      visibleDimensions: ['Region'],
      visibleMeasures: ['Sales', 'Profit'],
    });
    const { rerender } = render(<ExtractOptionsPanel {...props} />);

    fireEvent.click(screen.getByTestId('extract-options-aggregate'));
    expect(props.onChange).toHaveBeenCalledWith({
      aggregate: {
        enabled: true,
        dimensions: ['Region'],
        measures: { Sales: 'SUM', Profit: 'SUM' },
      },
    });

    const enabledOptions: ExtractOptionsData = {
      aggregate: {
        enabled: true,
        dimensions: ['Region'],
        measures: { Sales: 'SUM', Profit: 'SUM' },
      },
    };
    rerender(<ExtractOptionsPanel {...props} options={enabledOptions} />);
    fireEvent.click(screen.getByTestId('extract-options-aggregate'));

    expect(props.onChange).toHaveBeenLastCalledWith({
      aggregate: {
        enabled: false,
        dimensions: ['Region'],
        measures: { Sales: 'SUM', Profit: 'SUM' },
      },
    });
  });

  it('supports all rows and a validated Top N row limit', () => {
    const props = createProps();
    const { rerender } = render(<ExtractOptionsPanel {...props} />);

    expect(screen.getByRole('radio', { name: 'All rows' })).toBeChecked();
    expect(
      screen.getByRole('spinbutton', { name: 'Top N rows' }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: 'Top N' }));
    expect(props.onChange).toHaveBeenCalledWith({ rowLimit: 1000 });

    rerender(<ExtractOptionsPanel {...props} options={{ rowLimit: 1000 }} />);
    const input = screen.getByRole('spinbutton', { name: 'Top N rows' });
    expect(input).toBeEnabled();
    expect(input).toHaveValue(1000);

    fireEvent.change(input, { target: { value: '250' } });
    expect(props.onChange).toHaveBeenLastCalledWith({ rowLimit: 250 });

    rerender(<ExtractOptionsPanel {...props} options={{ rowLimit: 250 }} />);
    fireEvent.click(screen.getByRole('radio', { name: 'All rows' }));
    expect(props.onChange).toHaveBeenLastCalledWith({ rowLimit: null });
  });

  it('emits the used fields when unused fields are hidden', () => {
    const props = createProps({
      options: { rowLimit: 50 },
      usedFields: ['Region', 'Sales'],
    });
    render(<ExtractOptionsPanel {...props} />);

    fireEvent.click(screen.getByTestId('extract-options-hide-unused'));

    expect(props.onChange).toHaveBeenCalledWith({
      rowLimit: 50,
      hideUnused: true,
      usedFields: ['Region', 'Sales'],
    });
  });
});
