// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endDrag } from '../dnd';
import type { Pill as PillModel } from '../types';
import { Pill } from './Pill';

const measure: PillModel = {
  field: 'Sales',
  agg: 'SUM',
  discrete: false,
  date: null,
  tableCalc: null,
};

function renderPill(pill: PillModel = measure) {
  const props = {
    onChange: vi.fn(),
    onRemove: vi.fn(),
    onEdit: vi.fn(),
  };
  render(
    <Pill
      pill={pill}
      shelf="rows"
      index={2}
      onChange={props.onChange}
      onRemove={props.onRemove}
      onEdit={props.onEdit}
    />,
  );
  return props;
}

function openMenu() {
  fireEvent.contextMenu(screen.getByTestId('pill'));
}

afterEach(() => {
  endDrag();
  cleanup();
});

describe('Pill', () => {
  it('renders its label and starts a native pill drag', () => {
    renderPill();
    const element = screen.getByTestId('pill');
    expect(element.textContent).toContain('SUM(Sales)');
    expect(element.getAttribute('draggable')).toBe('true');
    expect(element.className).toContain('pill-continuous');

    const setData = vi.fn();
    const dataTransfer = { setData, effectAllowed: '' };
    fireEvent.dragStart(element, { dataTransfer });

    expect(setData.mock.calls[0][0]).toBe('application/x-chartlane');
    const payload = JSON.parse(setData.mock.calls[0][1] as string);
    expect(payload).toEqual({
      kind: 'pill',
      shelf: 'rows',
      index: 2,
      pill: measure,
    });
    expect(dataTransfer.effectAllowed).toBe('move');
    fireEvent.dragEnd(element);
  });

  it('changes measure aggregation and hides aggregation for dimensions', () => {
    const { onChange } = renderPill();
    openMenu();
    fireEvent.click(screen.getByTestId('menu-count-distinct'));
    expect(onChange).toHaveBeenCalledWith({ agg: 'COUNTD' });

    cleanup();
    renderPill({
      field: 'Region',
      agg: 'NONE',
      discrete: true,
      date: null,
      tableCalc: null,
    });
    openMenu();
    expect(screen.queryByTestId('menu-sum')).toBeNull();
  });

  it('emits date part and exact truncation patches', () => {
    const { onChange } = renderPill({
      field: 'Order Date',
      agg: 'NONE',
      discrete: false,
      date: { part: 'year', mode: 'trunc' },
      tableCalc: null,
    });

    openMenu();
    fireEvent.click(screen.getByTestId('menu-part-quarter'));
    expect(onChange).toHaveBeenNthCalledWith(1, {
      date: { part: 'quarter', mode: 'part' },
      discrete: true,
    });

    openMenu();
    fireEvent.click(screen.getByTestId('menu-trunc-day'));
    expect(onChange).toHaveBeenNthCalledWith(2, {
      date: { part: 'day', mode: 'trunc' },
      discrete: false,
    });
  });

  it('toggles discreteness and configures a quick table calculation', () => {
    const { onChange } = renderPill({ ...measure, discrete: true });
    openMenu();
    expect(screen.getByTestId('menu-discrete').getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByTestId('menu-continuous'));
    expect(onChange).toHaveBeenNthCalledWith(1, { discrete: false });

    openMenu();
    fireEvent.click(screen.getByTestId('menu-quick-table-calculation'));
    fireEvent.click(screen.getByTestId('menu-running-total'));
    expect(onChange).toHaveBeenNthCalledWith(2, {
      tableCalc: { type: 'running_total', computeUsing: 'table_down' },
    });
  });

  it('supports editing, removal, Escape, and outside-click dismissal', () => {
    const { onEdit, onRemove } = renderPill();
    // Double-click and Edit in Shelf edit the formula in the pill; Edit calculation… opens the dialog.
    fireEvent.doubleClick(screen.getByTestId('pill'));
    expect(screen.getByTestId('pill-inline-input')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('pill-inline-input'), { key: 'Escape' });
    expect(screen.queryByTestId('pill-inline-input')).toBeNull();

    openMenu();
    fireEvent.click(screen.getByTestId('menu-edit-in-shelf'));
    expect(screen.getByTestId('pill-inline-input')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('pill-inline-input'), { key: 'Escape' });

    openMenu();
    fireEvent.click(screen.getByTestId('menu-edit-calculation'));
    expect(onEdit).toHaveBeenCalledTimes(1);

    openMenu();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('pill-menu')).toBeNull();

    openMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('pill-menu')).toBeNull();

    openMenu();
    fireEvent.click(screen.getByTestId('menu-remove'));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
