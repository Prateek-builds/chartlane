// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LayoutTree } from './LayoutTree';
import type { Zone2 } from './spec2';

afterEach(() => {
  cleanup();
});

type RenderOptions = {
  root?: string;
  selectedId?: string | null;
  hidden?: Set<string>;
};

function makeZone(
  id: string,
  type: Zone2['type'],
  overrides: Partial<Zone2> = {},
): Zone2 {
  return {
    ...overrides,
    id,
    type,
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    w: overrides.w ?? 100,
    h: overrides.h ?? 100,
    floating: overrides.floating ?? false,
  };
}

function renderLayout(zones: Zone2[], options: RenderOptions = {}) {
  const onSelect = vi.fn();
  const onToggleVisible = vi.fn();

  render(
    <LayoutTree
      zones={zones}
      root={options.root}
      selectedId={options.selectedId ?? null}
      hidden={options.hidden ?? new Set<string>()}
      onSelect={onSelect}
      onToggleVisible={onToggleVisible}
    />,
  );

  return { onSelect, onToggleVisible };
}

describe('LayoutTree', () => {
  it('renders the root hierarchy with nesting levels', () => {
    const zones: Zone2[] = [
      makeZone('root', 'container', {
        children: ['region', 'note'],
      }),
      makeZone('region', 'container', {
        children: ['sales'],
      }),
      makeZone('sales', 'sheet', {
        sheet: 'Sales',
      }),
      makeZone('note', 'text', {
        text: 'A note',
      }),
    ];

    renderLayout(zones);

    const tree = screen.getByRole('tree', { name: 'Layout' });
    const items = within(tree).getAllByRole('treeitem');

    expect(
      items.map((item) => item.getAttribute('data-zone-id')),
    ).toEqual(['root', 'region', 'sales', 'note']);
    expect(items.map((item) => item.getAttribute('aria-level'))).toEqual([
      '1',
      '2',
      '3',
      '2',
    ]);
    expect(screen.getByText('Sales')).not.toBeNull();
  });

  it('lists only unowned floating zones in the Floating group', () => {
    const zones: Zone2[] = [
      makeZone('root', 'container', {
        children: ['owned'],
      }),
      makeZone('owned', 'sheet', {
        sheet: 'Owned sheet',
      }),
      makeZone('free', 'sheet', {
        sheet: 'Free floating sheet',
        floating: true,
      }),
      makeZone('attached', 'sheet', {
        sheet: 'Attached floating sheet',
        floating: true,
      }),
      makeZone('detached-container', 'container', {
        children: ['attached'],
      }),
    ];

    renderLayout(zones);

    const tree = screen.getByRole('tree', { name: 'Layout' });
    const floatingGroup = screen.getByRole('group', { name: 'Floating' });
    const floatingItems = within(floatingGroup).getAllByRole('treeitem');

    expect(
      floatingItems.map((item) => item.getAttribute('data-zone-id')),
    ).toEqual(['free']);
    expect(floatingItems[0].getAttribute('aria-level')).toBe('1');
    expect(within(tree).queryByText('Free floating sheet')).toBeNull();
    expect(screen.queryByText('Attached floating sheet')).toBeNull();
  });

  it('marks the selected item and selects a row when clicked', () => {
    const zones: Zone2[] = [
      makeZone('root', 'container', {
        children: ['sales'],
      }),
      makeZone('sales', 'sheet', {
        sheet: 'Sales',
      }),
    ];

    const { onSelect } = renderLayout(zones, { selectedId: 'sales' });
    const items = screen.getAllByRole('treeitem');
    const rootItem = items.find(
      (item) => item.getAttribute('data-zone-id') === 'root',
    );
    const salesItem = items.find(
      (item) => item.getAttribute('data-zone-id') === 'sales',
    );

    expect(rootItem?.getAttribute('aria-selected')).toBe('false');
    expect(salesItem?.getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByText('Sales'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('sales');
  });

  it('exposes visibility through the eye toggle without selecting the row', () => {
    const zones: Zone2[] = [
      makeZone('root', 'container', {
        children: ['sales'],
      }),
      makeZone('sales', 'sheet', {
        sheet: 'Sales',
      }),
    ];

    const { onSelect, onToggleVisible } = renderLayout(zones, {
      hidden: new Set(['sales']),
    });

    const rootToggle = screen.getByRole('button', {
      name: 'Toggle visibility of root',
    });
    const salesToggle = screen.getByRole('button', {
      name: 'Toggle visibility of sales',
    });

    expect(rootToggle.getAttribute('aria-pressed')).toBe('true');
    expect(salesToggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(salesToggle);

    expect(onToggleVisible).toHaveBeenCalledTimes(1);
    expect(onToggleVisible).toHaveBeenCalledWith('sales');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('stops following children when a cycle reaches an ancestor', () => {
    const zones: Zone2[] = [
      makeZone('root', 'container', {
        children: ['branch'],
      }),
      makeZone('branch', 'container', {
        children: ['root', 'profit'],
      }),
      makeZone('profit', 'text', {
        field: 'Profit',
      }),
    ];

    renderLayout(zones);

    const items = screen.getAllByRole('treeitem');
    expect(
      items.map((item) => item.getAttribute('data-zone-id')),
    ).toEqual(['root', 'branch', 'profit']);
    expect(items.map((item) => item.getAttribute('aria-level'))).toEqual([
      '1',
      '2',
      '3',
    ]);
  });
});
