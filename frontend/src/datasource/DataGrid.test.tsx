// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import DataGrid from './DataGrid';

const columns = [
  { name: 'ID', type: 'INTEGER' },
  { name: 'NAME', type: 'VARCHAR' },
  { name: 'ORDER_DATE', type: 'TIMESTAMP' },
  { name: 'NOTE', type: 'VARCHAR' },
];

afterEach(() => {
  cleanup();
});

describe('DataGrid', () => {
  it('shows type glyphs, formats nulls, and marks numeric cells right aligned', () => {
    render(
      <DataGrid
        columns={columns}
        rows={[[12.5, 'Ada', '2024-01-02T10:30:00Z', null]]}
      />,
    );

    expect(within(screen.getByRole('columnheader', { name: /ID/ })).getByText('#'))
      .toBeInTheDocument();
    expect(
      within(screen.getByRole('columnheader', { name: /NAME/ })).getByText('Abc'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('columnheader', { name: /ORDER_DATE/ })).getByText(
        '📅',
      ),
    ).toBeInTheDocument();

    const numberCell = screen.getByText('12.5').closest('td');
    expect(numberCell).toHaveClass('ds-data-grid-number');
    expect(numberCell).toHaveAttribute('data-align', 'right');
    expect(screen.getByText('—')).toHaveClass('ds-data-grid-null');
    expect(screen.getByText('Ada')).toBeInTheDocument();
  });

  it('renders at most 100 rows and displays limit and truncation notes', () => {
    const rows = Array.from({ length: 105 }, (_, index) => [index]);
    render(
      <DataGrid
        columns={[{ name: 'VALUE', type: 'INTEGER' }]}
        rows={rows}
        truncated
      />,
    );

    const cells = screen.getAllByRole('cell');
    expect(cells).toHaveLength(100);
    expect(cells[0]).toHaveTextContent('0');
    expect(cells[99]).toHaveTextContent('99');
    expect(screen.getByText('Showing first 100 rows')).toBeInTheDocument();
    expect(screen.getByTestId('data-grid-truncated')).toHaveTextContent(
      'Preview truncated',
    );
  });

  it('renders loading and error states', () => {
    const { rerender } = render(
      <DataGrid columns={columns} rows={[]} loading />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading preview');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    rerender(
      <DataGrid columns={columns} rows={[]} error="The preview query failed" />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('The preview query failed');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows an empty message when the preview has no rows', () => {
    render(<DataGrid columns={columns} rows={[]} />);
    expect(screen.getByText('No rows to display.')).toBeInTheDocument();
  });
});
