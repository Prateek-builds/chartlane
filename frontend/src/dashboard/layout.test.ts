// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type { DashAction, DashboardSpec, Zone } from '../types';
import {
  addZoneTiled,
  applyAction,
  computeLayout,
  ensureRoot,
  moveZone,
  removeZoneTree,
} from './layout';

function leaf(id: string): Zone {
  return {
    id,
    type: 'sheet',
    sheet: id,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    floating: false,
  };
}

function container(
  id: string,
  direction: 'horizontal' | 'vertical',
  children: string[],
): Zone {
  return {
    id,
    type: 'container',
    direction,
    children,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    floating: false,
  };
}

function makeDash(zones: Zone[]): DashboardSpec {
  return {
    size: { mode: 'fixed', w: 1200, h: 800 },
    zones,
    actions: [],
  };
}

function rootOf(dash: DashboardSpec): Zone {
  const root = dash.zones.find((zone) => zone.id === 'root');
  if (!root) throw new Error('Missing root');
  return root;
}

describe('dashboard layout logic', () => {
  it('ensures a root and equally splits automatic dashboards', () => {
    const input = makeDash([leaf('a'), leaf('b')]);
    input.size.mode = 'automatic';

    const rooted = ensureRoot(input);
    expect(rootOf(rooted)).toMatchObject({
      type: 'container',
      direction: 'vertical',
      children: ['a', 'b'],
    });
    expect(input.zones).toHaveLength(2);

    const layout = computeLayout(input);
    expect(layout.a).toEqual({ x: 0, y: 0, w: 1200, h: 400 });
    expect(layout.b).toEqual({ x: 0, y: 400, w: 1200, h: 400 });
  });

  it('uses weights and positions floating zones independently', () => {
    const a = Object.assign(leaf('a'), { weight: 2 });
    const b = Object.assign(leaf('b'), { weight: 1 });
    const floating = {
      ...leaf('floating'),
      floating: true,
      x: 50,
      y: 60,
      w: 200,
      h: 100,
    };
    const dash = makeDash([
      container('root', 'vertical', ['split']),
      container('split', 'horizontal', ['a', 'b']),
      a,
      b,
      floating,
    ]);

    const layout = computeLayout(dash);
    expect(layout.a).toEqual({ x: 0, y: 0, w: 800, h: 800 });
    expect(layout.b).toEqual({ x: 800, y: 0, w: 400, h: 800 });
    expect(layout.floating).toEqual({ x: 50, y: 60, w: 200, h: 100 });
    expect(rootOf(ensureRoot(dash)).children).toEqual(['split']);
  });

  it('inserts siblings directly or wraps targets in a new container', () => {
    const input = makeDash([
      container('root', 'vertical', ['a', 'b']),
      leaf('a'),
      leaf('b'),
    ]);

    const left = addZoneTiled(input, leaf('c'), 'a', 'left');
    const leftRoot = rootOf(left);
    const wrapper = left.zones.find((zone) => zone.id === leftRoot.children?.[0]);
    expect(wrapper).toMatchObject({
      type: 'container',
      direction: 'horizontal',
      children: ['c', 'a'],
    });
    expect(leftRoot.children?.[1]).toBe('b');

    const top = addZoneTiled(input, leaf('d'), 'a', 'top');
    expect(rootOf(top).children).toEqual(['d', 'a', 'b']);
    expect(rootOf(input).children).toEqual(['a', 'b']);
  });

  it('removes subtrees and collapses single-child containers', () => {
    const input = makeDash([
      container('root', 'vertical', ['split', 'b']),
      container('split', 'horizontal', ['a', 'c']),
      leaf('a'),
      leaf('b'),
      leaf('c'),
    ]);

    const output = removeZoneTree(input, 'a');
    expect(rootOf(output).children).toEqual(['c', 'b']);
    expect(output.zones.some((zone) => zone.id === 'split')).toBe(false);
    expect(output.zones.some((zone) => zone.id === 'a')).toBe(false);
    expect(rootOf(input).children).toEqual(['split', 'b']);
  });

  it('moves zones without mutating the original dashboard', () => {
    const input = makeDash([
      container('root', 'vertical', ['a', 'b', 'c']),
      leaf('a'),
      leaf('b'),
      leaf('c'),
    ]);

    const output = moveZone(input, 'c', 'a', 'top');
    expect(rootOf(output).children).toEqual(['c', 'a', 'b']);
    expect(rootOf(input).children).toEqual(['a', 'b', 'c']);
  });

  it('applies filter and highlight actions with clear behaviour', () => {
    const dash = makeDash([]);
    const action: DashAction = {
      type: 'filter',
      source: ['Sheet 1'],
      targets: ['Sheet 2'],
      on: 'select',
      clear: 'show_all',
    };
    const selection = { sheet: 'Sheet 1', field: 'Region', values: ['East'] };

    const filtered = applyAction(dash, action, selection);
    expect(filtered.filters['Sheet 2']).toHaveLength(1);
    expect(filtered.filters['Sheet 2'][0]).toMatchObject({
      kind: 'categorical',
      values: ['East'],
      exclude: false,
      show: false,
    });
    expect(filtered.filters['Sheet 2'][0].field.field).toBe('Region');

    const cleared = { ...selection, values: [] };
    expect(applyAction(dash, action, cleared).filters).toEqual({ 'Sheet 2': [] });
    expect(
      applyAction(dash, { ...action, clear: 'keep' }, cleared),
    ).toEqual({ filters: {}, highlights: {} });

    const excluded = applyAction(dash, { ...action, clear: 'exclude' }, cleared);
    expect(excluded.filters['Sheet 2'][0]).toMatchObject({
      values: [],
      exclude: false,
    });

    const highlighted = applyAction(
      dash,
      { ...action, type: 'highlight' },
      selection,
    );
    expect(highlighted.highlights).toEqual({ 'Sheet 2': ['East'] });
    expect(highlighted.filters).toEqual({});
  });
});
