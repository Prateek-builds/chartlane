// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataSourceFilterDialog } from './DataSourceFilterDialog';

const fields = [
  { name: 'Region', type: 'string' },
  { name: 'Sales', type: 'real' },
];
const rows = [
  ['East', 10],
  ['West', 20],
  ['East', 30],
];

function open(onSave = vi.fn(), filters = []) {
  render(<DataSourceFilterDialog fields={fields} rows={rows} filters={filters} onSave={onSave} onClose={() => undefined} />);
  return onSave;
}

describe('DataSourceFilterDialog', () => {
  it('Add… picks a field and then categorical members from the data', () => {
    const onSave = open();
    expect(screen.getByText('No data source filters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add…' }));
    const members = screen.getByTestId('dsf-members');
    expect(members.textContent).toContain('East');
    expect(members.textContent).toContain('West');
    fireEvent.click(screen.getByLabelText('West'));
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    expect(screen.getByTestId('dsf-row')).toHaveTextContent('Region: West');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith([
      { field: { field: 'Region', agg: 'NONE', discrete: true }, kind: 'categorical', context: true, show: false, values: ['West'], exclude: false },
    ]);
  });

  it('a numeric field defaults to a range with min and max', () => {
    const onSave = open();
    fireEvent.click(screen.getByRole('button', { name: 'Add…' }));
    fireEvent.click(screen.getByTestId('dsf-field-Sales'));
    expect(screen.getByTestId('dsf-range')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Minimum'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Maximum'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ kind: 'range', min: 15, max: 40, context: true });
  });

  it('can exclude members and remove a saved filter', () => {
    const onSave = open(vi.fn(), [
      { field: { field: 'Region', agg: 'NONE', discrete: true }, kind: 'categorical', context: true, show: false, values: ['East'] },
    ] as never);
    expect(screen.getByTestId('dsf-row')).toHaveTextContent('Region: East');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add…' }));
    fireEvent.click(screen.getByLabelText('East'));
    fireEvent.click(screen.getByLabelText('Exclude selected values'));
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave.mock.calls[0][0]).toHaveLength(1);
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ values: ['East'], exclude: true });
  });

  it('Edit reopens a saved filter, and the member list is a scrolling box with All / None', () => {
    const onSave = open(vi.fn(), [
      { field: { field: 'Region', agg: 'NONE', discrete: true }, kind: 'categorical', context: true, show: false, values: ['East'] },
    ] as never);
    fireEvent.click(screen.getByTestId('dsf-edit'));
    expect(screen.getByTestId('dsf-members')).toHaveStyle({ overflowY: 'auto' });
    fireEvent.click(screen.getByTestId('dsf-all'));
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    expect(screen.getAllByTestId('dsf-row')).toHaveLength(1);
    expect(screen.getByTestId('dsf-row')).toHaveTextContent('East, West');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ values: ['East', 'West'] });
  });
});
