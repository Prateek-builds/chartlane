// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ModelPreview from './ModelPreview';

afterEach(() => cleanup());

const preview = {
  columns: [
    { name: 'region', type: 'string' },
    { name: 'q1', type: 'bigint' },
    { name: 'q2', type: 'bigint' },
  ],
  rows: [['E', 1, 2]],
  truncated: false,
};

function setup(pivots = [] as Array<{ id: string; columns: string[]; names?: string; values?: string }>, data = preview) {
  const pivot = { pivots, onPivot: vi.fn(), onRename: vi.fn(), onRemove: vi.fn() };
  render(<ModelPreview preview={data} loading={false} pivot={pivot} />);
  return pivot;
}

const header = (name: string) => screen.getByTestId(`dg-header-${name}`);

describe('ModelPreview pivot', () => {
  it('Ctrl-click selects several columns and Pivot turns them into a pivot', () => {
    const pivot = setup();
    fireEvent.click(header('q1'));
    fireEvent.click(header('q2'), { ctrlKey: true });
    expect(header('q1')).toHaveAttribute('data-selected', 'true');
    expect(header('q2')).toHaveAttribute('data-selected', 'true');
    fireEvent.contextMenu(header('q2'));
    fireEvent.click(screen.getByTestId('model-pivot-action'));
    expect(pivot.onPivot).toHaveBeenCalledWith(['q1', 'q2']);
  });

  it('Pivot is disabled until two or more columns are selected', () => {
    const pivot = setup();
    fireEvent.contextMenu(header('q1'));
    expect(screen.getByTestId('model-pivot-action')).toBeDisabled();
    fireEvent.click(screen.getByTestId('model-pivot-action'));
    expect(pivot.onPivot).not.toHaveBeenCalled();
  });

  it('offers Rename and Remove Pivot on the pivot fields', () => {
    const data = { columns: [{ name: 'region', type: 'string' }, { name: 'Pivot Field Names', type: 'string' }, { name: 'Pivot Field Values', type: 'bigint' }], rows: [['E', 'q1', 1]], truncated: false };
    const pivot = setup([{ id: 'p1', columns: ['q1', 'q2'] }], data);
    fireEvent.contextMenu(header('Pivot Field Names'));
    expect(screen.queryByTestId('model-pivot-action')).toBeNull();
    fireEvent.click(screen.getByTestId('model-pivot-rename'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Quarter' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(pivot.onRename).toHaveBeenCalledWith('p1', 'names', 'Quarter');
    fireEvent.contextMenu(header('Pivot Field Values'));
    fireEvent.click(screen.getByTestId('model-pivot-remove'));
    expect(pivot.onRemove).toHaveBeenCalledWith('p1');
  });

  it('renamed pivot fields keep their menu', () => {
    const data = { columns: [{ name: 'Quarter', type: 'string' }, { name: 'Amount', type: 'bigint' }], rows: [['q1', 1]], truncated: false };
    setup([{ id: 'p1', columns: ['q1', 'q2'], names: 'Quarter', values: 'Amount' }], data);
    fireEvent.contextMenu(header('Amount'));
    expect(screen.getByTestId('model-pivot-remove')).toBeInTheDocument();
  });
});
