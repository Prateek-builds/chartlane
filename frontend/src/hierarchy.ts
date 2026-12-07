// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { DatePart, Pill, SheetSpec } from './types';

type DrillShelf = 'rows' | 'columns';

interface Hierarchy {
  name: string;
  levels: readonly string[];
}

interface HierarchyMatch {
  levels: readonly string[];
  levelIndex: number;
}

type DrillTarget =
  | { kind: 'hierarchy'; field: string }
  | { kind: 'date'; part: DatePart }
  | { kind: 'step'; part: DatePart };

const DATE_LEVELS: readonly DatePart[] = ['year', 'quarter', 'month', 'day'];

function pillAt(
  sheet: SheetSpec,
  shelf: DrillShelf,
  index: number,
): Pill | null {
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }
  return sheet[shelf][index] ?? null;
}

function findHierarchy(
  pill: Pill,
  hierarchies: readonly Hierarchy[],
): HierarchyMatch | null {
  for (const hierarchy of hierarchies) {
    const levelIndex = hierarchy.levels.indexOf(pill.field);
    if (levelIndex !== -1) {
      return { levels: hierarchy.levels, levelIndex };
    }
  }
  return null;
}

function dateLevelIndex(pill: Pill): number {
  if (!pill.date) {
    return -1;
  }
  // Discrete date parts (blue pills) and continuous truncations (green).
  const okMode = pill.discrete
    ? pill.date.mode === 'part'
    : pill.date.mode === 'trunc';
  if (!okMode) {
    return -1;
  }
  return DATE_LEVELS.indexOf(pill.date.part);
}

/* A continuous date pill steps its own level instead of adding a pill. */
function isContinuousDate(pill: Pill): boolean {
  return !pill.discrete && pill.date?.mode === 'trunc';
}

function pillsOnSheet(sheet: SheetSpec): Pill[] {
  const pills: Pill[] = [
    ...sheet.rows,
    ...sheet.columns,
    ...sheet.measureValues,
  ];
  const { marks } = sheet;

  for (const pill of [marks.color, marks.size, marks.shape, marks.angle]) {
    if (pill) {
      pills.push(pill);
    }
  }

  pills.push(...marks.label, ...marks.detail, ...marks.tooltip);

  for (const filter of sheet.filters) {
    pills.push(filter.field);
  }

  return pills;
}

function hasHierarchyLevel(sheet: SheetSpec, field: string): boolean {
  return pillsOnSheet(sheet).some((pill) => pill.field === field);
}

function hasDateLevel(
  sheet: SheetSpec,
  field: string,
  part: DatePart,
): boolean {
  return pillsOnSheet(sheet).some(
    (pill) =>
      pill.field === field &&
      pill.discrete &&
      pill.date?.mode === 'part' &&
      pill.date.part === part,
  );
}

function drillTarget(
  sheet: SheetSpec,
  hierarchies: readonly Hierarchy[],
  shelf: DrillShelf,
  index: number,
): DrillTarget | null {
  const pill = pillAt(sheet, shelf, index);
  if (!pill) {
    return null;
  }
  if (isContinuousDate(pill)) {
    const level = dateLevelIndex(pill);
    const next = DATE_LEVELS[level + 1];
    return level === -1 || next === undefined
      ? null
      : { kind: 'step', part: next };
  }
  if (!pill.discrete) {
    return null;
  }

  const hierarchy = findHierarchy(pill, hierarchies);
  if (hierarchy) {
    const nextIndex = hierarchy.levelIndex + 1;
    if (nextIndex >= hierarchy.levels.length) {
      return null;
    }

    const nextField = hierarchy.levels[nextIndex];
    if (nextField === undefined || hasHierarchyLevel(sheet, nextField)) {
      return null;
    }

    return { kind: 'hierarchy', field: nextField };
  }

  const levelIndex = dateLevelIndex(pill);
  if (levelIndex === -1 || levelIndex >= DATE_LEVELS.length - 1) {
    return null;
  }

  const nextPart = DATE_LEVELS[levelIndex + 1];
  if (nextPart === undefined || hasDateLevel(sheet, pill.field, nextPart)) {
    return null;
  }

  return { kind: 'date', part: nextPart };
}

