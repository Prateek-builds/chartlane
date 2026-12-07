// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import { Canvas } from '../components/Canvas';
import type { Filter } from '../types';

const TOOLTIP_OFFSET = 12;
const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 200;
const SHOW_DELAY_MS = 150;

export function tooltipFilters(dims: Record<string, unknown>): Filter[] {
  const filters: Filter[] = [];

  for (const [field, value] of Object.entries(dims)) {
    if (value === null || value === undefined) continue;

    filters.push({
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
      values: [String(value)],
      exclude: false,
      show: false,
    });
  }

  return filters;
}

function positionAlongAxis(
  pointer: number,
  size: number,
  viewportSize: number,
): number {
  const afterPointer = pointer + TOOLTIP_OFFSET;
  const position =
    afterPointer + size > viewportSize
      ? pointer - size - TOOLTIP_OFFSET
      : afterPointer;

  // Flipping can still place the card outside a small viewport. Clamp whenever
  // possible so that the card remains visible without changing its dimensions.
  const maximum = Math.max(0, viewportSize - size);
  return Math.min(Math.max(0, position), maximum);
}

export interface VizTooltipProps {
  sheet: string;
  dims: Record<string, unknown>;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export function VizTooltip({
  sheet,
  dims,
  x,
  y,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
}: VizTooltipProps) {
  const viewportWidth =
    typeof window === 'undefined' ? Number.POSITIVE_INFINITY : window.innerWidth;
  const viewportHeight =
    typeof window === 'undefined' ? Number.POSITIVE_INFINITY : window.innerHeight;

  const left = positionAlongAxis(x, width, viewportWidth);
  const top = positionAlongAxis(y, height, viewportHeight);

  return (
    <div
      data-testid="viz-tooltip"
      role="tooltip"
      style={{
        position: 'fixed',
        left,
        top,
        width,
        height,
        pointerEvents: 'none',
        overflow: 'hidden',
        boxSizing: 'border-box',
        background: '#ffffff',
        border: '1px solid #d4d4d8',
        borderRadius: 4,
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.18)',
        zIndex: 1000,
      }}
    >
      <Canvas sheetName={sheet} extraFilters={tooltipFilters(dims)} />
    </div>
  );
}

export interface VizTooltipState {
  sheet: string;
  dims: Record<string, unknown>;
  x: number;
  y: number;
}

export function useVizTooltip(): {
  state: VizTooltipState | null;
  show: (
    sheet: string,
    dims: Record<string, unknown>,
    x: number,
    y: number,
  ) => void;
  hide: () => void;
} {
  const [state, setState] = useState<VizTooltipState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const show = useCallback(
    (sheet: string, dims: Record<string, unknown>, x: number, y: number) => {
      cancelPending();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setState({ sheet, dims, x, y });
      }, SHOW_DELAY_MS);
    },
    [cancelPending],
  );

  const hide = useCallback(() => {
    cancelPending();
    setState(null);
  }, [cancelPending]);

  useEffect(() => cancelPending, [cancelPending]);

  return { state, show, hide };
}
