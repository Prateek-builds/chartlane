// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type { DashboardSize2, Zone2 } from './spec2';
import {
  computeLayout2,
  resolveSize,
  toggleHidden,
  visibleZones,
} from './layout2';

const viewport = { w: 1000, h: 700 };

function fixed(w: number, h: number): DashboardSize2 {
  return { mode: 'fixed', w, h };
}

function zone(id: string, overrides: Partial<Zone2> = {}): Zone2 {
  return {
    id,
    type: 'container',
    direction: 'vertical',
    children: [],
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    floating: false,
    ...overrides,
  };
}

function container(
  id: string,
  direction: 'horizontal' | 'vertical',
  children: string[],
  overrides: Partial<Zone2> = {},
): Zone2 {
  return zone(id, {
    ...overrides,
    type: 'container',
    direction,
    children,
  });
}

describe('resolveSize', () => {
  it('uses the declared dimensions for a fixed dashboard', () => {
    expect(
      resolveSize(fixed(1200, 800), { w: 640, h: 480 }),
    ).toEqual({ w: 1200, h: 800 });
  });

  it('uses the viewport for an automatic dashboard', () => {
    expect(
      resolveSize({ mode: 'automatic' }, { w: 640, h: 480 }),
    ).toEqual({ w: 640, h: 480 });
  });

  it('clamps both dimensions for a range dashboard', () => {
    const size: DashboardSize2 = {
      mode: 'range',
      minW: 600,
      maxW: 1000,
      minH: 300,
      maxH: 700,
    };

    expect(resolveSize(size, { w: 1200, h: 200 })).toEqual({
      w: 1000,
      h: 300,
    });
    expect(resolveSize(size, { w: 500, h: 900 })).toEqual({
      w: 600,
      h: 700,
    });
  });

  it('leaves missing range bounds unbounded', () => {
    expect(
      resolveSize({ mode: 'range', minW: 600 }, { w: 500, h: 900 }),
    ).toEqual({ w: 600, h: 900 });
    expect(
      resolveSize(
        { mode: 'range', maxW: 900, maxH: 600 },
        { w: 1200, h: 800 },
      ),
    ).toEqual({ w: 900, h: 600 });
  });
});

