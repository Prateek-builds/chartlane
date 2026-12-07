// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DragEvent as ReactDragEvent } from 'react';
import { endDrag, startDrag } from '../dnd';
import type { DragPayload } from '../dnd';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook, pillFor } from '../types';
import type { Field, Pill as PillModel, SheetSpec } from '../types';
import { MarksSlot, Shelf } from './Shelf';

vi.mock('./Pill', () => ({
  Pill: ({ pill, onChange, onRemove, onEdit }: {
    pill: PillModel;
    onChange: (patch: Partial<PillModel>) => void;
    onRemove: () => void;
    onEdit: () => void;
  }) => (
    <div className={`pill ${pill.discrete ? 'discrete' : 'continuous'}`}>
      <span>{pill.field}</span>
      <button type="button" onClick={() => onChange({ agg: 'AVG' })}>
        change-{pill.field}
      </button>
      <button type="button" onClick={onRemove}>remove-{pill.field}</button>
      <button type="button" onClick={onEdit}>edit-{pill.field}</button>
    </div>
  ),
}));

function dimension(name: string): Field {
  return { name, type: 'string', role: 'dimension' };
}

function measure(name: string): Field {
  return { name, type: 'real', role: 'measure' };
}

function resetStore(configure?: (sheet: SheetSpec) => void): void {
  const sheet = { ...emptySheet('ds'), title: 'Sheet 1' };
  configure?.(sheet);
  const workbook = emptyWorkbook('Test');
  workbook.sheets['Sheet 1'] = sheet;
  workbook.order = ['Sheet 1'];
  useStore.setState({ workbook, activeTab: 'Sheet 1', past: [], future: [], saved: true });
}

function currentSheet(): SheetSpec {
  return useStore.getState().workbook.sheets['Sheet 1']!;
}

function begin(payload: DragPayload): DataTransfer {
  const raw = JSON.stringify(payload);
  const dataTransfer = {
    getData: () => raw,
    setData: vi.fn(),
    effectAllowed: 'move',
    dropEffect: 'move',
  } as unknown as DataTransfer;
  startDrag({ dataTransfer } as unknown as ReactDragEvent, payload);
  return dataTransfer;
}

function dropAt(target: Element, dataTransfer: DataTransfer, x = 0, y = 0): void {
  const event = new MouseEvent('drop', {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  fireEvent(target, event);
}

function setRect(element: Element, left: number): void {
  element.getBoundingClientRect = () => ({
    left,
    right: left + 100,
    top: 0,
    bottom: 20,
    width: 100,
    height: 20,
    x: left,
    y: 0,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  cleanup();
  endDrag();
});

describe('Shelf', () => {
  it('renders its label and routes pill change, remove, and edit callbacks', () => {
    const category = pillFor(dimension('Category'));
    resetStore((sheet) => { sheet.rows = [category]; });
    const onEditPill = vi.fn();

    render(
      <Shelf label="Rows" shelf="rows" pills={[category]} onEditPill={onEditPill} />,
    );

    expect(screen.getByTestId('shelf-rows').textContent).toContain('Rows');
    expect(screen.getByTestId('shelf-rows').textContent).toContain('Category');
    fireEvent.click(screen.getByRole('button', { name: 'change-Category' }));
    expect(currentSheet().rows[0]?.agg).toBe('AVG');
    fireEvent.click(screen.getByRole('button', { name: 'remove-Category' }));
    expect(currentSheet().rows).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'edit-Category' }));
    expect(onEditPill).toHaveBeenCalledWith(category, 0);
  });

  it('highlights during dragover and inserts a dropped field at the computed index', () => {
    const a = pillFor(dimension('A'));
    const b = pillFor(dimension('B'));
    resetStore((sheet) => { sheet.rows = [a, b]; });
    render(<Shelf label="Rows" shelf="rows" pills={[a, b]} />);

    const target = screen.getByTestId('shelf-rows');
    const items = target.querySelectorAll('[data-pill-index]');
    setRect(items[0]!, 0);
    setRect(items[1]!, 100);
    const dataTransfer = begin({
      kind: 'field',
      source: 'data',
      field: dimension('Category'),
    });

    fireEvent.dragOver(target, { dataTransfer });
    expect(target.className).toContain('drag-over');
    dropAt(target, dataTransfer, 120);

    expect(currentSheet().rows.map((pill) => pill.field)).toEqual(['A', 'Category', 'B']);
    expect(target.className).not.toContain('drag-over');
  });

  it('moves an existing pill and adjusts a forward same-shelf insertion index', () => {
    const pills = ['A', 'B', 'C'].map((name) => pillFor(dimension(name)));
    resetStore((sheet) => { sheet.columns = pills; });
    render(<Shelf label="Columns" shelf="columns" pills={pills} />);

    const target = screen.getByTestId('shelf-columns');
    const items = target.querySelectorAll('[data-pill-index]');
    items.forEach((item, index) => setRect(item, index * 100));
    const dataTransfer = begin({
      kind: 'pill',
      shelf: 'columns',
      index: 0,
      pill: pills[0]!,
    });
    dropAt(target, dataTransfer, 300);

    expect(currentSheet().columns.map((pill) => pill.field)).toEqual(['B', 'C', 'A']);
  });

  it('fills a single marks slot and displays its pill', () => {
    resetStore();
    render(<MarksSlot label="Color" slot="color" icon={<span>color-icon</span>} />);

    const target = screen.getByTestId('slot-color');
    const dataTransfer = begin({
      kind: 'field',
      source: 'data',
      field: measure('Sales'),
    });
    dropAt(target, dataTransfer);

    expect(currentSheet().marks.color).toMatchObject({ field: 'Sales', agg: 'SUM' });
    expect(target.textContent).toContain('Color');
    expect(target.textContent).toContain('Sales');
  });

  it('appends to a list marks slot in drop order', () => {
    const category = pillFor(dimension('Category'));
    resetStore((sheet) => { sheet.marks.tooltip = [category]; });
    render(<MarksSlot label="Tooltip" slot="tooltip" icon={<span>tip-icon</span>} />);

    const target = screen.getByTestId('slot-tooltip');
    expect(target.textContent).toContain('Category');
    const dataTransfer = begin({
      kind: 'field',
      source: 'data',
      field: dimension('Region'),
    });
    dropAt(target, dataTransfer);

    expect(currentSheet().marks.tooltip.map((pill) => pill.field)).toEqual([
      'Category',
      'Region',
    ]);
  });
});
