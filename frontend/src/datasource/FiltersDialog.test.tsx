// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FiltersDialog from './FiltersDialog';
import type { DatasourceFilter } from './types';

const fields = [
  { name: 'region', type: 'string' },
  { name: 'amount', type: 'number' },
  { name: 'ordered_at', type: 'date' },
];

function renderDialog(filters: DatasourceFilter[] = []) {
  const onSave = vi.fn();
  const onClose = vi.fn();

  render(
    <FiltersDialog
      fields={fields}
      filters={filters}
      onSave={onSave}
      onClose={onClose}
    />,
  );

  return { onSave, onClose };
}

describe('FiltersDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('adds a row and saves trimmed comma-separated values', () => {
    const { onSave, onClose } = renderDialog();

    expect(screen.getByTestId('ds-filters-empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ds-filter-add'));

    const row = within(screen.getByTestId('ds-filter-row'));
    expect(row.getByTestId('ds-filter-field')).toHaveValue('region');
    expect(row.getByTestId('ds-filter-operator')).toHaveValue('in');

    fireEvent.change(row.getByTestId('ds-filter-operator'), {
      target: { value: 'not_in' },
    });
    fireEvent.change(row.getByTestId('ds-filter-values'), {
      target: { value: ' West, East, , North ' },
    });
    fireEvent.click(screen.getByTestId('ds-filters-ok'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith([
      {
        field: 'region',
        op: 'not_in',
        values: ['West', 'East', 'North'],
      },
    ]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('edits an existing field, operator and values', () => {
    const { onSave } = renderDialog([
      { field: 'region', op: 'contains', values: ['West'] },
    ]);

    const row = within(screen.getByTestId('ds-filter-row'));
    expect(row.getByTestId('ds-filter-values')).toHaveValue('West');

    fireEvent.change(row.getByTestId('ds-filter-field'), {
      target: { value: 'amount' },
    });
    fireEvent.change(row.getByTestId('ds-filter-operator'), {
      target: { value: 'in' },
    });
    fireEvent.change(row.getByTestId('ds-filter-values'), {
      target: { value: '100, 250' },
    });
    fireEvent.click(screen.getByTestId('ds-filters-ok'));

    expect(onSave).toHaveBeenCalledWith([
      { field: 'amount', op: 'in', values: ['100', '250'] },
    ]);
  });

  it('uses separate minimum and maximum inputs for a range', () => {
    const { onSave } = renderDialog([
      { field: 'amount', op: 'in', values: [1, 10] },
    ]);

    const row = within(screen.getByTestId('ds-filter-row'));
    expect(row.queryByTestId('ds-filter-min')).not.toBeInTheDocument();

    fireEvent.change(row.getByTestId('ds-filter-operator'), {
      target: { value: 'range' },
    });

    expect(row.getByTestId('ds-filter-min')).toHaveValue('1');
    expect(row.getByTestId('ds-filter-max')).toHaveValue('10');
    expect(row.queryByTestId('ds-filter-values')).not.toBeInTheDocument();

    fireEvent.change(row.getByTestId('ds-filter-min'), {
      target: { value: ' 5.5 ' },
    });
    fireEvent.change(row.getByTestId('ds-filter-max'), {
      target: { value: ' 20 ' },
    });
    fireEvent.click(screen.getByTestId('ds-filters-ok'));

    expect(onSave).toHaveBeenCalledWith([
      { field: 'amount', op: 'range', values: ['5.5', '20'] },
    ]);
  });

  it('removes a row without changing the remaining filters', () => {
    const { onSave } = renderDialog([
      { field: 'region', op: 'in', values: ['West'] },
      { field: 'amount', op: 'contains', values: ['100'] },
    ]);

    const rows = screen.getAllByTestId('ds-filter-row');
    fireEvent.click(within(rows[0]).getByTestId('ds-filter-remove'));

    expect(screen.getAllByTestId('ds-filter-row')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('ds-filters-ok'));

    expect(onSave).toHaveBeenCalledWith([
      { field: 'amount', op: 'contains', values: ['100'] },
    ]);
  });

  it('discards local edits when Cancel is selected', () => {
    const { onSave, onClose } = renderDialog([
      { field: 'region', op: 'in', values: ['West'] },
    ]);

    const row = within(screen.getByTestId('ds-filter-row'));
    fireEvent.change(row.getByTestId('ds-filter-values'), {
      target: { value: 'East' },
    });
    fireEvent.click(screen.getByTestId('ds-filter-add'));
    fireEvent.click(screen.getByTestId('ds-filters-cancel'));

    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
