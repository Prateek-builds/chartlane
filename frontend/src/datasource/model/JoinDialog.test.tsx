// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JoinDialog } from './JoinDialog';
import type { Join } from './types';

function makeJoin(): Join {
  return {
    left: 't1',
    right: 't2',
    type: 'inner',
    on: [{ left: 'order_id', op: '=', right: 'id' }],
  };
}

function renderDialog(join: Join = makeJoin()) {
  const onSave = vi.fn();
  const onDelete = vi.fn();
  const onClose = vi.fn();

  render(
    <JoinDialog
      join={join}
      leftName="Orders"
      rightName="Customers"
      leftFields={['order_id', 'customer_id']}
      rightFields={['id', 'customer_id']}
      onSave={onSave}
      onDelete={onDelete}
      onClose={onClose}
    />,
  );

  return { onSave, onDelete, onClose };
}

describe('JoinDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('saves the selected Venn type and edited clause without mutating the input', () => {
    const join = makeJoin();
    const { onSave } = renderDialog(join);

    const leftJoin = screen.getByRole('radio', { name: 'Left join' });
    fireEvent.click(leftJoin);
    expect(leftJoin).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Inner join' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    fireEvent.change(screen.getByLabelText('Clause 1 left field'), {
      target: { value: 'customer_id' },
    });
    fireEvent.change(screen.getByLabelText('Clause 1 operator'), {
      target: { value: '>=' },
    });
    fireEvent.change(screen.getByLabelText('Clause 1 right field'), {
      target: { value: 'customer_id' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      left: 't1',
      right: 't2',
      type: 'left',
      on: [{ left: 'customer_id', op: '>=', right: 'customer_id' }],
    });
    expect(join).toEqual(makeJoin());
  });

  it('disables OK for incomplete clauses and supports adding and removing rows', () => {
    const join: Join = {
      left: 't1',
      right: 't2',
      type: 'inner',
      on: [{ left: '', op: '=', right: '' }],
    };
    const { onSave } = renderDialog(join);
    const ok = screen.getByRole('button', { name: 'OK' });

    expect(ok).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Clause 1 left field'), {
      target: { value: 'order_id' },
    });
    expect(ok).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Clause 1 right field'), {
      target: { value: 'id' },
    });
    expect(ok).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Add clause' }));
    expect(screen.getAllByTestId('join-clause')).toHaveLength(2);
    expect(ok).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove clause 2' }));
    expect(screen.getAllByTestId('join-clause')).toHaveLength(1);
    expect(ok).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove clause 1' }));
    expect(screen.getByText(/No join clauses/)).toBeInTheDocument();
    expect(ok).toBeEnabled();

    fireEvent.click(ok);
    expect(onSave).toHaveBeenCalledWith({
      left: 't1',
      right: 't2',
      type: 'inner',
      on: [],
    });
  });

  it('offers all four join types and all supported operators', () => {
    renderDialog();

    for (const label of ['Inner join', 'Left join', 'Right join', 'Full join']) {
      expect(screen.getByRole('radio', { name: label })).toBeInTheDocument();
    }

    const operator = screen.getByLabelText('Clause 1 operator');
    const values = Array.from(operator.querySelectorAll('option')).map(
      (option) => option.value,
    );
    expect(values).toEqual(['=', '<', '>', '<=', '>=', '!=']);
  });

  it('wires Cancel and Delete join to their respective callbacks', () => {
    const { onSave, onDelete, onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete join' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Create Join Calculation… turns a clause side into a formula that is saved as {formula}', () => {
    const { onSave } = renderDialog();
    fireEvent.change(screen.getByLabelText('Clause 1 left field'), { target: { value: '__join_calculation__' } });
    const calc = screen.getByLabelText('Clause 1 left field calculation');
    fireEvent.change(calc, { target: { value: 'UPPER([order_id])' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith({
      left: 't1',
      right: 't2',
      type: 'inner',
      on: [{ left: { formula: 'UPPER([order_id])' }, op: '=', right: 'id' }],
    });
  });

  it('an empty join calculation keeps OK disabled', () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('Clause 1 right field'), { target: { value: '__join_calculation__' } });
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
  });

  it('uses the fixed full-screen backdrop, so it is never clipped behind the page', () => {
    renderDialog();
    const backdrop = screen.getByRole('dialog').parentElement!;
    expect(backdrop.className).toBe('ds-m-dialog-backdrop');
  });
});
