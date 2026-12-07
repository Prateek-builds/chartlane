// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Workspace } from '../Workspace';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';

vi.mock('../components/Canvas', () => ({
  Canvas: () => <div data-testid="canvas" />,
}));

vi.mock('../components/DataPane', () => ({
  DataPane: () => <div data-testid="data-pane" />,
}));

vi.mock('../components/MarksCard', () => ({
  LegendPanel: () => <div data-testid="legend-panel" />,
  MarksCard: () => <div data-testid="marks-card" />,
}));

vi.mock('../components/Shelf', () => ({
  Shelf: ({
    label,
    shelf,
    direction = 'horizontal',
  }: {
    label: string;
    shelf: string;
    direction?: 'horizontal' | 'vertical';
  }) => (
    <div
      className={`shelf ${direction}`}
      data-testid={`shelf-${shelf}`}
    >
      <span>{label}</span>
    </div>
  ),
}));

vi.mock('../filters/FilterCard', () => ({
  FilterCards: () => <div data-testid="filter-cards" />,
}));

vi.mock('../dnd', () => ({
  useDropTarget: () => ({ props: {}, isOver: false }),
}));

vi.mock('../useSheetQuery', () => ({
  useSheetQuery: () => ({ result: null }),
}));

beforeEach(() => {
  const workbook = emptyWorkbook('Book');
  workbook.sheets = { 'Sheet 1': emptySheet('') };
  workbook.order = ['Sheet 1'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    fields: {},
    selectedFields: [],
    saved: false,
  });
});

afterEach(() => cleanup());

it('uses horizontal shelves and places legends and quick filters in their desktop columns', () => {
  render(<Workspace />);

  const workspace = screen.getByTestId('workspace');
  expect(workspace).toBeTruthy();

  const workspaceView = workspace.querySelector('.workspace-view');
  const columnsShelf = workspace.querySelector('.columns-shelf');
  const rowsShelf = workspace.querySelector('.rows-shelf');

  expect(workspaceView).not.toBeNull();
  expect(columnsShelf?.parentElement).toBe(workspaceView);
  expect(rowsShelf?.parentElement).toBe(workspaceView);
  expect(workspaceView?.firstElementChild).toBe(columnsShelf);
  expect(columnsShelf?.nextElementSibling).toBe(rowsShelf);
  expect(rowsShelf?.querySelector('.vertical')).toBeNull();

  const workspaceCards = workspace.querySelector('.workspace-cards');
  const viewBody = workspace.querySelector('.view-body');
  const legend = workspace.querySelector('.legend-wrap');

  expect(legend).not.toBeNull();
  expect(workspaceCards?.contains(legend)).toBe(true);
  expect(viewBody?.contains(legend)).toBe(false);

  const quickFilters = workspace.querySelector('.quick-filters');
  expect(quickFilters).not.toBeNull();
  expect(viewBody?.contains(quickFilters)).toBe(true);
});
