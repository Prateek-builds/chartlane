// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TABLE_DRAG_TYPE } from './LogicalCanvas';
import ModelEditor from './ModelEditor';
import type { ModelEditorProps, PreviewResult } from './ModelEditor';
import { emptyModel } from './types';
import type { Model } from './types';

const previewResult: PreviewResult = {
  columns: [{ name: 'id', type: 'INTEGER' }],
  rows: [[1]],
  truncated: false,
};

function singleModel(): Model {
  return {
    tables: [{ id: 't1', name: 'orders', table: 'public.orders' }],
    logical: [
      {
        id: 'l1',
        name: 'Orders',
        physical: { root: 't1', joins: [], unions: [] },
      },
    ],
    relationships: [],
  };
}

function relatedModel(): Model {
  return {
    tables: [
      { id: 't1', name: 'orders', table: 'public.orders' },
      { id: 't2', name: 'customers', table: 'public.customers' },
    ],
    logical: [
      {
        id: 'l1',
        name: 'Orders',
        physical: { root: 't1', joins: [], unions: [] },
      },
      {
        id: 'l2',
        name: 'Customers',
        physical: { root: 't2', joins: [], unions: [] },
      },
    ],
    relationships: [
      {
        from: 'l1',
        to: 'l2',
        on: [{ left: 'id', op: '=', right: 'id' }],
      },
    ],
  };
}

function setup(model: Model, tables: ModelEditorProps['tables'] = []) {
  const onChange = vi.fn((nextModel: Model): void => {
    void nextModel;
  });
  const fieldsOf = vi.fn((_tableId: string): string[] => ['id']);
  const previewModel = vi.fn(
    async (
      _model: Model,
      _logicalId?: string,
    ): Promise<PreviewResult> => previewResult,
  );

  render(
    <ModelEditor
      model={model}
      onChange={onChange}
      tables={tables}
      fieldsOf={fieldsOf}
      previewModel={previewModel}
    />,
  );
  return { onChange, fieldsOf, previewModel };
}

function tableTransfer(payload: object): DataTransfer {
  const data = new Map<string, string>();
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) throw new Error('Invalid drag payload');
  data.set(TABLE_DRAG_TYPE, serialized);

  return {
    types: [TABLE_DRAG_TYPE],
    effectAllowed: 'all',
    dropEffect: 'copy',
    getData(type: string): string {
      return data.get(type) ?? '';
    },
    setData(type: string, value: string): void {
      data.set(type, value);
    },
  } as unknown as DataTransfer;
}

describe('ModelEditor', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the empty canvas without requesting a preview', () => {
    const { previewModel } = setup(emptyModel());

    expect(screen.getByTestId('logical-canvas')).toHaveTextContent(
      'Drag tables here to start. Add more tables to relate them.',
    );
    expect(screen.getByTestId('model-preview-empty')).toBeInTheDocument();
    expect(previewModel).not.toHaveBeenCalled();
  });

  it('adds a dropped table and resolves its schema and connection', () => {
    const { onChange } = setup(emptyModel(), [
      { name: 'orders', schema: 'public', connection: 'c2' },
    ]);

    fireEvent.drop(screen.getByTestId('logical-canvas'), {
      dataTransfer: tableTransfer({ name: 'orders' }),
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.tables).toEqual([
      {
        id: 't1',
        name: 'orders',
        table: 'public.orders',
        connection: 'c2',
      },
    ]);
    expect(next.logical).toEqual([
      {
        id: 'l1',
        name: 'orders',
        physical: { root: 't1', joins: [], unions: [] },
      },
    ]);
  });

  it('previews the first related pair and wires relationship save/delete', async () => {
    const model = relatedModel();
    const { onChange, previewModel } = setup(model);

    await waitFor(() =>
      expect(previewModel).toHaveBeenCalledWith(model, undefined),
    );
    fireEvent.click(screen.getByTestId('relationship-0'));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Orders -> Customers');
    fireEvent.change(screen.getByTestId('relationship-cardinality-to'), {
      target: { value: 'one' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    const updated = onChange.mock.calls[0][0];
    expect(updated.relationships[0]?.cardinality).toEqual({
      from: 'many',
      to: 'one',
    });
    expect(updated.relationships[0]?.integrity).toEqual({
      from: 'some',
      to: 'some',
    });
    expect(model.relationships[0]?.cardinality).toBeUndefined();

    fireEvent.click(screen.getByTestId('relationship-0'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const deleted = onChange.mock.calls[1][0];
    expect(deleted.relationships).toEqual([]);
  });

  it('composes physical joins and unions without losing queued actions', async () => {
    const model = singleModel();
    const { onChange, previewModel } = setup(model);

    await waitFor(() =>
      expect(previewModel).toHaveBeenCalledWith(model, 'l1'),
    );
    fireEvent.doubleClick(screen.getByTestId('logical-table-l1'));
    expect(screen.getByTestId('physical-canvas')).toBeInTheDocument();

    fireEvent.drop(screen.getByTestId('physical-table-t1'), {
      dataTransfer: tableTransfer({
        schema: 'public',
        name: 'customers',
        connection: 'c1',
      }),
    });

    expect(onChange).toHaveBeenCalledTimes(3);
    const joined = onChange.mock.calls[2][0];
    expect(joined.tables).toHaveLength(2);
    expect(joined.logical).toHaveLength(1);
    expect(joined.logical[0]?.physical.joins).toEqual([
      {
        left: 't1',
        right: 't2',
        type: 'inner',
        on: [{ left: 'id', op: '=', right: 'id' }],
      },
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'New Union' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Wildcard (automatic)' }));
    fireEvent.change(screen.getByLabelText('Pattern'), {
      target: { value: 'sales_*' },
    });
    fireEvent.click(
      screen.getByLabelText('Add source column (Table Name)'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    const withUnion = onChange.mock.calls[3][0];
    expect(withUnion.logical[0]?.physical.joins).toHaveLength(1);
    expect(withUnion.logical[0]?.physical.unions).toEqual([
      {
        id: 'u1',
        wildcard: { pattern: 'sales_*' },
        addSourceColumn: true,
      },
    ]);

    fireEvent.click(screen.getByRole('button', { name: '< Relationships' }));
    expect(screen.getByTestId('logical-canvas')).toBeInTheDocument();
  });

  it('surfaces preview failures in the grid', async () => {
    const model = singleModel();
    const onChange = vi.fn((nextModel: Model): void => {
      void nextModel;
    });
    const previewModel = vi.fn(
      async (
        _model: Model,
        _logicalId?: string,
      ): Promise<PreviewResult> => {
        throw new Error('Preview is temporarily unavailable');
      },
    );

    render(
      <ModelEditor
        model={model}
        onChange={onChange}
        tables={[]}
        fieldsOf={() => ['id']}
        previewModel={previewModel}
      />,
    );

    expect(await screen.findByTestId('data-grid-error')).toHaveTextContent(
      'Preview is temporarily unavailable',
    );
  });

  it('says what is missing for a join without clauses instead of sending it to the database', async () => {
    const model = singleModel();
    model.tables.push({ id: 't2', name: 'customers', table: 'public.customers' });
    model.logical[0].physical.joins = [{ left: 't1', right: 't2', type: 'inner', on: [] }];
    const previewModel = vi.fn(async (): Promise<PreviewResult> => previewResult);
    render(<ModelEditor model={model} onChange={() => undefined} tables={[]} fieldsOf={() => ['id']} previewModel={previewModel} />);
    expect(await screen.findByTestId('data-grid-error')).toHaveTextContent('has no join clause');
    expect(previewModel).not.toHaveBeenCalled();
  });
});
