// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { QueryResult, SheetSpec } from '../types';

type Spec = Record<string, any>;

const PAGE_FIELD = '__page';

function isSpec(value: unknown): value is Spec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(value: Spec, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/**
 * Visit standalone mark units and units nested in layers, facets, repeats,
 * and concatenations. The layer parent distinguishes auxiliary data-owning
 * layers from standalone units, whose own data is their primary dataset.
 */
function forEachUnit(
  spec: Spec,
  fn: (unit: Spec, layerParent: Spec | undefined) => void,
): void {
  const visited = new Set<Spec>();

  const visit = (node: unknown, layerParent: Spec | undefined): void => {
    if (!isSpec(node) || visited.has(node)) return;
    visited.add(node);

    if (hasOwn(node, 'mark')) {
      fn(node, layerParent);
      return;
    }

    if (Array.isArray(node.layer)) {
      for (const child of [...node.layer]) {
        visit(child, node);
      }
    }

    for (const key of ['spec', 'hconcat', 'vconcat', 'concat']) {
      const child = node[key];
      if (Array.isArray(child)) {
        for (const entry of [...child]) {
          visit(entry, undefined);
        }
      } else {
        visit(child, undefined);
      }
    }
  };

  visit(spec, undefined);
}

function pageDetail(): Spec {
  return { field: PAGE_FIELD, type: 'nominal' };
}

function pageOpacity(result: QueryResult): Spec {
  const scale: Spec = {};
  const values = result.pages?.values;

  // Preserve page order: the last member is the current page and therefore
  // receives the greatest opacity. String values also match rowsForPage's
  // string-typed __page column when the original page members are numeric.
  if (Array.isArray(values)) {
    scale.domain = values.map((value) => String(value));
  }
  scale.range = [0.25, 1];

  return {
    field: PAGE_FIELD,
    type: 'ordinal',
    scale,
    legend: null,
  };
}

export function applyPageSeries(
  spec: Spec,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const output = structuredClone(spec) as Spec;
  if (!result.columns.some((column) => column.key === PAGE_FIELD)) {
    return output;
  }

  const fade = sheet?.pagesUi?.history?.fade === true;

  forEachUnit(output, (unit, layerParent) => {
    // Reference and trend layers with their own data do not contain __page.
    // A standalone unit's data, or data on the parent layer spec, is the main
    // page-aware dataset and must not cause the unit to be skipped.
    if (layerParent && hasOwn(unit, 'data')) return;

    if (!isSpec(unit.encoding)) {
      unit.encoding = {};
    }
    const encoding = unit.encoding as Spec;
    const existingDetail = encoding.detail;

    if (existingDetail === undefined || existingDetail === null) {
      encoding.detail = pageDetail();
    } else if (Array.isArray(existingDetail)) {
      encoding.detail = [...existingDetail, pageDetail()];
    } else {
      encoding.detail = [existingDetail, pageDetail()];
    }

    if (fade) {
      encoding.opacity = pageOpacity(result);
    }
  });

  return output;
}
