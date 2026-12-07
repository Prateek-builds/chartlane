// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Filter, Pill, Workbook } from '../types';
import { FilterCard } from './FilterCard';

const originalUpdateFilter = useStore.getState().updateFilter;
const originalRemoveFilter = useStore.getState().removeFilter;

let workbook: Workbook;
let updateFilter = vi.fn();
let removeFilter = vi.fn();

function pill(field: string, discrete = true): Pill {
  return {
    field,
    agg: discrete ? 'NONE' : 'SUM',
    discrete,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function categoricalFilter(): Filter {
  return {
    field: pill('Region'),
    kind: 'categorical',
    context: false,
    values: ['East'],
    exclude: true,
    show: true,
  };
}

function rangeFilter(): Filter {
  return {
    field: pill('Sales', false),
    kind: 'range',
    context: false,
    min: 10,
    max: 90,
    show: true,
  };
}

function relativeDateFilter(): Filter {
  return {
    field: pill('Order Date', false),
    kind: 'relative_date',
    context: false,
    relative: {
      unit: 'month',
      last: 30,
      anchor: 'today',
      includeCurrent: true,
    },
    show: true,
  };
}

function renderCard(filter: Filter): void {
  workbook.sheets['Sheet 1'] = {
    ...workbook.sheets['Sheet 1'],
    filters: [filter],
  };
  useStore.setState({ workbook });
  render(<FilterCard filter={filter} index={0} />);
}

function openMenu(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Filter options' }));
}

beforeEach(() => {
  cleanup();
  updateFilter = vi.fn();
  removeFilter = vi.fn();

  workbook = emptyWorkbook('Filter card menu');
  // An empty datasource keeps categorical cards from requesting a domain;
  // these tests exercise menu commands rather than domain loading.
  workbook.sheets['Sheet 1'] = {
    ...emptySheet(''),
    title: 'Sheet 1',
  };
  workbook.order = ['Sheet 1'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    parameterValues: {},
    updateFilter,
    removeFilter,
  });
});

afterEach(() => {
  cleanup();
  useStore.setState({
    updateFilter: originalUpdateFilter,
    removeFilter: originalRemoveFilter,
  });
});

describe('FilterCard shelf menu', () => {
  it('clears a categorical filter to an inclusive empty selection', () => {
    renderCard(categoricalFilter());
    openMenu();

    fireEvent.click(screen.getByTestId('fc-clear'));

    expect(updateFilter).toHaveBeenCalledTimes(1);
    expect(updateFilter).toHaveBeenCalledWith(0, {
      values: [],
      exclude: false,
    });
  });

  it('clears both range bounds', () => {
    renderCard(rangeFilter());
    openMenu();

    fireEvent.click(screen.getByTestId('fc-clear'));

    expect(updateFilter).toHaveBeenCalledTimes(1);
    expect(updateFilter).toHaveBeenCalledWith(0, {
      min: null,
      max: null,
    });
  });

  it('clears a relative-date filter while retaining its unit', () => {
    renderCard(relativeDateFilter());
    openMenu();

    fireEvent.click(screen.getByTestId('fc-clear'));

    expect(updateFilter).toHaveBeenCalledTimes(1);
    expect(updateFilter).toHaveBeenCalledWith(0, {
      relative: {
        unit: 'month',
        last: 0,
        anchor: 'today',
        includeCurrent: true,
      },
    });
  });

  it('exposes Show Filter as a checked checkbox menu item and toggles it', () => {
    renderCard(rangeFilter());
    openMenu();

    const show = screen.getByTestId('fc-show');
    expect(show.getAttribute('role')).toBe('menuitemcheckbox');
    expect(show.getAttribute('aria-checked')).toBe('true');
    expect(show.textContent).toBe('Show Filter');

    fireEvent.click(show);

    expect(updateFilter).toHaveBeenCalledTimes(1);
    expect(updateFilter).toHaveBeenCalledWith(0, { show: false });
  });

  it('applies the filter to all worksheets or only the current worksheet', () => {
    renderCard(rangeFilter());

    openMenu();
    fireEvent.click(screen.getByTestId('fc-apply-all'));
    expect(updateFilter).toHaveBeenNthCalledWith(1, 0, { applyTo: 'all' });

    openMenu();
    fireEvent.click(screen.getByTestId('fc-apply-this'));
    expect(updateFilter).toHaveBeenNthCalledWith(2, 0, { applyTo: 'this' });
  });

  it('adds a filter to context through the context toggle', () => {
    renderCard(categoricalFilter());
    openMenu();

    const context = screen.getByTestId('fc-context');
    expect(context.textContent).toBe('Add to Context');
    fireEvent.click(context);

    expect(updateFilter).toHaveBeenCalledTimes(1);
    expect(updateFilter).toHaveBeenCalledWith(0, { context: true });
  });

  it('removes a context filter through the same toggle', () => {
    const filter = { ...categoricalFilter(), context: true };
    renderCard(filter);
    openMenu();

    const context = screen.getByTestId('fc-context');
    expect(context.textContent).toBe('Remove from Context');
    fireEvent.click(context);

    expect(updateFilter).toHaveBeenCalledTimes(1);
    expect(updateFilter).toHaveBeenCalledWith(0, { context: false });
  });

  it('forwards Remove to removeFilter with the filter index', () => {
    renderCard(rangeFilter());
    openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    expect(removeFilter).toHaveBeenCalledTimes(1);
    expect(removeFilter).toHaveBeenCalledWith(0);
    expect(updateFilter).not.toHaveBeenCalled();
  });
});
