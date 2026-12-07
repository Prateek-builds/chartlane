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
const originalInnerHeight = window.innerHeight;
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

function setWindowInnerHeight(height: number): void {
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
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

async function renderDashboardAtSize(
  width: number,
  height: number,
): Promise<HTMLElement> {
  setWindowInnerWidth(width);
  setWindowInnerHeight(height);
  getContent.mockResolvedValue(workbookWithNestedDashboard());

  render(<RenderPage workbookId={7} view="Overview" />);

  const root = screen.getByTestId('render-root');
  await waitFor(() =>
    expect(root).toHaveAttribute('data-render-ready', 'true'),
  );
  await waitFor(() => expect(sheetZones(root)).toHaveLength(4));

  // Notify components that subscribe to viewport changes. Components that read
  // the viewport dimensions during render already have the requested size.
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
  setWindowInnerHeight(originalInnerHeight);
});

describe('RenderPage published dashboards at a narrow desktop viewport', () => {
  it('scales the fixed desktop 2x2 layout instead of using tablet or phone layout', async () => {
    const root = await renderDashboardAtSize(736, 592);

    await waitFor(() => {
      const zones = sheetZones(root);
      expect(zones).toHaveLength(4);

      for (const zone of zones) {
        expect(zone.style.position).toBe('absolute');
        expect(zone.style.left).not.toBe('');
        expect(zone.style.top).not.toBe('');
      }

      const lefts = zones.map((zone) => zone.style.left);
      const tops = zones.map((zone) => zone.style.top);

      expect(new Set(lefts).size).toBe(2);
      expect(new Set(tops).size).toBe(2);
      expect(groupSizes(lefts)).toEqual([2, 2]);
      expect(groupSizes(tops)).toEqual([2, 2]);

      const stage = screen.getByTestId('dash-stage');
      expect(stage.style.transform).toContain('scale(');

      const scaleMatch = stage.style.transform.match(
        /scale\(\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/i,
      );
      expect(scaleMatch).not.toBeNull();

      const scale = Number.parseFloat(scaleMatch?.[1] ?? '');
      expect(Number.isFinite(scale)).toBe(true);
      expect(scale).toBeGreaterThan(0);
      expect(scale).toBeLessThan(1);
    });

    for (const sheetName of sheetNames) {
      expect(screen.getByTestId(`canvas-${sheetName}`)).toBeInTheDocument();
    }

    expect(screen.queryByText('Automatic phone layout')).toBeNull();
  });
});
