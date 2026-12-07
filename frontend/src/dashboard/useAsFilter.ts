// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { DashAction2, Zone2 } from './spec2';

/**
 * Adds the implicit filter actions represented by sheet zones that have been
 * marked with useAsFilter. Existing actions and zones are left untouched.
 */
export function withUseAsFilter(dash: {
  zones: Zone2[];
  actions: DashAction2[];
}): DashAction2[] {
  const sheetNames = new Set<string>();

  for (const zone of dash.zones) {
    if (zone.type === 'sheet' && zone.sheet) {
      sheetNames.add(zone.sheet);
    }
  }

  const existingFilterSources = new Set<string>();
  for (const action of dash.actions) {
    if (
      action.type === 'filter' &&
      action.on === 'select' &&
      action.source.length === 1
    ) {
      const source = action.source[0];
      if (source !== undefined) {
        existingFilterSources.add(source);
      }
    }
  }

  const synthesized: DashAction2[] = [];
  const seenSources = new Set<string>();

  for (const zone of dash.zones) {
    const sheet = zone.sheet;

    if (
      zone.type !== 'sheet' ||
      zone.useAsFilter !== true ||
      zone.visible === false ||
      !sheet ||
      seenSources.has(sheet) ||
      existingFilterSources.has(sheet)
    ) {
      continue;
    }

    const targets = Array.from(sheetNames).filter((name) => name !== sheet);
    if (targets.length === 0) {
      continue;
    }

    seenSources.add(sheet);
    synthesized.push({
      name: `Use ${sheet} as filter`,
      type: 'filter',
      source: [sheet],
      targets,
      on: 'select',
      clear: 'show_all',
      fields: [],
    });
  }

  return [...dash.actions, ...synthesized];
}
