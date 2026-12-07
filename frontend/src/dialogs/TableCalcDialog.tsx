// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { ComputeUsing, TableCalc, TableCalcType } from '../types';
import './dialogs.css';

const TYPE_OPTIONS: Array<{ value: TableCalcType; label: string }> = [
  { value: 'running_total', label: 'Running Total' },
  { value: 'difference', label: 'Difference' },
  { value: 'percent_difference', label: 'Percent Difference' },
  { value: 'percent_of_total', label: 'Percent of Total' },
  { value: 'rank', label: 'Rank' },
  { value: 'percentile', label: 'Percentile' },
  { value: 'moving_average', label: 'Moving Average' },
  { value: 'index', label: 'Index' },
  { value: 'yoy_growth', label: 'Year Over Year Growth' },
  { value: 'compound_growth', label: 'Compound Growth Rate' },
  { value: 'ytd_total', label: 'Year To Date Total' },
];

const COMPUTE_OPTIONS: Array<{ value: ComputeUsing; label: string }> = [
  { value: 'table_across', label: 'Table (across)' },
  { value: 'table_down', label: 'Table (down)' },
  { value: 'table_across_then_down', label: 'Table (across then down)' },
  { value: 'pane_down', label: 'Pane (down)' },
  { value: 'pane_across', label: 'Pane (across)' },
  { value: 'cell', label: 'Cell' },
  { value: 'fields', label: 'Specific Dimensions' },
];

const RELATIVE_TYPES: TableCalcType[] = [
  'difference',
  'percent_difference',
  'yoy_growth',
];

function windowValue(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : fallback;
}

