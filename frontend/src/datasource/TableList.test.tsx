// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TableList, { TABLE_DRAG_TYPE } from './TableList';
import type { TableInfo } from './types';

const tables: TableInfo[] = [
  {
    schema: 'SALES',
    name: 'ORDERS',
    columns: [
      { name: 'ID', type: 'INTEGER' },
      { name: 'TOTAL', type: 'DECIMAL' },
      { name: 'ORDER_DATE', type: 'DATE' },
    ],
  },
  {
    schema: 'SALES',
    name: 'CUSTOMERS',
    columns: [{ name: 'ID', type: 'INTEGER' }],
  },
  {
    schema: 'HR',
    name: 'EMPLOYEES',
    columns: [
      { name: 'ID', type: 'INTEGER' },
      { name: 'NAME', type: 'VARCHAR' },
    ],
  },
];

afterEach(() => {
  cleanup();
});

describe('TableList', () => {
  it('filters tables by search text and schema and shows column counts', () => {
    render(
      <TableList
        connectionName="Sales warehouse"
        tables={tables}
        onAdd={vi.fn()}
        onNewCustomSql={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Sales warehouse' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('table-list-row-SALES.ORDERS')).getByText(
        '3 columns',
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search tables'), {
      target: { value: 'customer' },
    });
    expect(screen.getByText('CUSTOMERS')).toBeInTheDocument();
    expect(screen.queryByText('ORDERS')).not.toBeInTheDocument();
    expect(screen.queryByText('EMPLOYEES')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search tables'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Schema'), {
      target: { value: 'schema:HR' },
    });

    expect(screen.getByText('EMPLOYEES')).toBeInTheDocument();
    expect(screen.queryByText('ORDERS')).not.toBeInTheDocument();
    expect(screen.queryByText('CUSTOMERS')).not.toBeInTheDocument();
  });

  it('drags the schema and table name as JSON and adds on double-click', () => {
    const onAdd = vi.fn();
    render(
      <TableList
        connectionName="Sales warehouse"
        tables={tables}
        selected="SALES.ORDERS"
        onAdd={onAdd}
        onNewCustomSql={vi.fn()}
      />,
    );

    const row = screen.getByTestId('table-list-row-SALES.ORDERS');
    expect(row).toHaveAttribute('draggable', 'true');
    expect(row).toHaveClass('ds-is-selected');

    const setData = vi.fn();
    const dataTransfer = { setData, effectAllowed: 'uninitialized' };
    fireEvent.dragStart(row, { dataTransfer });

    expect(setData).toHaveBeenCalledWith(
      TABLE_DRAG_TYPE,
      JSON.stringify({ schema: 'SALES', name: 'ORDERS' }),
    );
    expect(dataTransfer.effectAllowed).toBe('copy');

    fireEvent.doubleClick(row);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(tables[0]);
  });

  it('omits the schema selector for one schema and opens custom SQL', () => {
    const onNewCustomSql = vi.fn();
    render(
      <TableList
        connectionName="Local database"
        tables={[tables[0]]}
        onAdd={vi.fn()}
        onNewCustomSql={onNewCustomSql}
      />,
    );

    expect(screen.queryByLabelText('Schema')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New Custom SQL' }));
    expect(onNewCustomSql).toHaveBeenCalledTimes(1);
  });
});
