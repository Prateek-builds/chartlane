// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { useStore } from '../store';
import type { Filter, Pill } from '../types';
import { combinedGroupFormula, keepOnlyTargets, tupleFilter } from '../viz/tuples';
import { fetchFullData, formatCell } from './viewData';
import type { MarkTuple } from '../viz/tuples';

export interface MarkSelection {
  field: string;
  values: string[];
  /** Every dimension of the selected marks (two or more dimensions on the view). */
  tuples?: MarkTuple[];
  x: number;
  y: number;
}

/**
 * The command bar Tableau pins to a selected mark: Keep Only and Exclude add a
 * filter on the marks' dimension (hidden until Show Filter), Clear drops the
 * selection.
 */
export function MarkCommands({
  selection,
  onDone,
  sheetName,
  viewer = false,
}: {
  selection: MarkSelection;
  onDone: () => void;
  /** The sheet the marks belong to (a dashboard's sheet is not the active tab); defaults to the active tab. */
  sheetName?: string;
  /** The server viewer: no Create Set (viewers do not edit the workbook's sets). */
  viewer?: boolean;
}) {
  const addFilter = useStore((state) => state.addFilter);
  const [data, setData] = useState<{ columns: { name: string }[]; rows: unknown[][]; error?: string } | null>(null);

  const datasourceId = () => {
    const state = useStore.getState();
    return state.workbook.sheets[sheetName ?? state.activeTab]?.datasource ?? '';
  };
  // Keep Only / Exclude go to the sheet the marks were clicked on; on a dashboard that is not the active tab.
  const addFilterToSheet = (pill: Pill, filter: Filter) => {
    const state = useStore.getState();
    if (sheetName === undefined || sheetName === state.activeTab) {
      addFilter(pill, filter);
      return;
    }
    const sheet = state.workbook.sheets[sheetName];
    if (!sheet) return;
    useStore.setState({
      workbook: { ...state.workbook, sheets: { ...state.workbook.sheets, [sheetName]: { ...sheet, filters: [...sheet.filters, filter] } } },
    });
  };
  const uniqueName = (base: string, taken: string[]) => {
    let name = base;
    let n = 2;
    while (taken.some((t) => t.toLowerCase() === name.toLowerCase())) name = `${base} ${n++}`;
    return name;
  };
  const combined = (kind: 'set' | 'group') => {
    const tuples = selection.tuples ?? [];
    const ds = datasourceId();
    const names = Object.keys(tuples[0] ?? {});
    const source = useStore.getState().workbook.datasources.find((d) => d.id === ds);
    if (kind === 'set') {
      // A real combined-field set: it lists in the Sets section and can be edited or combined.
      const name = uniqueName(`${names.join(', ')} Set`, (source?.sets ?? []).map((x) => x.name));
      useStore.getState().upsertSet(ds, {
        name,
        fields: names,
        tuples: tuples.map((tuple) => names.map((field) => tuple[field] ?? null)),
        exclude: false,
      });
      onDone();
      return;
    }
    const taken = useStore.getState().workbook.calcs.filter((calc) => calc.datasource === ds).map((calc) => calc.name);
    const name = uniqueName(`${names.join(', ')} (group)`, taken);
    useStore.getState().addCalc({
      datasource: ds,
      name,
      formula: combinedGroupFormula(tuples),
    });
    onDone();
  };
  const createSet = () => {
    if (selection.tuples?.length) return combined('set');
    const ds = datasourceId();
    const source = useStore.getState().workbook.datasources.find((d) => d.id === ds);
    const name = uniqueName(`${selection.field} Set`, (source?.sets ?? []).map((x) => x.name));
    useStore.getState().upsertSet(ds, { name, field: selection.field, members: selection.values, exclude: false });
    onDone();
  };
  const groupMembers = () => {
    if (selection.tuples?.length) return combined('group');
    const ds = datasourceId();
    const source = useStore.getState().workbook.datasources.find((d) => d.id === ds);
    const name = uniqueName(`${selection.field} (group)`, (source?.groups ?? []).map((x) => x.name));
    useStore.getState().upsertGroup(ds, { name, field: selection.field, members: { [selection.values.join(', ')]: selection.values }, includeOther: false });
    onDone();
  };
  const viewData = async () => {
    setData({ columns: [], rows: [] });
    try {
      setData(await fetchFullData(selection, sheetName));
    } catch (error) {
      setData({ columns: [], rows: [], error: (error as Error).message });
    }
  };

  const apply = (exclude: boolean) => {
    // Marks of several dimensions use the engine's tuples filter (exactly those combinations).
    const exact = tupleFilter(selection, exclude);
    if (exact) {
      addFilterToSheet(exact.field, exact);
      onDone();
      return;
    }
    const targets = exclude ? [{ field: selection.field, values: selection.values }] : keepOnlyTargets(selection);
    for (const target of targets) {
      const pill: Pill = {
        field: target.field,
        agg: 'NONE',
        discrete: true,
        date: null,
        tableCalc: null,
        alias: null,
      };
      const filter: Filter = {
        field: pill,
        kind: 'categorical',
        context: false,
        values: target.values,
        exclude,
        show: false,
      };
      addFilterToSheet(pill, filter);
    }
    onDone();
  };

  const left = Math.min(selection.x + 8, Math.max(8, window.innerWidth - 260));
  const top = Math.min(selection.y + 8, Math.max(8, window.innerHeight - 40));

  return (
    <div
      className="mark-commands"
      data-testid="mark-commands"
      role="toolbar"
      aria-label="Mark commands"
      style={{
        position: 'fixed',
        left,
        top,
        zIndex: 1000,
        display: 'flex',
        gap: 2,
        padding: 2,
        background: '#ffffff',
        border: '1px solid #bebebe',
        borderRadius: 2,
        boxShadow: '0 2px 6px rgba(0,0,0,.25)',
        fontSize: 12,
      }}
    >
      {[
        { label: 'Keep Only', run: () => apply(false) },
        { label: 'Exclude', run: () => apply(true) },
        ...(viewer ? [] : [{ label: 'Create Set', run: createSet }]),
        { label: 'Group Members', run: groupMembers },
        { label: 'View Data', run: () => void viewData() },
        { label: 'Clear', run: onDone },
      ].map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={item.run}
          style={{
            height: 22,
            padding: '0 8px',
            color: '#333333',
            cursor: 'pointer',
            background: '#fafafa',
            border: '1px solid #d4d4d4',
            borderRadius: 2,
          }}
        >
          {item.label}
        </button>
      ))}
      {data && (
        <div className="td-overlay" data-testid="mark-data-overlay" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000 }}>
          <div role="dialog" aria-label="View Data" style={{ background: '#fff', padding: 12, maxWidth: 820, maxHeight: '70vh', overflow: 'auto', boxShadow: '0 4px 16px rgba(0,0,0,.3)' }}>
            <strong>View Data: Full Data</strong>
            {data.error ? <p role="alert">{data.error}</p> : (
              <table data-testid="mark-data-table" style={{ borderCollapse: 'collapse', fontSize: 12, marginTop: 8 }}>
                <thead><tr>{data.columns.map((c) => <th key={c.name} style={{ textAlign: 'left', padding: '2px 8px', borderBottom: '1px solid #ccc' }}>{c.name}</th>)}</tr></thead>
                <tbody>{data.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} style={{ padding: '2px 8px' }}>{formatCell(cell)}</td>)}</tr>)}</tbody>
              </table>
            )}
            <div style={{ marginTop: 8, textAlign: 'right' }}>
              <button type="button" data-testid="mark-data-close" onClick={() => { setData(null); onDone(); }}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