describe('computeLayout2', () => {
  it('lays out horizontal children according to their weights', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['a', 'b', 'c']),
          zone('a', { weight: 1 }),
          zone('b', { weight: 2 }),
          zone('c', { weight: 1 }),
        ],
        size: fixed(400, 100),
      },
      viewport,
    );

    expect(layout).toEqual({
      root: { x: 0, y: 0, w: 400, h: 100, z: 0 },
      a: { x: 0, y: 0, w: 100, h: 100, z: 1 },
      b: { x: 100, y: 0, w: 200, h: 100, z: 1 },
      c: { x: 300, y: 0, w: 100, h: 100, z: 1 },
    });
  });

  it('uses positive child sizes as shares rather than fixed sizes', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['a', 'b']),
          zone('a', { w: 100 }),
          zone('b', { w: 200 }),
        ],
        size: fixed(600, 40),
      },
      viewport,
    );

    expect(layout.a).toEqual({ x: 0, y: 0, w: 200, h: 40, z: 1 });
    expect(layout.b).toEqual({ x: 200, y: 0, w: 400, h: 40, z: 1 });
  });

  it('distributes all visible tiled children evenly when requested', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['a', 'b', 'c'], {
            distribute: true,
          }),
          zone('a', { weight: 10, w: 5 }),
          zone('b', { weight: 1, w: 250 }),
          zone('c'),
        ],
        size: fixed(300, 60),
      },
      viewport,
    );

    expect(layout.a).toEqual({ x: 0, y: 0, w: 100, h: 60, z: 1 });
    expect(layout.b).toEqual({ x: 100, y: 0, w: 100, h: 60, z: 1 });
    expect(layout.c).toEqual({ x: 200, y: 0, w: 100, h: 60, z: 1 });
  });

  it('rounds to integer pixels and gives the remainder to the last child', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['a', 'b', 'c'], {
            distribute: true,
          }),
          zone('a'),
          zone('b'),
          zone('c'),
        ],
        size: fixed(100, 20),
      },
      viewport,
    );

    expect(layout.a.w).toBe(33);
    expect(layout.b).toEqual({ x: 33, y: 0, w: 33, h: 20, z: 1 });
    expect(layout.c).toEqual({ x: 66, y: 0, w: 34, h: 20, z: 1 });
  });

  it('omits hidden zones and frees their tiled space', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['a', 'b', 'c'], {
            distribute: true,
          }),
          zone('a'),
          zone('b', { visible: false }),
          zone('c'),
        ],
        size: fixed(300, 90),
      },
      viewport,
    );

    expect(layout.b).toBeUndefined();
    expect(layout.a).toEqual({ x: 0, y: 0, w: 150, h: 90, z: 1 });
    expect(layout.c).toEqual({ x: 150, y: 0, w: 150, h: 90, z: 1 });
  });

  it('applies outer padding to zone rects and inner padding to children', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['child'], {
            padding: { outer: 10, inner: 20 },
            border: { width: 12 },
          }),
          zone('child', {
            padding: { outer: 5 },
            border: { width: 8 },
          }),
        ],
        size: fixed(400, 300),
      },
      viewport,
    );

    expect(layout).toEqual({
      root: { x: 10, y: 10, w: 380, h: 280, z: 0 },
      child: { x: 35, y: 35, w: 330, h: 230, z: 1 },
    });
  });

  it('places floating zones above tiled zones in dashboard order', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['base', 'first', 'second']),
          zone('base'),
          zone('first', {
            floating: true,
            x: 20,
            y: 30,
            w: 100,
            h: 120,
          }),
          zone('second', {
            floating: true,
            x: 200,
            y: 40,
            w: 50,
            h: 60,
          }),
        ],
        size: fixed(800, 600),
      },
      viewport,
    );

    expect(layout.root).toEqual({ x: 0, y: 0, w: 800, h: 600, z: 0 });
    expect(layout.base).toEqual({ x: 0, y: 0, w: 800, h: 600, z: 1 });
    expect(layout.first).toEqual({
      x: 20,
      y: 30,
      w: 100,
      h: 120,
      z: 1000,
    });
    expect(layout.second).toEqual({
      x: 200,
      y: 40,
      w: 50,
      h: 60,
      z: 1001,
    });
  });

  it('scales automatic floating coordinates as proportions', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'vertical', []),
          zone('floating', {
            floating: true,
            x: 25000,
            y: 50000,
            w: 50000,
            h: 50000,
          }),
        ],
        size: { mode: 'automatic' },
      },
      { w: 200, h: 100 },
    );

    expect(layout.root).toEqual({ x: 0, y: 0, w: 200, h: 100, z: 0 });
    expect(layout.floating).toEqual({
      x: 50,
      y: 50,
      w: 100,
      h: 50,
      z: 1000,
    });
  });

  it('lays out nested containers and assigns depth-based z values', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'horizontal', ['left', 'right']),
          container('left', 'vertical', ['top', 'bottom']),
          zone('right'),
          zone('top'),
          zone('bottom'),
        ],
        size: fixed(400, 200),
      },
      viewport,
    );

    expect(layout).toEqual({
      root: { x: 0, y: 0, w: 400, h: 200, z: 0 },
      left: { x: 0, y: 0, w: 200, h: 200, z: 1 },
      right: { x: 200, y: 0, w: 200, h: 200, z: 1 },
      top: { x: 0, y: 0, w: 200, h: 100, z: 2 },
      bottom: { x: 0, y: 100, w: 200, h: 100, z: 2 },
    });
  });

  it('terminates safely when container references form a cycle', () => {
    const layout = computeLayout2(
      {
        zones: [
          container('root', 'vertical', ['a']),
          container('a', 'vertical', ['root', 'b']),
          zone('b'),
        ],
        size: fixed(200, 100),
      },
      viewport,
    );

    expect(layout).toEqual({
      root: { x: 0, y: 0, w: 200, h: 100, z: 0 },
      a: { x: 0, y: 0, w: 200, h: 100, z: 1 },
      b: { x: 0, y: 0, w: 200, h: 100, z: 2 },
    });
  });
});

describe('visibility helpers', () => {
  it('hides explicitly hidden zones and all of their descendants', () => {
    const zones = [
      container('root', 'vertical', ['branch', 'other']),
      container('branch', 'vertical', ['leaf']),
      zone('leaf'),
      zone('other'),
    ];

    expect(visibleZones(zones, new Set(['branch']))).toEqual(
      new Set(['root', 'other']),
    );

    const invisibleBranch: Zone2[] = zones.map((item): Zone2 =>
      item.id === 'branch' ? { ...item, visible: false } : item,
    );
    expect(visibleZones(invisibleBranch, new Set())).toEqual(
      new Set(['root', 'other']),
    );
  });

  it('toggles ids without mutating the input set', () => {
    const original = new Set(['a']);
    const added = toggleHidden(original, 'b');

    expect(added).not.toBe(original);
    expect(added).toEqual(new Set(['a', 'b']));
    expect(original).toEqual(new Set(['a']));

    const removed = toggleHidden(added, 'a');
    expect(removed).toEqual(new Set(['b']));
    expect(added).toEqual(new Set(['a', 'b']));
  });
});
