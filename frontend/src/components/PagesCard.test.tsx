// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DragPayload } from '../dnd';
import { endDrag } from '../dnd';
import { useStore } from '../store';
import type { Field, Pill, Workbook } from '../types';
import { emptySheet, emptyWorkbook, pillLabel } from '../types';
import { PagesCard } from './PagesCard';

const TAB = 'Sheet 1';

function workbookWithPages(pages: Pill | null): Workbook {
  const workbook = emptyWorkbook('Pages test');
  const sheet = emptySheet('ds');
  sheet.pages = pages;

  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  workbook.sheets[TAB] = sheet;
  workbook.order = [TAB];
  return workbook;
}

function resetStore(pages: Pill | null = null): void {
  useStore.setState({
    workbook: workbookWithPages(pages),
    activeTab: TAB,
  });
}

function dropPayload(target: HTMLElement, payload: DragPayload): void {
  const serialized = JSON.stringify(payload);

  fireEvent.drop(target, {
    dataTransfer: {
      getData: (mime: string) =>
        mime === 'application/x-chartlane' ? serialized : '',
      setData: () => undefined,
      effectAllowed: 'move',
      dropEffect: 'move',
    },
  });
}

describe('PagesCard', () => {
  beforeEach(() => {
    resetStore();
  });

  afterEach(() => {
    cleanup();
    endDrag();
  });

  it('sets sheet.pages when a field is dropped', () => {
    render(<PagesCard />);

    const field: Field = {
      name: 'Region',
      type: 'string',
      role: 'dimension',
    };

    dropPayload(screen.getByTestId('pages-card'), {
      kind: 'field',
      field,
      source: 'data',
    });

    expect(useStore.getState().workbook.sheets[TAB].pages).toEqual({
      field: 'Region',
      agg: 'NONE',
      discrete: true,
      date: null,
    });
  });

  it('shows the pages pill as a chip using its pill label', () => {
    const pages: Pill = {
      field: 'Order Date',
      agg: 'NONE',
      discrete: true,
      date: { part: 'month', mode: 'part' },
    };
    resetStore(pages);

    render(<PagesCard />);

    expect(screen.getByTestId('pages-pill').textContent).toBe(
      pillLabel(pages),
    );
    expect(screen.queryByText('Drop a field here')).toBeNull();
  });

  it('clears sheet.pages when the remove button is clicked', () => {
    resetStore({
      field: 'Region',
      agg: 'NONE',
      discrete: true,
      date: null,
    });

    render(<PagesCard />);

    const remove = screen.getByTestId('pages-remove');
    expect(remove.getAttribute('aria-label')).toBe('Remove Pages field');
    fireEvent.click(remove);

    expect(
      useStore.getState().workbook.sheets[TAB].pages,
    ).toBeFalsy();
    expect(screen.queryByTestId('pages-pill')).toBeNull();
    expect(screen.getByText('Drop a field here').className).toBe(
      'pages-empty',
    );
  });
});
