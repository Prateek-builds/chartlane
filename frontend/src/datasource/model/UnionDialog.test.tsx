// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnionDialog } from './UnionDialog';
import type { Union } from './types';

const candidates = [
  { id: 't2', name: 'Sales 2024' },
  { id: 't3', name: 'Sales 2025' },
];

function renderDialog(
  union: Union = { id: 'u1', tables: ['t2'], addSourceColumn: false },
) {
  const onSave = vi.fn();
  const onDelete = vi.fn();
  const onClose = vi.fn();

  render(
    <UnionDialog
      union={union}
      candidates={candidates}
      onSave={onSave}
      onDelete={onDelete}
      onClose={onClose}
    />,
  );

  return { onSave, onDelete, onClose };
}

describe('UnionDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('edits a manual union and adds the source column without mutating the input', () => {
    const union: Union = {
      id: 'u1',
      tables: ['t2'],
      addSourceColumn: false,
    };
    const { onSave } = renderDialog(union);

    expect(
      screen.getByRole('tab', { name: 'Specific (manual)' }),
    ).toHaveAttribute('aria-selected', 'true');

    const sales2024 = screen.getByRole('checkbox', { name: 'Sales 2024' });
    const sales2025 = screen.getByRole('checkbox', { name: 'Sales 2025' });
    expect(sales2024).toBeChecked();
    expect(sales2025).not.toBeChecked();

    fireEvent.click(sales2025);
    fireEvent.click(sales2024);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Add source column (Table Name)',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onSave).toHaveBeenCalledWith({
      id: 'u1',
      tables: ['t3'],
      addSourceColumn: true,
    });
    expect(union).toEqual({
      id: 'u1',
      tables: ['t2'],
      addSourceColumn: false,
    });
  });

  it('opens an existing wildcard union and saves its pattern and folder', () => {
    const { onSave } = renderDialog({
      id: 'u1',
      wildcard: { pattern: 'sales_*', folder: 'incoming' },
      addSourceColumn: false,
    });

    expect(
      screen.getByRole('tab', { name: 'Wildcard (automatic)' }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Pattern')).toHaveValue('sales_*');
    expect(screen.getByLabelText('Folder (optional)')).toHaveValue('incoming');

    fireEvent.change(screen.getByLabelText('Pattern'), {
      target: { value: '*.csv' },
    });
    fireEvent.change(screen.getByLabelText('Folder (optional)'), {
      target: { value: 'exports' },
    });
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Add source column (Table Name)',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onSave).toHaveBeenCalledWith({
      id: 'u1',
      wildcard: { pattern: '*.csv', folder: 'exports' },
      addSourceColumn: true,
    });
  });

  it('saves only wildcard settings after switching from manual mode', () => {
    const { onSave } = renderDialog();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Wildcard (automatic)' }),
    );
    fireEvent.change(screen.getByLabelText('Pattern'), {
      target: { value: 'sales_*' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onSave).toHaveBeenCalledWith({
      id: 'u1',
      wildcard: { pattern: 'sales_*' },
      addSourceColumn: false,
    });
    const saved = onSave.mock.calls[0][0] as Union;
    expect(saved).not.toHaveProperty('tables');
  });

  it('saves only selected tables after switching from wildcard mode', () => {
    const { onSave } = renderDialog({
      id: 'u1',
      wildcard: { pattern: 'sales_*', folder: 'incoming' },
      addSourceColumn: true,
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Specific (manual)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sales 2025' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onSave).toHaveBeenCalledWith({
      id: 'u1',
      tables: ['t3'],
      addSourceColumn: true,
    });
    const saved = onSave.mock.calls[0][0] as Union;
    expect(saved).not.toHaveProperty('wildcard');
  });

  it('shows an empty candidate message and wires Cancel and Delete', () => {
    const onSave = vi.fn();
    const onDelete = vi.fn();
    const onClose = vi.fn();
    render(
      <UnionDialog
        union={{ id: 'u1', tables: [], addSourceColumn: false }}
        candidates={[]}
        onSave={onSave}
        onDelete={onDelete}
        onClose={onClose}
      />,
    );

    expect(
      screen.getByText('No other physical tables are available.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the root table ticked and fixed as the first member, and never saves it as a chosen table', () => {
    const onSave = vi.fn();
    render(
      <UnionDialog
        union={{ id: 'u1', tables: [], addSourceColumn: false }}
        candidates={[{ id: 't1', name: 'orders', locked: true }, { id: 't2', name: 'orders_2023' }]}
        onSave={onSave}
        onDelete={() => undefined}
        onClose={() => undefined}
      />,
    );
    const root = screen.getByLabelText(/orders \(first member\)/) as HTMLInputElement;
    expect(root.checked).toBe(true);
    expect(root.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('orders_2023'));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith({ id: 'u1', tables: ['t2'], addSourceColumn: false });
  });
});
