// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect } from 'react';
import {
  Copy,
  Eraser,
  Highlighter,
  Lock,
  Presentation,
  Tag,
} from 'lucide-react';
import { useStore } from '../store';
import { useUi } from '../uiStore';
import { useSheetQuery } from '../useSheetQuery';
import { emptySheet, pillLabel } from '../types';
import type { AxisSpec, Pill, SheetSpec } from '../types';

function button(
  testId: string,
  title: string,
  onClick: () => void,
  icon: React.ReactNode,
  pressed?: boolean,
  disabled?: boolean,
) {
  return (
    <button
      type="button"
      className={`chartlane-tool-button${pressed ? ' is-active' : ''}`}
      data-testid={testId}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  );
}

const isMeasurePill = (pill: Pill) => pill.agg !== 'NONE' && !pill.discrete;

/** Axis keys that carry a continuous measure (rows / columns). */
function measureAxes(sheet: SheetSpec): Array<{ key: 'rows' | 'columns'; pill: Pill }> {
  const out: Array<{ key: 'rows' | 'columns'; pill: Pill }> = [];
  const rows = sheet.rows.find(isMeasurePill);
  const columns = sheet.columns.find(isMeasurePill);
  if (rows) out.push({ key: 'rows', pill: rows });
  if (columns) out.push({ key: 'columns', pill: columns });
  return out;
}

/**
 * Daily-use toolbar buttons: Show Mark Labels, Highlight, Clear Sheet,
 * Duplicate Sheet, Fix Axes and Presentation Mode (F7).
 */
export function ToolbarExtras() {
  const sheet = useStore((state) => state.workbook.sheets[state.activeTab]);
  const activeTab = useStore((state) => state.activeTab);
  const replaceSheet = useStore((state) => state.replaceSheet);
  const duplicateSheet = useStore((state) => state.duplicateSheet);
  const { result } = useSheetQuery();
  const presentation = useUi((state) => state.presentation);
  const highlighterOpen = useUi((state) => state.highlighterOpen);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F7') {
        event.preventDefault();
        useUi.getState().togglePresentation();
      } else if (event.key === 'Escape' && useUi.getState().presentation) {
        useUi.getState().setPresentation(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const labelsOn = (sheet?.marks.label.length ?? 0) > 0;
  const axesFixed = Boolean(
    sheet?.axes && Object.values(sheet.axes).some((axis) => axis.range === 'fixed'),
  );

  const toggleLabels = () => {
    if (!sheet) return;
    const labelPills = labelsOn ? [] : [...sheet.rows, ...sheet.columns].filter(isMeasurePill);
    replaceSheet({
      ...sheet,
      marks: {
        ...sheet.marks,
        label: labelPills,
        labelOptions: { ...sheet.marks.labelOptions, show: !labelsOn },
      },
    });
  };

  const fixAxes = () => {
    if (!sheet) return;
    const axes: Record<string, AxisSpec> = { ...(sheet.axes ?? {}) };
    if (axesFixed) {
      for (const key of Object.keys(axes)) {
        if (axes[key].range === 'fixed') axes[key] = { ...axes[key], range: 'auto', min: null, max: null };
      }
    } else if (result) {
      for (const { key, pill } of measureAxes(sheet)) {
        const label = pillLabel(pill);
        const index = result.columns.findIndex((column) => column.name === label);
        if (index < 0) continue;
        const values = result.rows
          .map((row) => row[index])
          .filter((value): value is number => typeof value === 'number');
        if (values.length === 0) continue;
        axes[key] = {
          ...axes[key],
          range: 'fixed',
          min: Math.min(0, ...values),
          max: Math.max(...values),
        };
      }
    }
    replaceSheet({ ...sheet, axes });
  };

  return (
    <div className="chartlane-tool-group" aria-label="Sheet tools" data-testid="toolbar-extras">
      {button('tb-mark-labels', 'Show mark labels', toggleLabels, <Tag size={16} aria-hidden="true" />, labelsOn, !sheet)}
      {button('tb-highlight', 'Highlight', () => useUi.getState().toggleHighlighter(), <Highlighter size={16} aria-hidden="true" />, highlighterOpen, !sheet)}
      {button('tb-fix-axes', 'Fix axes', fixAxes, <Lock size={16} aria-hidden="true" />, axesFixed, !sheet)}
      {button('tb-clear-sheet', 'Clear sheet', () => sheet && replaceSheet({ ...emptySheet(sheet.datasource), title: sheet.title }), <Eraser size={16} aria-hidden="true" />, undefined, !sheet)}
      {button('tb-duplicate-sheet', 'Duplicate sheet', () => duplicateSheet(activeTab), <Copy size={16} aria-hidden="true" />, undefined, !sheet)}
      {button('tb-presentation', 'Presentation mode', () => useUi.getState().togglePresentation(), <Presentation size={16} aria-hidden="true" />, presentation)}
    </div>
  );
}

export default ToolbarExtras;
