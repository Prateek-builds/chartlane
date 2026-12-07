// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { endDrag, startDrag } from '../dnd';
import { applyShowMe, availability, CHARTS, recommend } from '../showme';
import type { ChartKind } from '../showme';
import { useStore } from '../store';
import { emptySheet, pillFor } from '../types';
import type { Field, SheetSpec } from '../types';
import { runQueryCached } from '../api';
import './ShowMePanel.css';

const DRAWINGS: Record<ChartKind, ReactNode> = {
  text: (
    <>
      <rect x="4" y="5" width="24" height="22" rx="1" />
      <path d="M4 12h24M4 19h24M16 5v22" />
    </>
  ),
  heatmap: (
    <>
      <path d="M4 4h24v24H4ZM12 4v24M20 4v24M4 12h24M4 20h24" />
      <rect x="5" y="5" width="6" height="6" fill="currentColor" opacity=".25" stroke="none" />
      <rect x="13" y="13" width="6" height="6" fill="currentColor" opacity=".65" stroke="none" />
      <rect x="21" y="21" width="6" height="6" fill="currentColor" stroke="none" />
    </>
  ),
  highlight: (
    <>
      <rect x="4" y="4" width="24" height="24" />
      <path d="M4 12h24M4 20h24M12 4v24M20 4v24" />
      <rect x="12" y="12" width="8" height="8" fill="currentColor" opacity=".45" stroke="none" />
    </>
  ),
  bar: (
    <>
      <path d="M4 27h24" />
      <rect x="7" y="15" width="5" height="11" fill="currentColor" stroke="none" />
      <rect x="15" y="7" width="5" height="19" fill="currentColor" stroke="none" />
      <rect x="23" y="11" width="4" height="15" fill="currentColor" stroke="none" />
    </>
  ),
  'stacked-bar': (
    <>
      <path d="M4 27h24" />
      <rect x="8" y="17" width="6" height="10" fill="currentColor" stroke="none" />
      <rect x="8" y="9" width="6" height="8" fill="currentColor" opacity=".4" stroke="none" />
      <rect x="19" y="19" width="6" height="8" fill="currentColor" stroke="none" />
      <rect x="19" y="6" width="6" height="13" fill="currentColor" opacity=".4" stroke="none" />
    </>
  ),
  line: (
    <>
      <path d="M5 5v22h23" />
      <polyline points="7,22 12,16 17,18 22,9 27,12" />
    </>
  ),
  area: (
    <>
      <path d="M5 5v22h23" />
      <path d="M7 23L12 15L17 18L22 9L27 13V27H7Z" fill="currentColor" opacity=".25" stroke="none" />
      <polyline points="7,23 12,15 17,18 22,9 27,13" />
    </>
  ),
  scatter: (
    <>
      <path d="M5 5v22h23" />
      <circle cx="10" cy="21" r="2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
      <circle cx="20" cy="18" r="2" fill="currentColor" stroke="none" />
      <circle cx="25" cy="9" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  pie: (
    <>
      <circle cx="16" cy="16" r="11" />
      <path d="M16 16V5A11 11 0 0 1 26 12Z" fill="currentColor" opacity=".4" />
      <path d="M16 16L26 12" />
    </>
  ),
  gantt: (
    <>
      <path d="M5 5v22h23" />
      <path d="M8 10h11M13 16h14M8 22h17" strokeWidth="4" />
    </>
  ),
  bubble: (
    <>
      <circle cx="10" cy="19" r="5" fill="currentColor" opacity=".3" />
      <circle cx="21" cy="11" r="7" fill="currentColor" opacity=".45" />
      <circle cx="24" cy="24" r="3" fill="currentColor" opacity=".65" />
    </>
  ),
  'dual-line': (
    <>
      <path d="M5 5v22h23" />
      <polyline points="7,22 12,16 17,18 22,9 27,12" />
      <polyline points="7,15 12,20 17,12 22,17 27,8" opacity=".55" />
    </>
  ),
  histogram: (
    <>
      <path d="M4 27h25" />
      <rect x="6" y="19" width="4" height="8" fill="currentColor" stroke="none" />
      <rect x="10" y="11" width="4" height="16" fill="currentColor" stroke="none" />
      <rect x="14" y="6" width="4" height="21" fill="currentColor" stroke="none" />
      <rect x="18" y="13" width="4" height="14" fill="currentColor" stroke="none" />
      <rect x="22" y="21" width="4" height="6" fill="currentColor" stroke="none" />
    </>
  ),
  box: (
    <>
      <path d="M16 4v5M16 23v5M10 7h12M10 25h12" />
      <rect x="9" y="9" width="14" height="14" />
      <path d="M9 16h14" />
    </>
  ),
  map: (
    <>
      <path d="M5 7L12 4L20 7L27 4V25L20 28L12 25L5 28Z" />
      <path d="M12 4v21M20 7v21" />
    </>
  ),
  'filled-map': (
    <>
      <path d="M5 7L12 4L20 7L27 4V25L20 28L12 25L5 28Z" fill="currentColor" opacity=".25" />
      <path d="M12 4v21M20 7v21" />
    </>
  ),
  'side-by-side-bar': (
    <>
      <path d="M4 27h24" />
      <rect x="6" y="14" width="4" height="13" fill="currentColor" stroke="none" />
      <rect x="11" y="8" width="4" height="19" fill="currentColor" opacity=".45" stroke="none" />
      <rect x="18" y="18" width="4" height="9" fill="currentColor" stroke="none" />
      <rect x="23" y="11" width="4" height="16" fill="currentColor" opacity=".45" stroke="none" />
    </>
  ),
  treemap: (
    <>
      <rect x="4" y="4" width="24" height="24" />
      <path d="M4 16h14M18 4v24M18 18h10" />
      <rect x="5" y="5" width="12" height="10" fill="currentColor" opacity=".35" stroke="none" />
    </>
  ),
  circle: (
    <>
      <path d="M4 27h24M4 5v22" />
      <circle cx="10" cy="10" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="19" cy="17" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="24" cy="23" r="2.4" fill="currentColor" stroke="none" />
    </>
  ),
  'side-by-side-circle': (
    <>
      <path d="M4 27h24" />
      <circle cx="9" cy="17" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="14" cy="10" r="2.4" fill="currentColor" opacity=".5" stroke="none" />
      <circle cx="20" cy="21" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="25" cy="13" r="2.4" fill="currentColor" opacity=".5" stroke="none" />
    </>
  ),
  'discrete-line': (
    <>
      <path d="M5 5v22h23" />
      <polyline points="8,22 13,16 18,18 23,9" />
      <circle cx="8" cy="22" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="13" cy="16" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="18" cy="18" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="23" cy="9" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  'area-discrete': (
    <>
      <path d="M5 5v22h23" />
      <path d="M8 23L14 14L20 18L26 8V27H8Z" fill="currentColor" opacity=".3" stroke="none" />
      <polyline points="8,23 14,14 20,18 26,8" />
    </>
  ),
  'dual-combo': (
    <>
      <path d="M5 27h23" />
      <rect x="7" y="16" width="4" height="11" fill="currentColor" opacity=".4" stroke="none" />
      <rect x="14" y="11" width="4" height="16" fill="currentColor" opacity=".4" stroke="none" />
      <rect x="21" y="18" width="4" height="9" fill="currentColor" opacity=".4" stroke="none" />
      <polyline points="9,10 16,6 23,12" />
    </>
  ),
  bullet: (
    <>
      <rect x="4" y="9" width="24" height="5" fill="currentColor" opacity=".25" stroke="none" />
      <rect x="4" y="11" width="15" height="2" fill="currentColor" stroke="none" />
      <path d="M22 8v8" strokeWidth="2.4" />
      <rect x="4" y="19" width="24" height="5" fill="currentColor" opacity=".25" stroke="none" />
      <rect x="4" y="21" width="10" height="2" fill="currentColor" stroke="none" />
      <path d="M20 18v8" strokeWidth="2.4" />
    </>
  ),
};

function ChartIcon({ kind }: { kind: ChartKind }) {
  return (
    <svg
      className="showme-chart-icon"
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {DRAWINGS[kind]}
      </g>
    </svg>
  );
}

// One undoable step (setWorkbook is for loading a workbook and clears the history).
function replaceSheet(sheet: SheetSpec): void {
  useStore.getState().replaceSheet(sheet);
}

/** The nicest 1, 2 or 5 times a power of ten for a bin width that gives about ten bins. */
export function niceBinSize(min: number, max: number): number {
  const raw = (max - min) / 10;
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const m = raw / power;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * power;
}

async function ensureBin(datasource: string, field: string): Promise<string | null> {
  const state = useStore.getState();
  const source = state.workbook.datasources.find((d) => d.id === datasource);
  const existing = source?.bins?.find((b) => b.field === field);
  if (existing) return existing.name;
  const pill = (agg: 'MIN' | 'MAX') => ({ field, agg, discrete: false, date: null, tableCalc: null, alias: null }) as never;
  const result = await runQueryCached({
    workbook: { datasources: state.workbook.datasources, calcs: state.workbook.calcs, parameters: state.workbook.parameters },
    sheet: { ...emptySheet(datasource), rows: [pill('MIN'), pill('MAX')] },
    parameterValues: {},
  });
  const row = result.rows[0];
  const min = Number(row?.[0]);
  const max = Number(row?.[1]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  const name = `${field} (bin)`;
  useStore.getState().upsertBin(datasource, { name, field, size: niceBinSize(min, max) });
  return name;
}

export interface ShowMePanelProps {
  open: boolean;
  onClose: () => void;
}

export function ShowMePanel({ open, onClose }: ShowMePanelProps) {
  const state = useStore();
  const [hintKind, setHintKind] = useState<ChartKind | null>(null);

  if (!open) return null;

  const sheet = state.workbook.sheets[state.activeTab];
  if (!sheet) return null;

  const fieldsByName = new Map<string, Field>();
  for (const field of state.fields[sheet.datasource] ?? []) {
    fieldsByName.set(field.name, field);
  }

  const selectedNames =
    state.selectedFields.length > 0
      ? state.selectedFields
      : // Nothing picked in the data pane: recommend from what is on the view.
        [
          ...sheet.rows,
          ...sheet.columns,
          // Fields on the Marks card count too (after Highlight table every tile would otherwise be disabled).
          ...[sheet.marks.color, sheet.marks.size, sheet.marks.shape, sheet.marks.angle].filter((p): p is NonNullable<typeof p> => p != null),
          ...sheet.marks.label,
          ...sheet.marks.detail,
        ].map((pill) => pill.field).filter((name) => name !== ':Measure Names' && name !== ':Measure Values');
  const selected = [...new Set(selectedNames)]
    .map((name) => fieldsByName.get(name))
    .filter((field): field is Field => field !== undefined);
  const available = availability(selected);
  const recommendedKind = recommend(selected);
  const hint = CHARTS.find(
    (chart) => chart.kind === (hintKind ?? recommendedKind),
  )!;

  const choose = (kind: ChartKind) => {
    if (!available[kind]) return;
    const measure = selected.find((field) => field.role === 'measure');
    if (kind === 'histogram' && measure) {
      // A histogram needs a bin field: make one (or reuse it), then count the records in each bin.
      void ensureBin(sheet.datasource, measure.name).then(
        (binName) => replaceSheet(applyShowMe(sheet, kind, selected, { binName: binName ?? undefined })),
        () => replaceSheet(applyShowMe(sheet, kind, selected)),
      );
      onClose();
      return;
    }
    replaceSheet(applyShowMe(sheet, kind, selected));
    onClose();
  };

  return (
    <section
      className="showme-panel"
      data-testid="showme"
      role="dialog"
      aria-labelledby="showme-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="showme-header">
        <h2 id="showme-title">Chart Picker</h2>
        <button
          type="button"
          className="showme-close"
          aria-label="Close Chart Picker"
          onClick={onClose}
        >
          <X size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </header>

      <div className="showme-selection" role="group" aria-label="Selected fields">
        {selected.length === 0 ? (
          <span className="showme-empty">Select fields to see chart suggestions</span>
        ) : (
          selected.map((field) => (
            <span
              key={field.name}
              className={`showme-pill ${
                pillFor(field).discrete ? 'is-discrete' : 'is-continuous'
              }`}
              draggable
              onDragStart={(event) =>
                startDrag(event, { kind: 'field', field, source: 'data' })
              }
              onDragEnd={endDrag}
            >
              {field.name}
            </span>
          ))
        )}
      </div>

      <div className="showme-grid" role="group" aria-label="Chart types">
        {CHARTS.map((chart) => (
          <button
            key={chart.kind}
            type="button"
            data-testid={`showme-${chart.kind}`}
            className={`showme-tile${
              chart.kind === recommendedKind ? ' is-recommended' : ''
            }`}
            disabled={!available[chart.kind]}
            title={`${chart.label}: ${chart.needs}`}
            aria-describedby="showme-hint"
            onMouseEnter={() => setHintKind(chart.kind)}
            onFocus={() => setHintKind(chart.kind)}
            onClick={() => choose(chart.kind)}
          >
            <ChartIcon kind={chart.kind} />
            <span>{chart.label}</span>
          </button>
        ))}
      </div>

      <div id="showme-hint" className="showme-hint" aria-live="polite">
        <strong>{hint.label}:</strong> {hint.needs}
      </div>
    </section>
  );
}

export default ShowMePanel;
