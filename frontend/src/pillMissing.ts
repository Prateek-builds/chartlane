// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { CLUSTER_FIELD } from './cluster';
import { isRecordCountField } from './recordCount';
import type { Field, Pill, Workbook } from './types';

/**
 * True when a pill points at a field that no longer exists: not a column of its data source, not a calculation,
 * parameter, group, set or bin, and not one of the generated names. Tableau draws such a pill red with a "!".
 * Without the loaded field list nothing is reported (the list may still be on its way).
 */
export function isMissingField(
  pill: Pill,
  workbook: Workbook,
  datasourceId: string | undefined,
  fields: Record<string, Field[]>,
): boolean {
  const name = pill.field;
  if (!name || name.startsWith(':') || name === 'Measure Names' || name === 'Measure Values') return false;
  if (isRecordCountField(name) || name === CLUSTER_FIELD) return false;
  const known = datasourceId ? fields[datasourceId] : undefined;
  if (!known || !known.length) return false;
  if (known.some((field) => field.name === name)) return false;
  if (workbook.calcs.some((calc) => calc.name === name)) return false;
  if (workbook.parameters.some((parameter) => parameter.name === name)) return false;
  for (const source of workbook.datasources) {
    if (source.groups?.some((group) => group.name === name)) return false;
    if (source.sets?.some((set) => set.name === name)) return false;
    if (source.bins?.some((bin) => bin.name === name)) return false;
    if (source.fields?.[name]) return false;
    if (source.hierarchies?.some((hierarchy) => hierarchy.name === name)) return false;
  }
  return true;
}