export function TableCalcDialog({
  pillLabel,
  value,
  dimensions,
  onSave,
  onClose,
}: {
  pillLabel: string;
  value: TableCalc;
  dimensions: string[];
  onSave: (v: TableCalc) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TableCalc>(() => ({
    ...value,
    fields: value.fields ? [...value.fields] : [],
    window: value.window ? { ...value.window } : null,
  }));

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const toggleDimension = (dimension: string, checked: boolean) => {
    setDraft((current) => {
      const selected = new Set(current.fields ?? []);
      if (checked) selected.add(dimension);
      else selected.delete(dimension);
      return {
        ...current,
        fields: dimensions.filter((item) => selected.has(item)),
      };
    });
  };

  const updateWindow = (key: 'prev' | 'next', raw: string) => {
    const parsed = raw === '' ? 0 : Number(raw);
    setDraft((current) => {
      const window = {
        prev: current.window?.prev ?? 2,
        next: current.window?.next ?? 0,
      };
      window[key] = parsed;
      return { ...current, window };
    });
  };

  const save = () => {
    const result: TableCalc = {
      type: draft.type,
      computeUsing: draft.computeUsing,
    };

    if (draft.agg != null) result.agg = draft.agg;
    if (draft.sortBy != null) result.sortBy = draft.sortBy;
    if (draft.computeUsing === 'fields') {
      result.fields = [...(draft.fields ?? [])];
    }
    if (RELATIVE_TYPES.includes(draft.type)) {
      result.relativeTo = draft.relativeTo ?? 'previous';
    }
    if (draft.type === 'moving_average') {
      result.window = {
        prev: windowValue(draft.window?.prev ?? 2, 2),
        next: windowValue(draft.window?.next ?? 0, 0),
      };
    }
    if (draft.type === 'rank') {
      result.rankType = draft.rankType ?? 'competition';
      result.direction = draft.direction ?? 'desc';
    }
    if (draft.atLevel) result.atLevel = draft.atLevel;
    if (draft.restartEvery) result.restartEvery = draft.restartEvery;

    onSave(result);
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-calc-dialog-title"
      >
        <div className="td-head">
          <h2 id="table-calc-dialog-title">Table Calculation [{pillLabel}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="tc-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <div className="td-row">
            <label className="td-label" htmlFor="tc-type">Calculation type</label>
            <select
              id="tc-type"
              className="td-input"
              data-testid="tc-type"
              value={draft.type}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  type: event.target.value as TableCalcType,
                }))
              }
            >
              {TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="tc-compute">Compute using</label>
            <select
              id="tc-compute"
              className="td-input"
              data-testid="tc-compute"
              value={draft.computeUsing}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  computeUsing: event.target.value as ComputeUsing,
                }))
              }
            >
              {COMPUTE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>

          {draft.computeUsing === 'fields' && (
            <div className="td-row">
              <span className="td-label">Specific dimensions</span>
              <div>
                {dimensions.map((dimension) => (
                  <label className="td-label" key={dimension}>
                    <input
                      type="checkbox"
                      data-testid={`tc-dim-${dimension}`}
                      checked={(draft.fields ?? []).includes(dimension)}
                      onChange={(event) =>
                        toggleDimension(dimension, event.target.checked)
                      }
                    />
                    {dimension}
                  </label>
                ))}
                {dimensions.length === 0 && (
                  <div className="td-muted">No dimensions available.</div>
                )}
              </div>
            </div>
          )}

          <div className="td-row">
            <label className="td-label" htmlFor="tc-level">At the level</label>
            <select
              id="tc-level"
              className="td-input"
              data-testid="tc-level"
              value={draft.atLevel ?? ''}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  atLevel: event.target.value || null,
                }))
              }
            >
              <option value="">Deepest</option>
              {dimensions.map((dimension) => (
                <option key={dimension} value={dimension}>{dimension}</option>
              ))}
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="tc-restart">Restarting every</label>
            <select
              id="tc-restart"
              className="td-input"
              data-testid="tc-restart"
              value={draft.restartEvery ?? ''}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  restartEvery: event.target.value || null,
                }))
              }
            >
              <option value="">None</option>
              {dimensions.map((dimension) => (
                <option key={dimension} value={dimension}>{dimension}</option>
              ))}
            </select>
          </div>

          {RELATIVE_TYPES.includes(draft.type) && (
            <div className="td-row">
              <label className="td-label" htmlFor="tc-relative">Relative to</label>
              <select
                id="tc-relative"
                className="td-input"
                data-testid="tc-relative"
                value={draft.relativeTo ?? 'previous'}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    relativeTo: event.target.value as 'previous' | 'next' | 'first' | 'last',
                  }))
                }
              >
                <option value="previous">Previous</option>
                <option value="next">Next</option>
                <option value="first">First</option>
                <option value="last">Last</option>
              </select>
            </div>
          )}

          {draft.type === 'moving_average' && (
            <div className="td-row">
              <span className="td-label">Moving average window</span>
              <label className="td-label" htmlFor="tc-prev">Previous values</label>
              <input
                id="tc-prev"
                className="td-input"
                data-testid="tc-prev"
                type="number"
                min={0}
                step={1}
                value={draft.window?.prev ?? 2}
                onChange={(event) => updateWindow('prev', event.target.value)}
              />
              <label className="td-label" htmlFor="tc-next">Next values</label>
              <input
                id="tc-next"
                className="td-input"
                data-testid="tc-next"
                type="number"
                min={0}
                step={1}
                value={draft.window?.next ?? 0}
                onChange={(event) => updateWindow('next', event.target.value)}
              />
            </div>
          )}

          {draft.type === 'rank' && (
            <>
              <div className="td-row">
                <label className="td-label" htmlFor="tc-rank-type">Rank type</label>
                <select
                  id="tc-rank-type"
                  className="td-input"
                  data-testid="tc-rank-type"
                  value={draft.rankType ?? 'competition'}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      rankType: event.target.value as 'competition' | 'dense' | 'unique',
                    }))
                  }
                >
                  <option value="competition">Competition</option>
                  <option value="dense">Dense</option>
                  <option value="unique">Unique</option>
                </select>
              </div>
              <div className="td-row">
                <label className="td-label" htmlFor="tc-direction">Direction</label>
                <select
                  id="tc-direction"
                  className="td-input"
                  data-testid="tc-direction"
                  value={draft.direction ?? 'desc'}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      direction: event.target.value as 'asc' | 'desc',
                    }))
                  }
                >
                  <option value="asc">Ascending</option>
                  <option value="desc">Descending</option>
                </select>
              </div>
            </>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="tc-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="tc-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
