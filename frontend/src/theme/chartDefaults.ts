// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  categorical,
  ramp,
  DEFAULT_MARK_COLOR,
  NULL_COLOR,
  DEFAULT_SEQUENTIAL,
  DEFAULT_DIVERGING,
} from './palettes';
import { TOKENS } from './tokens';

export const NULL_MARK_COLOR = NULL_COLOR;
export const zeroLineColor = TOKENS['zero-line'];

export function tableauVegaConfig(
  opts: { palette?: string; sequential?: string; diverging?: string } = {},
): Record<string, unknown> {
  return {
    background: '#ffffff',
    font: TOKENS['font-chart'],
    view: {
      stroke: 'transparent',
      strokeWidth: 0,
    },
    scale: {
      bandPaddingInner: 0.2,
      bandPaddingOuter: 0.1,
    },
    title: {
      font: TOKENS['font-title'],
      fontSize: 20,
      fontWeight: 'normal',
      color: TOKENS['text-strong'],
      anchor: 'start',
      offset: 8,
      subtitleFont: TOKENS['font-chart'],
      subtitleFontSize: 12,
      subtitleColor: TOKENS['text-muted'],
    },
    axis: {
      labelFont: TOKENS['font-chart'],
      labelFontSize: 12,
      labelColor: TOKENS['text-muted'],
      titleFont: TOKENS['font-medium'],
      titleFontSize: 12,
      titleFontWeight: 500,
      titleColor: TOKENS['text-strong'],
      titlePadding: 8,
      labelPadding: 4,
      grid: true,
      gridColor: TOKENS['grid-line'],
      gridWidth: 1,
      domain: false,
      domainColor: TOKENS['border-rule'],
      ticks: false,
      tickColor: TOKENS['zero-line'],
      tickSize: 4,
    },
    axisX: {
      grid: false,
    },
    axisY: {
      grid: true,
    },
    axisBand: {
      grid: false,
      ticks: false,
      domain: true,
      domainColor: TOKENS['border-rule'],
      labelColor: TOKENS['text-muted'],
    },
    legend: {
      labelFont: TOKENS['font-chart'],
      labelFontSize: 12,
      labelColor: TOKENS['text-strong'],
      titleFont: TOKENS['font-medium'],
      titleFontSize: 12,
      titleFontWeight: 500,
      titleColor: TOKENS['text-strong'],
      symbolType: 'square',
      symbolSize: 100,
      rowPadding: 2,
      padding: 4,
      orient: 'right',
    },
    range: {
      category: categorical(opts.palette),
      ramp: ramp(opts.sequential ?? DEFAULT_SEQUENTIAL, 5),
      diverging: ramp(opts.diverging ?? DEFAULT_DIVERGING, 5),
      ordinal: ramp(opts.sequential ?? DEFAULT_SEQUENTIAL, 5),
    },
    mark: {
      color: DEFAULT_MARK_COLOR,
    },
    bar: {
      fill: DEFAULT_MARK_COLOR,
      cornerRadius: 0,
      binSpacing: 1,
    },
    line: {
      stroke: DEFAULT_MARK_COLOR,
      strokeWidth: 2,
      strokeJoin: 'round',
    },
    point: {
      filled: true,
      fill: DEFAULT_MARK_COLOR,
      size: 80,
      strokeWidth: 0,
    },
    circle: {
      fill: DEFAULT_MARK_COLOR,
      size: 80,
      strokeWidth: 0,
    },
    square: {
      fill: DEFAULT_MARK_COLOR,
      size: 80,
      strokeWidth: 0,
    },
    area: {
      fill: DEFAULT_MARK_COLOR,
      line: false,
    },
    text: {
      font: TOKENS['font-chart'],
      fontSize: 12,
      color: TOKENS['text-strong'],
    },
    rule: {
      stroke: TOKENS['zero-line'],
      strokeWidth: 1,
    },
    tick: {
      color: DEFAULT_MARK_COLOR,
    },
    arc: {
      stroke: '#ffffff',
      strokeWidth: 1,
    },
  };
}
