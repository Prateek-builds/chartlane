// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { DashAction, DashboardSpec, Filter } from '../types';
import { applyAction } from './layout';
import type { ActionResult } from './layout';
import type { DashAction2 } from './spec2';
import type { MarkTuple } from '../viz/tuples';

export interface Selection {
  sheet: string;
  field: string;
  values: string[];
  /** Every dimension of the selected marks (two or more dimensions on the view). */
  tuples?: MarkTuple[];
}

export interface Effects {
  filters: Record<string, Filter[]>;
  highlights: Record<string, string[]>;
  highlightTuples: Record<string, MarkTuple[]>;
}

export type NavEffect =
  | { kind: 'goto'; sheet: string; mode: 'tab' | 'popup' }
  | { kind: 'url'; url: string; mode: 'tab' | 'popup' };

function mergeResult(effects: Effects, result: ActionResult): void {
  for (const [sheet, filters] of Object.entries(result.filters)) {
    effects.filters[sheet] = [
      ...(effects.filters[sheet] ?? []),
      ...filters,
    ];
  }

  for (const [sheet, values] of Object.entries(result.highlights)) {
    effects.highlights[sheet] = [...values];
    delete effects.highlightTuples[sheet];
  }
  for (const [sheet, tuples] of Object.entries(result.highlightTuples ?? {})) {
    effects.highlightTuples[sheet] = tuples;
  }
}

export function computeEffects(
  dash: { actions: DashAction2[] },
  selections: Record<string, Selection>,
  trigger: 'select' | 'hover' | 'menu' = 'select',
): Effects {
  const effects: Effects = { filters: {}, highlights: {}, highlightTuples: {} };

  for (const action of dash.actions) {
    if (
      action.on !== trigger ||
      (action.type !== 'filter' && action.type !== 'highlight')
    ) {
      continue;
    }

    for (const selection of Object.values(selections)) {
      if (!action.source.includes(selection.sheet)) continue;
      if (
        action.fields != null &&
        action.fields.length > 0 &&
        !action.fields.includes(selection.field) &&
        !(selection.tuples ?? []).some((tuple) =>
          Object.keys(tuple).some((field) => action.fields!.includes(field)),
        )
      ) {
        continue;
      }

      const result = applyAction(
        dash as unknown as DashboardSpec,
        action as unknown as DashAction,
        {
          sheet: selection.sheet,
          field: selection.field,
          values: [...selection.values],
          tuples: selection.tuples,
        },
      );
      mergeResult(effects, result);
    }
  }

  return effects;
}

export function nextSelections(
  prev: Record<string, Selection>,
  sel: Selection,
  dash: { actions: DashAction2[] },
): Record<string, Selection> {
  const relevant = dash.actions.filter(
    (action) =>
      action.on === 'select' && action.source.includes(sel.sheet),
  );
  const keepPrevious =
    sel.values.length === 0 &&
    relevant.length > 0 &&
    relevant.every((action) => action.clear === 'keep');

  const next = { ...prev };
  if (keepPrevious) return next;

  if (sel.values.length === 0) {
    delete next[sel.sheet];
  } else {
    next[sel.sheet] = {
      sheet: sel.sheet,
      field: sel.field,
      values: [...sel.values],
      ...(sel.tuples ? { tuples: sel.tuples } : {}),
    };
  }

  return next;
}

export function navEffects(
  dash: { actions: DashAction2[] },
  sel: Selection,
  trigger: 'select' | 'hover' | 'menu' = 'select',
): NavEffect[] {
  if (sel.values.length === 0) return [];

  const effects: NavEffect[] = [];
  const encodedValue = encodeURIComponent(sel.values[0] ?? '');

  for (const action of dash.actions) {
    if (action.on !== trigger || !action.source.includes(sel.sheet)) {
      continue;
    }

    const mode = action.targetMode ?? 'tab';

    if (action.type === 'goto_sheet') {
      const sheet = action.targets[0];
      if (sheet) effects.push({ kind: 'goto', sheet, mode });
      continue;
    }

    if (action.type !== 'url' || !action.url) continue;

    const knownFields = new Set([
      sel.field,
      ...(action.fields ?? []),
    ]);
    const url = action.url.replace(
      /<([^>]+)>/g,
      (_token, field: string) => {
        // Every dimension of the mark can fill a <Field> placeholder.
        const fromTuple = sel.tuples?.find((tuple) => tuple[field] !== undefined)?.[field];
        if (fromTuple !== undefined) return encodeURIComponent(fromTuple);
        return knownFields.has(field) ? encodedValue : '';
      },
    );

    if (/^(?:https?|mailto):/i.test(url)) {
      effects.push({ kind: 'url', url, mode });
    }
  }

  return effects;
}
