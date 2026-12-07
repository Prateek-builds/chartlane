// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RelationshipDialog } from './RelationshipDialog';
import type { Relationship } from './RelationshipDialog';

const baseRelationship: Relationship = {
  from: 'l1',
  to: 'l2',
  on: [{ left: 'customer_id', op: '=', right: 'id' }],
};

function renderDialog(relationship: Relationship = baseRelationship) {
  const onSave = vi.fn();
  const onDelete = vi.fn();
  const onClose = vi.fn();

  render(
    <RelationshipDialog
      relationship={relationship}
      fromName="Orders"
      toName="Customers"
      fromFields={['order_id', 'customer_id', 'amount']}
      toFields={['id', 'customer_id', 'name']}
      onSave={onSave}
      onDelete={onDelete}
      onClose={onClose}
    />,
  );

  return { onSave, onDelete, onClose };
}

describe('RelationshipDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the relationship, clause, and default performance options', () => {
    renderDialog();

    expect(
      screen.getByRole('heading', { name: 'Orders -> Customers' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('relationship-left-field-0')).toHaveValue(
      'customer_id',
    );
    expect(screen.getByTestId('relationship-operator-0')).toHaveValue('=');
    expect(screen.getByTestId('relationship-right-field-0')).toHaveValue('id');
    expect(screen.getByTestId('relationship-cardinality-from')).toHaveValue(
      'many',
    );
    expect(screen.getByTestId('relationship-cardinality-to')).toHaveValue(
      'many',
    );
    expect(screen.getByTestId('relationship-integrity-from')).toHaveValue(
      'some',
    );
    expect(screen.getByTestId('relationship-integrity-to')).toHaveValue('some');
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
  });

  it('saves edited clauses, cardinality, and referential integrity', () => {
    const { onSave, onClose } = renderDialog();

    fireEvent.change(screen.getByTestId('relationship-left-field-0'), {
      target: { value: 'order_id' },
    });
    fireEvent.change(screen.getByTestId('relationship-operator-0'), {
      target: { value: '>=' },
    });
    fireEvent.change(screen.getByTestId('relationship-right-field-0'), {
      target: { value: 'customer_id' },
    });
    fireEvent.change(screen.getByTestId('relationship-cardinality-from'), {
      target: { value: 'one' },
    });
    fireEvent.change(screen.getByTestId('relationship-cardinality-to'), {
      target: { value: 'one' },
    });
    fireEvent.change(screen.getByTestId('relationship-integrity-from'), {
      target: { value: 'all' },
    });
    fireEvent.change(screen.getByTestId('relationship-integrity-to'), {
      target: { value: 'all' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      from: 'l1',
      to: 'l2',
      on: [{ left: 'order_id', op: '>=', right: 'customer_id' }],
      cardinality: { from: 'one', to: 'one' },
      integrity: { from: 'all', to: 'all' },
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('adds and removes clauses and disables OK for incomplete relationships', () => {
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Add clause' }));
    expect(screen.getByTestId('relationship-left-field-1')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();

    fireEvent.change(screen.getByTestId('relationship-left-field-1'), {
      target: { value: 'order_id' },
    });
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
    fireEvent.change(screen.getByTestId('relationship-right-field-1'), {
      target: { value: 'customer_id' },
    });
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove clause 2' }));
    expect(
      screen.queryByTestId('relationship-left-field-1'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove clause 1' }));
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
    expect(
      screen.getByText('No clauses. Add a clause to relate these tables.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add clause' }));
    expect(screen.getByTestId('relationship-left-field-0')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
  });

  it('supports cancel, delete, and Escape without saving', () => {
    const { onSave, onDelete, onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('preserves existing fields that are absent from the supplied lists', () => {
    renderDialog({
      ...baseRelationship,
      on: [{ left: 'legacy_order_id', op: '!=', right: 'legacy_id' }],
    });

    expect(screen.getByTestId('relationship-left-field-0')).toHaveValue(
      'legacy_order_id',
    );
    expect(screen.getByTestId('relationship-right-field-0')).toHaveValue(
      'legacy_id',
    );
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
  });
});
