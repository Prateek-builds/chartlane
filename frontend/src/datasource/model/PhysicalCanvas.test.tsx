// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TABLE_DRAG_TYPE } from '../TableList';
import PhysicalCanvas from './PhysicalCanvas';
import type { Model } from './types';

vi.mock('./JoinDialog', () => {
  interface MockJoinDialogProps {
    join: import('./types').Join;
    leftName: string;
    rightName: string;
    onSave(join: import('./types').Join): void;
    onDelete(): void;
    onClose(): void;
  }

  function MockJoinDialog(props: MockJoinDialogProps) {
    return (
      <div role="dialog" aria-label="Join dialog" data-testid="mock-join-dialog">
        <span>
          {props.leftName} / {props.rightName}
        </span>
        <button
          type="button"
          onClick={() => props.onSave({ ...props.join, type: 'left' })}
        >
          Save join
        </button>
        <button type="button" onClick={props.onDelete}>
          Delete join
        </button>
        <button type="button" onClick={props.onClose}>
          Close join
        </button>
      </div>
    );
  }

  return { JoinDialog: MockJoinDialog, default: MockJoinDialog };
});

vi.mock('./UnionDialog', () => {
  interface MockUnionDialogProps {
    union: import('./types').Union;
    candidates: Array<{ id: string; name: string }>;
    onSave(union: import('./types').Union): void;
    onDelete(): void;
    onClose(): void;
  }

  function MockUnionDialog(props: MockUnionDialogProps) {
    return (
      <div
        role="dialog"
        aria-label="Union dialog"
        data-testid="mock-union-dialog"
      >
        <span>Union {props.union.id}</span>
        <span>{props.candidates.map((candidate) => candidate.name).join(', ')}</span>
        <button
          type="button"
          onClick={() =>
            props.onSave({ ...props.union, addSourceColumn: true })
          }
        >
          Save union
        </button>
        <button
          type="button"
          onClick={() =>
            props.onSave({ id: props.union.id, wildcard: { pattern: 'arch*' }, addSourceColumn: false })
          }
        >
          Save wildcard
        </button>
        <button type="button" onClick={props.onDelete}>
          Delete union
        </button>
        <button type="button" onClick={props.onClose}>
          Close union
        </button>
      </div>
    );
  }

  return { UnionDialog: MockUnionDialog, default: MockUnionDialog };
});

const FIELDS: Record<string, string[]> = {
  t1: ['id', 'customer_id', 'total'],
  t2: ['id', 'name'],
  t3: ['id', 'total'],
  t4: ['customer_id', 'amount'],
};

function makeModel(): Model {
  return {
    tables: [
      { id: 't1', name: 'Orders', table: 'public.orders' },
      { id: 't2', name: 'Customers', table: 'public.customers' },
      { id: 't3', name: 'Archive', table: 'public.archive' },
    ],
    logical: [
      {
        id: 'l1',
        name: 'Orders and customers',
        physical: {
          root: 't1',
          joins: [
            {
              left: 't1',
              right: 't2',
              type: 'inner',
              on: [{ left: 'customer_id', op: '=', right: 'id' }],
            },
          ],
          unions: [
            { id: 'u1', tables: ['t3'], addSourceColumn: false },
          ],
        },
      },
    ],
    relationships: [],
  };
}

function renderCanvas() {
  const model = makeModel();
  const onBack = vi.fn();
  const onChange = vi.fn();
  const fieldsOf = vi.fn((tableId: string): string[] => FIELDS[tableId] ?? []);

  render(
    <PhysicalCanvas
      model={model}
      logicalId="l1"
      fieldsOf={fieldsOf}
      onBack={onBack}
      onChange={onChange}
    />,
  );

  return { model, onBack, onChange, fieldsOf };
}

function tableTransfer(payload: unknown): DataTransfer {
  const serialized = JSON.stringify(payload) ?? '';
  return {
    types: [TABLE_DRAG_TYPE],
    getData: (type: string) =>
      type === TABLE_DRAG_TYPE ? serialized : '',
    setData: () => undefined,
    dropEffect: 'copy',
    effectAllowed: 'copy',
  } as unknown as DataTransfer;
}

afterEach(() => {
  cleanup();
});

