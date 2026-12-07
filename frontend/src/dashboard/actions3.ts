// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Selection } from './actions2';
import type { DashAction2 } from './spec2';

export type ParamEffect = { param: string; value: string | null };

export type SetEffect = { set: string; members: string[] };

type Trigger = 'select' | 'hover' | 'menu';

function clearsOnEmpty(action: DashAction2): boolean {
  return (
    action.clear === 'show_all' ||
    action.clear === null ||
    action.clear === undefined
  );
}

export function paramEffects(
  dash: { actions: DashAction2[] },
  sel: Selection,
  trigger: Trigger = 'select',
): ParamEffect[] {
  const effects: ParamEffect[] = [];

  for (const action of dash.actions) {
    if (
      action.type !== 'parameter' ||
      !action.param ||
      action.on !== trigger ||
      !action.source.includes(sel.sheet)
    ) {
      continue;
    }

    // Tableau maps the parameter from the named source field only.
    if (
      sel.values.length > 0 &&
      action.fields &&
      action.fields.length > 0 &&
      sel.field &&
      !action.fields.includes(sel.field)
    ) {
      continue;
    }

    if (sel.values.length > 0) {
      effects.push({
        param: action.param,
        value: sel.values[0] ?? '',
      });
      continue;
    }

    if (clearsOnEmpty(action)) {
      effects.push({ param: action.param, value: null });
    }
  }

  return effects;
}

export function setEffects(
  dash: { actions: DashAction2[] },
  sel: Selection,
  trigger: Trigger = 'select',
): SetEffect[] {
  const effects: SetEffect[] = [];

  for (const action of dash.actions) {
    if (
      action.type !== 'set' ||
      !action.set ||
      action.on !== trigger ||
      !action.source.includes(sel.sheet)
    ) {
      continue;
    }

    if (sel.values.length > 0) {
      effects.push({
        set: action.set,
        members: Array.from(new Set(sel.values)),
      });
      continue;
    }

    if (clearsOnEmpty(action)) {
      effects.push({ set: action.set, members: [] });
    }
  }

  return effects;
}

export function applySetMembers<
  T extends {
    sets?: {
      name: string;
      field: string;
      members: string[];
      exclude?: boolean;
    }[];
  }
>(datasources: T[], effects: SetEffect[]): T[] {
  const replacements = new Map<string, string[]>();
  for (const effect of effects) {
    replacements.set(effect.set, [...effect.members]);
  }

  return datasources.map((datasource) => {
    const sets = datasource.sets;
    if (!sets || !sets.some((set) => replacements.has(set.name))) {
      return datasource;
    }

    const nextSets = sets.map((set) => {
      const members = replacements.get(set.name);
      if (members === undefined) return set;

      return {
        ...set,
        members: [...members],
      };
    });

    return {
      ...datasource,
      sets: nextSets,
    } as T;
  });
}
