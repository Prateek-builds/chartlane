// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Zone2, ZoneType2 } from './spec2';

export const OBJECT_PALETTE: { type: ZoneType2; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'image', label: 'Image' },
  { type: 'web', label: 'Web Page' },
  { type: 'button', label: 'Navigation' },
  { type: 'download', label: 'Download' },
  { type: 'extension', label: 'Extension' },
  { type: 'blank', label: 'Blank' },
  { type: 'filter', label: 'Filter' },
  { type: 'parameter', label: 'Parameter' },
  { type: 'legend', label: 'Legend' },
  { type: 'container', label: 'Container' },
];

function objectDefaults(type: ZoneType2): Partial<Zone2> {
  switch (type) {
    case 'button':
      return { label: 'Button' };
    case 'download':
      return { label: 'Download' };
    case 'extension':
      return { label: 'Extension' };
    case 'container':
      return { direction: 'vertical', children: [] };
    case 'text':
      return { text: '' };
    default:
      return {};
  }
}

export function newObjectZone(
  type: ZoneType2,
  id: string,
  extra: Partial<Zone2> = {},
): Zone2 {
  const base: Zone2 = {
    id,
    type,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    floating: false,
  };

  return {
    ...base,
    ...objectDefaults(type),
    ...extra,
  };
}