describe('PhysicalCanvas', () => {
  it('renders the breadcrumb, join flow and union members', () => {
    const { onBack } = renderCanvas();

    expect(screen.getByTestId('physical-table-t1')).toHaveTextContent('Orders');
    expect(screen.getByTestId('physical-table-t1')).toHaveTextContent('Root');
    expect(screen.getByTestId('physical-table-t2')).toHaveTextContent(
      'Customers',
    );
    expect(
      screen.getByRole('button', { name: 'Inner join' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('physical-union-u1')).toHaveTextContent('Union');
    expect(screen.getByTestId('physical-union-u1')).toHaveTextContent(
      'Archive',
    );
    expect(screen.getByText('Orders and customers')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: '< Relationships' }),
    );
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('saves an edited join through the reducer action callback', () => {
    const { onChange } = renderCanvas();

    fireEvent.click(screen.getByRole('button', { name: 'Inner join' }));
    expect(screen.getByTestId('mock-join-dialog')).toHaveTextContent(
      'Orders / Customers',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save join' }));

    expect(onChange).toHaveBeenCalledWith({
      type: 'updateJoin',
      logicalId: 'l1',
      index: 0,
      patch: {
        left: 't1',
        right: 't2',
        type: 'left',
        on: [{ left: 'customer_id', op: '=', right: 'id' }],
      },
    });
    expect(screen.queryByTestId('mock-join-dialog')).not.toBeInTheDocument();
  });

  it('deletes the current join from its dialog', () => {
    const { onChange } = renderCanvas();

    fireEvent.click(screen.getByRole('button', { name: 'Inner join' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete join' }));

    expect(onChange).toHaveBeenCalledWith({
      type: 'removeJoin',
      logicalId: 'l1',
      index: 0,
    });
  });

  it('opens an existing union and saves its changes', () => {
    const { onChange } = renderCanvas();

    fireEvent.click(screen.getByTestId('physical-union-u1'));
    expect(screen.getByTestId('mock-union-dialog')).toHaveTextContent('Union u1');
    fireEvent.click(screen.getByRole('button', { name: 'Save union' }));

    expect(onChange).toHaveBeenCalledWith({
      type: 'updateUnion',
      logicalId: 'l1',
      unionId: 'u1',
      patch: { id: 'u1', tables: ['t3'], addSourceColumn: true },
    });
  });

  it('creates a new union listing every table once, the root as its first member', () => {
    const { onChange } = renderCanvas();

    fireEvent.click(screen.getByRole('button', { name: 'New Union' }));
    const dialog = screen.getByTestId('mock-union-dialog');
    expect(dialog).toHaveTextContent('Union u2');
    expect(dialog).toHaveTextContent('Customers');
    expect(dialog).toHaveTextContent('Archive');
    expect(dialog.textContent!.indexOf('Orders')).toBeLessThan(dialog.textContent!.indexOf('Customers'));

    fireEvent.click(screen.getByRole('button', { name: 'Save union' }));
    expect(onChange).toHaveBeenCalledWith({
      type: 'addUnion',
      logicalId: 'l1',
      union: { id: 'u2', tables: [], addSourceColumn: true },
    });
  });

  it('adds a physical table and an inner join when a table is dropped', () => {
    const { onChange, fieldsOf } = renderCanvas();
    const transfer = tableTransfer({
      schema: 'public',
      name: 'Payments',
      connection: 'c2',
    });

    fireEvent.drop(screen.getByTestId('physical-table-t1'), {
      dataTransfer: transfer,
    });

    expect(fieldsOf).toHaveBeenCalledWith('t4');
    expect(onChange).toHaveBeenNthCalledWith(1, {
      type: 'addTable',
      table: {
        name: 'Payments',
        table: 'public.Payments',
        connection: 'c2',
      },
    });
    expect(onChange).toHaveBeenNthCalledWith(2, {
      type: 'addJoin',
      logicalId: 'l1',
      join: {
        left: 't1',
        right: 't4',
        type: 'inner',
        on: [{ left: 'customer_id', op: '=', right: 'customer_id' }],
      },
    });
    expect(onChange).toHaveBeenNthCalledWith(3, {
      type: 'removeLogical',
      id: 'l2',
    });
  });

  it('ignores malformed drag payloads and handles an unknown logical id', () => {
    const { onChange } = renderCanvas();
    const malformed = {
      getData: () => '{not-json',
      dropEffect: 'copy',
    } as unknown as DataTransfer;

    fireEvent.drop(screen.getByTestId('physical-table-t1'), {
      dataTransfer: malformed,
    });
    expect(onChange).not.toHaveBeenCalled();

    cleanup();
    render(
      <PhysicalCanvas
        model={makeModel()}
        logicalId="missing"
        fieldsOf={() => []}
        onBack={vi.fn()}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Logical table not found.',
    );
  });

  it('union candidates include connection tables that are not on the canvas yet', () => {
    const model = makeModel();
    render(
      <PhysicalCanvas
        model={model}
        logicalId="l1"
        fieldsOf={() => []}
        available={[{ name: 'orders_2023' }, { name: 'orders', schema: 'public' }]}
        onBack={() => undefined}
        onChange={() => undefined}
      />,
    );
    fireEvent.click(screen.getByTestId('physical-union-u1'));
    const text = screen.getByTestId('mock-union-dialog').textContent ?? '';
    expect(text).toContain('orders_2023');
    expect(text).not.toContain('public.orders');
  });

  it('a table dropped on the canvas gets matching join clauses even though it has no id yet', () => {
    const model = makeModel();
    const onChange = vi.fn();
    const fieldsOf = (id: string): string[] => ({ t1: ['id', 'customer_id'], 'public.people': ['customer_id', 'manager'] } as Record<string, string[]>)[id] ?? [];
    render(<PhysicalCanvas model={model} logicalId="l1" fieldsOf={fieldsOf} onBack={() => undefined} onChange={onChange} />);
    fireEvent.drop(screen.getByTestId('physical-table-t1'), { dataTransfer: tableTransfer({ name: 'people', schema: 'public' }) });
    const join = onChange.mock.calls.map((c) => c[0]).find((a) => a.type === 'addJoin');
    expect(join.join.on).toEqual([{ left: 'customer_id', op: '=', right: 'customer_id' }]);
  });

  it('a wildcard union over the connection matches table names by pattern and unions every match', () => {
    const model = makeModel();
    const onChange = vi.fn();
    render(
      <PhysicalCanvas
        model={model}
        logicalId="l1"
        fieldsOf={() => []}
        available={[{ name: 'archive_2023' }, { name: 'archive_2024' }, { name: 'other' }]}
        onBack={() => undefined}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New Union' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save wildcard' }));
    const union = onChange.mock.calls.map((c) => c[0]).find((a) => a.type === 'addUnion').union;
    // Archive (already in the model) plus the two matching connection tables; "other" is not matched
    expect(union.tables).toHaveLength(3);
    expect(union.tables).toContain('t3');
    expect(onChange.mock.calls.filter((c) => c[0].type === 'addTable')).toHaveLength(2);
  });
});
