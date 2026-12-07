// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOGICAL_DRAG_TYPE,
  LogicalCanvas,
  TABLE_DRAG_TYPE,
} from './LogicalCanvas';
import { emptyModel } from './types';
import type { Model } from './types';

function makeModel(count = 2): Model {
  const tables = Array.from({ length: count }, (_, index) => ({
    id: `t${index + 1}`,
    name:
      index === 0
        ? 'Orders'
        : index === 1
          ? 'Customers'
          : `Table ${index + 1}`,
    table: `table_${index + 1}`,
  }));
  return {
    tables,
    logical: tables.map((table, index) => ({
      id: `l${index + 1}`,
      name: table.name,
      physical: { root: table.id, joins: [], unions: [] },
    })),
    relationships: [],
  };
}

function makeDataTransfer(
  initial: Record<string, string> = {},
): DataTransfer {
  const values = new Map<string, string>(Object.entries(initial));
  const transfer = {
    get types(): string[] {
      return Array.from(values.keys());
    },
    getData(type: string): string {
      return values.get(type) ?? '';
    },
    setData(type: string, value: string): void {
      values.set(type, value);
    },
    effectAllowed: 'all',
    dropEffect: 'none',
  };
  return transfer as unknown as DataTransfer;
}

function renderCanvas(model: Model = makeModel()) {
  const callbacks = {
    onAddTable: vi.fn(),
    onAddRelationship: vi.fn(),
    onEditRelationship: vi.fn(),
    onOpenPhysical: vi.fn(),
    onRemove: vi.fn(),
  };
  render(<LogicalCanvas model={model} {...callbacks} />);
  return callbacks;
}

afterEach(() => {
  cleanup();
});

describe('LogicalCanvas', () => {
  it('shows the empty state and accepts a table dropped from TableList', () => {
    const { onAddTable } = renderCanvas(emptyModel());
    expect(
      screen.getByText(
        'Drag tables here to start. Add more tables to relate them.',
      ),
    ).toBeInTheDocument();

    const transfer = makeDataTransfer({
      [TABLE_DRAG_TYPE]: JSON.stringify({
        schema: 'sales',
        name: 'orders',
        connection: 'c2',
      }),
    });
    fireEvent.drop(screen.getByTestId('logical-canvas'), {
      dataTransfer: transfer,
    });

    expect(onAddTable).toHaveBeenCalledWith({
      schema: 'sales',
      name: 'orders',
      connection: 'c2',
    });
  });

  it('ignores malformed table drops', () => {
    const { onAddTable } = renderCanvas(emptyModel());
    const transfer = makeDataTransfer({
      [TABLE_DRAG_TYPE]: '{not valid json',
    });
    fireEvent.drop(screen.getByTestId('logical-canvas'), {
      dataTransfer: transfer,
    });
    expect(onAddTable).not.toHaveBeenCalled();
  });

  it('lays out three boxes per row with the specified gaps', () => {
    renderCanvas(makeModel(4));
    expect(screen.getByTestId('logical-table-l1')).toHaveStyle({
      left: '0px',
      top: '0px',
      width: '200px',
      height: '70px',
    });
    expect(screen.getByTestId('logical-table-l2')).toHaveStyle({
      left: '280px',
      top: '0px',
    });
    expect(screen.getByTestId('logical-table-l3')).toHaveStyle({
      left: '560px',
      top: '0px',
    });
    expect(screen.getByTestId('logical-table-l4')).toHaveStyle({
      left: '0px',
      top: '150px',
    });
  });

  it('drags one logical box onto another to create a relationship', () => {
    const { onAddRelationship } = renderCanvas();
    const transfer = makeDataTransfer();
    fireEvent.dragStart(screen.getByTestId('logical-table-l1'), {
      dataTransfer: transfer,
    });
    expect(transfer.getData(LOGICAL_DRAG_TYPE)).toBe('l1');

    fireEvent.drop(screen.getByTestId('logical-table-l2'), {
      dataTransfer: transfer,
    });
    expect(onAddRelationship).toHaveBeenCalledWith('l1', 'l2');
  });

  it('does not create a self relationship', () => {
    const { onAddRelationship } = renderCanvas();
    const transfer = makeDataTransfer({
      [LOGICAL_DRAG_TYPE]: 'l1',
    });
    fireEvent.drop(screen.getByTestId('logical-table-l1'), {
      dataTransfer: transfer,
    });
    expect(onAddRelationship).not.toHaveBeenCalled();
  });

  it('renders cardinality markers and opens the relationship editor', () => {
    const model = makeModel();
    model.relationships = [
      {
        from: 'l1',
        to: 'l2',
        on: [{ left: 'customer_id', op: '=', right: 'id' }],
        cardinality: { from: 'one', to: 'many' },
      },
    ];
    const { onEditRelationship } = renderCanvas(model);

    expect(
      screen.getByTestId('relationship-0-from-marker'),
    ).toHaveTextContent('1');
    expect(screen.getByTestId('relationship-0-to-marker')).toHaveTextContent(
      '*',
    );

    const noodle = screen.getByTestId('relationship-0');
    fireEvent.click(noodle);
    expect(onEditRelationship).toHaveBeenCalledWith(0);
    fireEvent.keyDown(noodle, { key: 'Enter' });
    expect(onEditRelationship).toHaveBeenCalledTimes(2);
  });

  it('opens the physical layer and removes boxes by button or context menu', () => {
    const { onOpenPhysical, onRemove } = renderCanvas();
    fireEvent.doubleClick(screen.getByTestId('logical-table-l1'));
    expect(onOpenPhysical).toHaveBeenCalledWith('l1');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Orders' }));
    expect(onRemove).toHaveBeenCalledWith('l1');

    fireEvent.contextMenu(screen.getByTestId('logical-table-l2'));
    expect(onRemove).toHaveBeenCalledWith('l2');
  });

  it('marks the selected logical table', () => {
    const model = makeModel();
    render(
      <LogicalCanvas
        model={model}
        selectedLogical="l2"
        onAddTable={vi.fn()}
        onAddRelationship={vi.fn()}
        onEditRelationship={vi.fn()}
        onOpenPhysical={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(screen.getByTestId('logical-table-l2')).toHaveClass(
      'ds-m-selected',
    );
    expect(screen.getByTestId('logical-table-l1')).not.toHaveClass(
      'ds-m-selected',
    );
  });
});
