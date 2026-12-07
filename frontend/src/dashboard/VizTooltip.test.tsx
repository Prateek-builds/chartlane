// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Filter } from '../types';
import { tooltipFilters, useVizTooltip, VizTooltip } from './VizTooltip';

vi.mock('../components/Canvas', () => ({
  Canvas: ({
    sheetName,
    extraFilters,
  }: {
    sheetName: string;
    extraFilters: unknown;
  }) => (
    <div data-testid="canvas" data-filters={JSON.stringify(extraFilters)}>
      {sheetName}
    </div>
  ),
}));

const originalViewport = {
  width: window.innerWidth,
  height: window.innerHeight,
};

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
}

function expectedFilter(field: string, value: string): Filter {
  return {
    field: {
      field,
      agg: 'NONE',
      discrete: true,
      date: null,
      tableCalc: null,
      alias: null,
    },
    kind: 'categorical',
    context: false,
    values: [value],
    exclude: false,
    show: false,
  };
}

afterEach(() => {
  cleanup();
  setViewport(originalViewport.width, originalViewport.height);
  vi.useRealTimers();
});

describe('tooltipFilters', () => {
  it('creates a categorical inclusion filter for every non-null dimension', () => {
    const filters = tooltipFilters({
      Region: 'West',
      Units: 0,
      Approved: false,
      Empty: null,
      Missing: undefined,
    });

    expect(filters).toEqual([
      expectedFilter('Region', 'West'),
      expectedFilter('Units', '0'),
      expectedFilter('Approved', 'false'),
    ]);
  });

  it('returns an empty array when there are no usable dimensions', () => {
    expect(tooltipFilters({ Empty: null, Missing: undefined })).toEqual([]);
  });
});

describe('VizTooltip', () => {
  it('renders the filtered sheet in a fixed, non-interactive card', () => {
    setViewport(800, 600);
    const dims = { Region: 'West' };

    render(<VizTooltip sheet="Sales" dims={dims} x={100} y={150} />);

    const tooltip = screen.getByTestId('viz-tooltip');
    expect(tooltip.getAttribute('role')).toBe('tooltip');
    expect(tooltip.style.position).toBe('fixed');
    expect(tooltip.style.pointerEvents).toBe('none');
    expect(tooltip.style.width).toBe('320px');
    expect(tooltip.style.height).toBe('200px');
    expect(tooltip.style.left).toBe('112px');
    expect(tooltip.style.top).toBe('162px');

    const canvas = screen.getByTestId('canvas');
    expect(canvas.textContent).toBe('Sales');
    expect(JSON.parse(canvas.getAttribute('data-filters') ?? '[]')).toEqual(
      tooltipFilters(dims),
    );
  });

  it('flips to the left and top when the card would overflow the viewport', () => {
    setViewport(800, 600);

    render(
      <VizTooltip
        sheet="Sales"
        dims={{}}
        x={700}
        y={500}
        width={200}
        height={100}
      />,
    );

    const tooltip = screen.getByTestId('viz-tooltip');
    expect(tooltip.style.left).toBe('488px');
    expect(tooltip.style.top).toBe('388px');
    expect(tooltip.style.width).toBe('200px');
    expect(tooltip.style.height).toBe('100px');
  });

  it('clamps a flipped card to the viewport when necessary', () => {
    setViewport(180, 140);

    render(
      <VizTooltip
        sheet="Sales"
        dims={{}}
        x={105}
        y={95}
        width={100}
        height={80}
      />,
    );

    const tooltip = screen.getByTestId('viz-tooltip');
    expect(tooltip.style.left).toBe('0px');
    expect(tooltip.style.top).toBe('3px');
  });
});

describe('useVizTooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('shows the tooltip after 150 ms and hides a visible tooltip', () => {
    const { result } = renderHook(() => useVizTooltip());
    const dims = { Region: 'West' };

    act(() => {
      result.current.show('Sales', dims, 40, 50);
    });
    expect(result.current.state).toBeNull();

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(result.current.state).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.state).toEqual({
      sheet: 'Sales',
      dims,
      x: 40,
      y: 50,
    });

    act(() => {
      result.current.hide();
    });
    expect(result.current.state).toBeNull();
  });

  it('cancels a pending show when hide is called', () => {
    const { result } = renderHook(() => useVizTooltip());

    act(() => {
      result.current.show('Sales', { Region: 'West' }, 40, 50);
      vi.advanceTimersByTime(100);
      result.current.hide();
    });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.state).toBeNull();
  });

  it('replaces an earlier pending show and restarts the delay', () => {
    const { result } = renderHook(() => useVizTooltip());

    act(() => {
      result.current.show('First', { Region: 'East' }, 10, 20);
      vi.advanceTimersByTime(100);
      result.current.show('Second', { Region: 'West' }, 30, 40);
      vi.advanceTimersByTime(50);
    });
    expect(result.current.state).toBeNull();

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current.state).toEqual({
      sheet: 'Second',
      dims: { Region: 'West' },
      x: 30,
      y: 40,
    });
  });
});
