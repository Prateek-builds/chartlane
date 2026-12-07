// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workbook } from '../../types';
import { serverApi } from '../serverApi';
import { RenderPage } from './RenderPage';

vi.mock('../serverApi', () => ({
  serverApi: {
    getContent: vi.fn(),
  },
}));

vi.mock('../../api', () => ({
  setServerWorkbookId: vi.fn(),
}));

vi.mock('../../components/Canvas', () => ({
  Canvas: ({ sheetName }: { sheetName: string }) => (
    <div data-testid={`canvas-${sheetName}`} data-sheet-name={sheetName} />
  ),
}));

vi.mock('../../store', () => {
  const state: Record<string, unknown> = {
    workbook: null,
    activeTab: '',
  };

  state.setWorkbook = vi.fn((workbook: unknown) => {
    state.workbook = workbook;
  });

  const useStore = vi.fn(
    (selector?: (current: Record<string, unknown>) => unknown) =>
      typeof selector === 'function' ? selector(state) : state,
  );

  Object.assign(useStore, {
    getState: vi.fn(() => state),
    setState: vi.fn(
      (
        update:
          | Record<string, unknown>
          | ((current: Record<string, unknown>) => Record<string, unknown>),
      ) => {
        const partial = typeof update === 'function' ? update(state) : update;
        Object.assign(state, partial);
      },
    ),
  });

  return { useStore };
});

vi.mock('../components/Toast', () => ({
  useToast: vi.fn(() => null),
}));

const getContent = vi.mocked(serverApi.getContent);
const originalInnerWidth = window.innerWidth;
const sheetNames = ['A', 'B', 'C', 'D'];

function workbookWithNestedDashboard(): Workbook {
  const leaf = (id: string, sheetName: string) => ({
    id, type: 'sheet', sheet: sheetName, x: 0, y: 0, w: 100, h: 100, floating: false,
  });
  const box = (id: string, direction: string, children: string[]) => ({
    id, type: 'container', direction, x: 0, y: 0, w: 0, h: 0, floating: false, children,
  });
  return {
    sheets: { A: {}, B: {}, C: {}, D: {} },
    parameters: [],
    dashboards: {
      Overview: {
        root: 'root',
        size: { mode: 'fixed', w: 1000, h: 700 },
        actions: [],
        zones: [
          box('root', 'vertical', ['top-row', 'bottom-row']),
          box('top-row', 'horizontal', ['sheet-a', 'sheet-b']),
          box('bottom-row', 'horizontal', ['sheet-c', 'sheet-d']),
          leaf('sheet-a', 'A'), leaf('sheet-b', 'B'), leaf('sheet-c', 'C'), leaf('sheet-d', 'D'),
        ],
      },
    },
  } as unknown as Workbook;
}

function setWindowInnerWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
}

function sheetZones(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-zone-id][data-zone-type="sheet"]',
    ),
  );
}

function groupSizes(values: string[]): number[] {
  return Array.from(new Set(values), (value) =>
    values.filter((candidate) => candidate === value).length,
  ).sort((a, b) => a - b);
}

async function renderDashboardAtWidth(width: number): Promise<HTMLElement> {
  setWindowInnerWidth(width);
  getContent.mockResolvedValue(workbookWithNestedDashboard());

  render(<RenderPage workbookId={7} view="Overview" />);

  const root = screen.getByTestId('render-root');
  await waitFor(() =>
    expect(root).toHaveAttribute('data-render-ready', 'true'),
  );
  await waitFor(() => expect(sheetZones(root)).toHaveLength(4));

  // Also notify components that subscribe to viewport changes. Components that
  // read innerWidth during render already have the requested width.
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });

  expect(root).not.toHaveAttribute('data-render-error');
  return root;
}

beforeEach(() => {
  vi.clearAllMocks();
  getContent.mockReset();
});

afterEach(() => {
  cleanup();
  setWindowInnerWidth(originalInnerWidth);
});

describe('RenderPage published dashboards', () => {
  it('positions a fixed nested 2x2 dashboard without editor chrome', async () => {
    const root = await renderDashboardAtWidth(1200);
    const zones = sheetZones(root);

    expect(zones).toHaveLength(4);
    for (const zone of zones) {
      expect(zone.style.position).toBe('absolute');
      expect(zone.style.left).not.toBe('');
      expect(zone.style.top).not.toBe('');
    }

    for (const sheetName of sheetNames) {
      expect(screen.getByTestId(`canvas-${sheetName}`)).toBeInTheDocument();
    }

    const lefts = zones.map((zone) => zone.style.left);
    const tops = zones.map((zone) => zone.style.top);

    // Two columns and two rows: each left and each top is shared by two zones.
    expect(groupSizes(lefts)).toEqual([2, 2]);
    expect(groupSizes(tops)).toEqual([2, 2]);
    expect(document.querySelector('.srv-render-dashboard')).toBeNull();
  });

  it('stacks sheet zones in one column at phone width without a phone layout', async () => {
    const root = await renderDashboardAtWidth(400);

    await waitFor(() => {
      const zones = sheetZones(root);
      expect(zones).toHaveLength(4);

      const lefts = zones.map((zone) => zone.style.left);
      expect(lefts[0]).not.toBe('');
      expect(new Set(lefts).size).toBe(1);

      const tops = zones.map((zone) => Number.parseFloat(zone.style.top));
      expect(tops.every(Number.isFinite)).toBe(true);

      for (let index = 1; index < tops.length; index += 1) {
        expect(tops[index]).toBeGreaterThan(tops[index - 1]);
      }
    });
  });
});
