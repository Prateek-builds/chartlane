// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  DashAction,
  DashboardSpec,
  Zone,
  ZoneType,
} from '../types';

export type SizeMode = 'fixed' | 'range' | 'automatic';

export interface DashboardSize2 {
  mode: SizeMode;
  w?: number;
  h?: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
}

export type ZoneType2 =
  | ZoneType
  | 'web'
  | 'button'
  | 'download'
  | 'extension'
  | 'unsupported';

export interface Padding {
  outer?: number;
  inner?: number;
}

export interface Border {
  color?: string;
  width?: number;
  style?: 'solid' | 'dashed' | 'dotted';
  sides?: ('top' | 'right' | 'bottom' | 'left')[];
}

export interface Zone2 extends Omit<Zone, 'type'> {
  type: ZoneType2;
  url?: string;
  target?: {
    sheet?: string;
    dashboard?: string;
    url?: string;
  };
  toggles?: string;
  /** Defaults to true when omitted. */
  visible?: boolean;
  padding?: Padding;
  border?: Border;
  background?: string | null;
  fit?: 'fit' | 'fit_width' | 'fit_height' | 'entire' | 'standard';
  showTitle?: boolean;
  showCaption?: boolean;
  src?: string;
  raw?: string;
  label?: string;
  weight?: number;
  useAsFilter?: boolean;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  alt?: string;
  tooltip?: string;
  format?: "image" | "pdf" | "crosstab" | "data";
  color?: string;
  align?: "left" | "center" | "right";
  runs?: TextRun[];
  order?: number;
  /** Whether a container distributes its children evenly. */
  distribute?: boolean;
  title?: string;
}

export type DeviceName = 'phone' | 'tablet' | 'desktop';

export interface DeviceLayout {
  device: DeviceName;
  root?: string;
  zones: Zone2[];
  size?: DashboardSize2;
}

export type ActionType2 =
  | 'filter'
  | 'highlight'
  | 'url'
  | 'goto_sheet'
  | 'set'
  | 'parameter';

export interface DashAction2 extends Omit<DashAction, 'type'> {
  name?: string;
  type: ActionType2;
  source: string[];
  targets: string[];
  on: 'select' | 'hover' | 'menu';
  fields?: string[] | null;
  clear?: 'show_all' | 'keep' | 'exclude' | null;
  url?: string | null;
  targetMode?: 'tab' | 'popup';
  param?: string;
  set?: string;
  raw?: string;
}

export interface DashboardSpec2
  extends Omit<DashboardSpec, 'size' | 'zones' | 'actions'> {
  root?: string;
  size: DashboardSize2;
  zones: Zone2[];
  actions: DashAction2[];
  deviceLayouts?: DeviceLayout[];
}

/**
 * Views a v0.1 dashboard through the v0.2 schema without converting its zones
 * or actions. Unknown v0.2 properties already present at runtime are retained.
 */
export function asDashboard2(d: DashboardSpec): DashboardSpec2 {
  const spec = d as unknown as DashboardSpec2;

  return {
    ...spec,
    size: {
      ...(spec.size ?? { w: 1200, h: 800 }),
      mode: d.size?.mode ?? 'automatic',
    },
    zones: spec.zones ?? [],
    actions: spec.actions ?? [],
  };
}

/** One formatted piece of a text zone (mixed formatting). */
export interface TextRun {
  text: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  alt?: string;
  tooltip?: string;
  format?: "image" | "pdf" | "crosstab" | "data";
  color?: string;
}
