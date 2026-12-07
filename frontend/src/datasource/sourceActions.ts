// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { Calc, Datasource, Parameter, Workbook } from '../types';

/** What Copy Data Source puts on the clipboard: the entry, its calculations and the parameters. */
export interface SourceClip {
  entry: Datasource;
  calcs: Calc[];
  parameters: Parameter[];
}

function uniqueId(workbook: Workbook, base: string): string {
  const taken = new Set(workbook.datasources.map((d) => d.id));
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}_${n}`;
  return id;
}

function uniqueName(workbook: Workbook, base: string): string {
  const taken = new Set(workbook.datasources.map((d) => d.name));
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
  return name;
}

/** The store source a copy reads from (a duplicate of a duplicate still points at the original). */
function sourceOf(entry: Datasource): string | undefined {
  if (entry.published || entry.model || (entry.kind && entry.kind !== 'extract')) return entry.source;
  return entry.source ?? entry.id;
}

export function copySource(workbook: Workbook, id: string): SourceClip | null {
  const entry = workbook.datasources.find((d) => d.id === id);
  if (!entry) return null;
  return {
    entry: structuredClone(entry),
    calcs: structuredClone(workbook.calcs.filter((c) => c.datasource === id)),
    parameters: structuredClone(workbook.parameters),
  };
}

/** Adds the clipped source as "<name> (copy)": fields, calculations and any parameters the workbook lacks. */
export function pasteSource(workbook: Workbook, clip: SourceClip): { workbook: Workbook; id: string } {
  const next = structuredClone(workbook);
  const original = clip.entry;
  const id = uniqueId(next, `${original.id}_copy`);
  const copy: Datasource = structuredClone(original);
  copy.id = id;
  copy.name = uniqueName(next, `${original.name} (copy)`);
  const source = sourceOf(original);
  if (source) copy.source = source;
  next.datasources.push(copy);
  for (const calc of clip.calcs) next.calcs.push({ ...structuredClone(calc), datasource: id });
  for (const parameter of clip.parameters) {
    if (!next.parameters.some((p) => p.name === parameter.name)) next.parameters.push(structuredClone(parameter));
  }
  return { workbook: next, id };
}

export function duplicateSource(workbook: Workbook, id: string): { workbook: Workbook; id: string } | null {
  const clip = copySource(workbook, id);
  return clip ? pasteSource(workbook, clip) : null;
}

/** Sheets that use `from` read `to`; fields are matched by name, so the calculations of `from` that `to` lacks move over. */
export function replaceSource(workbook: Workbook, from: string, to: string): Workbook {
  const next = structuredClone(workbook);
  for (const sheet of Object.values(next.sheets)) {
    if (sheet.datasource === from) sheet.datasource = to;
  }
  const have = new Set(next.calcs.filter((c) => c.datasource === to).map((c) => c.name));
  for (const calc of next.calcs.filter((c) => c.datasource === from)) {
    if (!have.has(calc.name)) next.calcs.push({ ...calc, datasource: to });
  }
  return next;
}

/** Closing removes the source and its calculations; sheets that used it move to another source. */
export function closeSource(workbook: Workbook, id: string): Workbook | null {
  const others = workbook.datasources.filter((d) => d.id !== id);
  if (others.length === 0) return null;
  const next = structuredClone(workbook);
  next.datasources = others;
  next.calcs = next.calcs.filter((c) => c.datasource !== id);
  for (const sheet of Object.values(next.sheets)) {
    if (sheet.datasource === id) sheet.datasource = others[0].id;
  }
  return next;
}