function dimensionPill(field: string): Pill {
  return {
    field,
    agg: 'NONE',
    discrete: true,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function datePartPill(field: string, part: DatePart): Pill {
  return {
    field,
    agg: 'NONE',
    discrete: true,
    date: { part, mode: 'part' },
    tableCalc: null,
    alias: null,
  };
}

function replaceShelf(
  sheet: SheetSpec,
  shelf: DrillShelf,
  pills: Pill[],
): SheetSpec {
  if (shelf === 'rows') {
    return { ...sheet, rows: pills };
  }
  return { ...sheet, columns: pills };
}

export function canDrillDown(
  sheet: SheetSpec,
  hierarchies: readonly Hierarchy[],
  shelf: DrillShelf,
  index: number,
): boolean {
  return drillTarget(sheet, hierarchies, shelf, index) !== null;
}

export function drillDown(
  sheet: SheetSpec,
  hierarchies: readonly Hierarchy[],
  shelf: DrillShelf,
  index: number,
): SheetSpec {
  const target = drillTarget(sheet, hierarchies, shelf, index);
  const source = pillAt(sheet, shelf, index);
  if (!target || !source) {
    return sheet;
  }

  if (target.kind === 'step') {
    const stepped = [...sheet[shelf]];
    stepped[index] = {
      ...source,
      date: { part: target.part, mode: 'trunc' },
    };
    return replaceShelf(sheet, shelf, stepped);
  }

  const inserted =
    target.kind === 'hierarchy'
      ? dimensionPill(target.field)
      : datePartPill(source.field, target.part);

  const pills = [...sheet[shelf]];
  pills.splice(index + 1, 0, inserted);
  return replaceShelf(sheet, shelf, pills);
}

export function drillUp(
  sheet: SheetSpec,
  hierarchies: readonly Hierarchy[],
  shelf: DrillShelf,
  index: number,
): SheetSpec {
  const source = pillAt(sheet, shelf, index);
  if (source && isContinuousDate(source)) {
    const level = dateLevelIndex(source);
    const previous = DATE_LEVELS[level - 1];
    if (level <= 0 || previous === undefined) {
      return sheet;
    }
    const stepped = [...sheet[shelf]];
    stepped[index] = {
      ...source,
      date: { part: previous, mode: 'trunc' },
    };
    return replaceShelf(sheet, shelf, stepped);
  }
  if (!source || !source.discrete) {
    return sheet;
  }

  const current = sheet[shelf];
  const hierarchy = findHierarchy(source, hierarchies);
  let remaining: Pill[];

  if (hierarchy) {
    const deeperLevels = new Set(
      hierarchy.levels.slice(hierarchy.levelIndex + 1),
    );
    if (deeperLevels.size === 0) {
      return sheet;
    }
    remaining = current.filter((pill) => !deeperLevels.has(pill.field));
  } else {
    const sourceLevel = dateLevelIndex(source);
    if (sourceLevel === -1) {
      return sheet;
    }

    remaining = current.filter((pill) => {
      if (pill.field !== source.field) {
        return true;
      }
      const level = dateLevelIndex(pill);
      return level === -1 || level <= sourceLevel;
    });
  }

  if (remaining.length === current.length) {
    // Nothing deeper to collapse: a drilled-down pill (it has a shallower
    // sibling of the same hierarchy on the shelf) removes its own level.
    const hasShallower = hierarchy
      ? current.some(
          (pill, i) =>
            i !== index &&
            hierarchy.levels.indexOf(pill.field) !== -1 &&
            hierarchy.levels.indexOf(pill.field) < hierarchy.levelIndex,
        )
      : current.some(
          (pill, i) =>
            i !== index &&
            pill.field === source.field &&
            dateLevelIndex(pill) !== -1 &&
            dateLevelIndex(pill) < dateLevelIndex(source),
        );
    if (!hasShallower) {
      return sheet;
    }
    return replaceShelf(
      sheet,
      shelf,
      current.filter((_, i) => i !== index),
    );
  }

  return replaceShelf(sheet, shelf, remaining);
}
