// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it, vi } from 'vitest';
import {
  attachInteractions,
  headerField,
  hitAt,
  sceneHits,
} from './markInteract';
import type { SceneView } from './markInteract';
import type { QueryResult } from '../types';

const b = (x1: number, y1: number, x2: number, y2: number) => ({ x1, y1, x2, y2 });

function fakeView(): SceneView {
  const leaf = (role: string, items: object[]) => ({ marktype: 'rect', role, items });
  return {
    origin: () => [10, 20],
    scenegraph: () => ({
      root: {
        marktype: 'group',
        role: 'frame',
        items: [
          {
            x: 0,
            y: 0,
            items: [
              leaf('mark', [
                { datum: { c0: 'A' }, bounds: b(0, 0, 30, 100) },
                { datum: { c0: 'B' }, bounds: b(40, 50, 70, 100) },
              ]),
              leaf('axis-label', [
                { datum: { value: 'A', label: 'A' }, bounds: b(0, 110, 30, 124) },
                { datum: { value: 0, label: '0' }, bounds: b(-20, 0, -4, 10) },
              ]),
              leaf('legend-label', [
                { datum: { value: 'East' }, bounds: b(200, 0, 240, 14) },
              ]),
              {
                marktype: 'group',
                role: 'column-header',
                items: [
                  { x: 100, y: 0, items: [leaf('title-text', [{ text: 'West', bounds: b(0, -20, 40, -6) }])] },
                ],
              },
            ],
          },
        ],
      },
    }),
  };
}

function svgIn(host: HTMLElement): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '400');
  svg.getBoundingClientRect = () => ({ left: 100, top: 100, width: 400, height: 300 }) as DOMRect;
  host.appendChild(svg);
  return svg;
}

const result = {
  columns: [
    { key: 'c0', field: 'Category', role: 'dimension', shelf: 'columns' },
    { key: 'c1', field: 'Region', role: 'dimension', shelf: 'rows' },
  ],
  rows: [['A', 'East'], ['B', 'West']],
} as unknown as QueryResult;

describe('markInteract', () => {
  it('places marks, discrete header labels, legend entries and facet headers in client pixels', () => {
    const host = document.createElement('div');
    const hits = sceneHits(fakeView(), svgIn(host));
    expect(hits.map((hit) => hit.kind + ':' + (hit.label ?? ''))).toEqual([
      'mark:',
      'mark:',
      'header:A', // the numeric axis label is not a header
      'legend:East',
      'header:West',
    ]);
    // origin (10,20) + svg offset (100,100)
    expect(hits[0].rect).toEqual(b(110, 120, 140, 220));
    expect(hitAt(hits, 120, 150)?.datum).toEqual({ c0: 'A' });
    expect(hits[4].rect.x1).toBe(210);
  });

  it('finds the dimension a header label belongs to', () => {
    expect(headerField('West', result)).toBe('Region');
    expect(headerField('A', result)).toBe('Category');
    expect(headerField('Nope', result)).toBeNull();
  });

  it('drag on empty space selects the marks under the rectangle', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    svgIn(host);
    const onBand = vi.fn();
    const detach = attachInteractions(host, fakeView(), { onBand, onLegend: vi.fn(), onHeader: vi.fn() });
    const fire = (target: EventTarget, type: string, x: number, y: number, extra = {}) =>
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, ...extra }));
    fire(host, 'mousedown', 105, 105); // empty corner
    fire(window, 'mousemove', 130, 160);
    expect(document.querySelector('[data-testid=rubber-band]')).not.toBeNull();
    fire(window, 'mouseup', 130, 160, { ctrlKey: true });
    expect(document.querySelector('[data-testid=rubber-band]')).toBeNull();
    expect(onBand).toHaveBeenCalledTimes(1);
    const [marks, additive] = onBand.mock.calls[0];
    expect(marks.map((m: { datum: object }) => m.datum)).toEqual([{ c0: 'A' }]);
    expect(additive).toBe(true);
    detach();
    host.remove();
  });

  it('a drag that starts on a mark is not a rubber band', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    svgIn(host);
    const onBand = vi.fn();
    attachInteractions(host, fakeView(), { onBand, onLegend: vi.fn(), onHeader: vi.fn() });
    host.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 120, clientY: 150, button: 0 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 250 }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 200, clientY: 250 }));
    expect(onBand).not.toHaveBeenCalled();
    host.remove();
  });

  it('clicking a legend entry or a header label is reported, and not passed on to the chart', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    svgIn(host);
    const onLegend = vi.fn();
    const onHeader = vi.fn();
    const inner = vi.fn();
    host.addEventListener('click', inner); // bubble phase, like Vega's own listener
    attachInteractions(host, fakeView(), { onBand: vi.fn(), onLegend, onHeader });
    const click = (x: number, y: number, extra = {}) =>
      host.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, ...extra }));
    click(320, 125); // legend East: x 100+10+200..240 → 310..350, y 120..134
    expect(onLegend).toHaveBeenCalledWith('East', false);
    click(120, 237, { metaKey: true }); // axis label A
    expect(onHeader).toHaveBeenCalledWith("A", true, {});
    expect(inner).not.toHaveBeenCalled();
    click(120, 150); // a mark: left to Vega
    expect(inner).toHaveBeenCalledTimes(1);
    host.remove();
  });
});

import { headerList } from './markInteract';
import type { Hit } from './markInteract';

describe('headerList', () => {
  const header = (label: string, x1: number, y1: number, x2: number, y2: number): Hit =>
    ({ kind: 'header', datum: null, label, rect: { x1, y1, x2, y2 }, context: {} });
  it('lists a column of row labels top to bottom and a row of column labels left to right', () => {
    const hits = [header('B', 0, 100, 40, 110), header('A', 5, 10, 40, 20), header('C', 0, 200, 40, 210), header('X', 100, 300, 130, 310), header('Y', 200, 300, 230, 310)];
    expect(headerList(hits, hits[0]).map((h) => h.label)).toEqual(['A', 'B', 'C']);
    expect(headerList(hits, hits[4]).map((h) => h.label)).toEqual(['X', 'Y']);
  });
});

import { headerPanes } from './markInteract';

describe('headerPanes', () => {
  const header = (label: string, y1: number, pane: string): Hit =>
    ({ kind: 'header', datum: null, label, rect: { x1: 0, y1, x2: 40, y2: y1 + 10 }, context: { c2: pane } });
  it('groups the aligned labels by pane, each top to bottom', () => {
    const hits = [header('B', 120, 'East'), header('A', 10, 'West'), header('C', 20, 'West'), header('A', 110, 'East')];
    expect(headerPanes(hits, hits[0])).toEqual([
      { context: { c2: 'East' }, labels: ['A', 'B'] },
      { context: { c2: 'West' }, labels: ['A', 'C'] },
    ]);
  });
});
