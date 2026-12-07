// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { Pill, ReferenceLine } from '../types';
import './dialogs.css';

const FORMULAS = [
  'CONSTANT',
  'AVERAGE',
  'MEDIAN',
  'MIN',
  'MAX',
  'SUM',
  'PERCENTILE',
];

interface ReferenceLineDialogProps {
  measures: { label: string; pill: Pill }[];
  initial?: ReferenceLine;
  defaults?: Partial<ReferenceLine>;
  onSave: (line: ReferenceLine) => void;
  onDelete?: () => void;
  onClose: () => void;
}

function FormulaSelect({
  testId,
  value,
  onChange,
}: {
  testId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select
      id={testId}
      className="td-input"
      data-testid={testId}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {FORMULAS.map((formula) => (
        <option key={formula} value={formula}>
          {formula}
        </option>
      ))}
    </select>
  );
}

function createDraft(
  measures: ReferenceLineDialogProps['measures'],
  initial?: ReferenceLine,
  defaults?: Partial<ReferenceLine>,
): ReferenceLine {
  const source: Partial<ReferenceLine> = {
    ...(defaults ?? {}),
    ...(initial ?? {}),
  };

  return {
    id: source.id ?? `rl-${Date.now()}`,
    axis: source.axis ?? 'rows',
    kind: source.kind ?? 'line',
    scope: source.scope ?? 'table',
    formula: source.formula ?? 'AVERAGE',
    field:
      source.field === undefined
        ? measures[0]?.pill ?? null
        : source.field,
    constant: source.constant === undefined ? 0 : source.constant,
    label: source.label ?? 'value',
    labelText: source.labelText ?? '',
    format: source.format,
    lineStyle: source.lineStyle,
    color: source.color,
    thickness: source.thickness,
    fill: source.fill,
    recalculated: source.recalculated,
    tooltip: source.tooltip,
    from: {
      formula: source.from?.formula ?? 'MIN',
      constant: source.from?.constant ?? null,
    },
    to: {
      formula: source.to?.formula ?? 'MAX',
      constant: source.to?.constant ?? null,
    },
    percentiles: source.percentiles
      ? [...source.percentiles]
      : [25, 50, 75],
  };
}

function parseNumber(value: string): number | null {
  return value.trim() === '' ? null : Number(value);
}

function invalidConstant(value: number | null | undefined): boolean {
  return value == null || !Number.isFinite(value);
}

export function ReferenceLineDialog({
  measures,
  initial,
  defaults,
  onSave,
  onDelete,
  onClose,
}: ReferenceLineDialogProps) {
  const [draft, setDraft] = useState<ReferenceLine>(() =>
    createDraft(measures, initial, defaults),
  );
  const [percentileText, setPercentileText] = useState(() =>
    (initial?.percentiles ?? defaults?.percentiles ?? [25, 50, 75]).join(','),
  );
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const update = (patch: Partial<ReferenceLine>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError('');
  };

  const updateEndpoint = (
    key: 'from' | 'to',
    patch: { formula?: string; constant?: number | null },
  ) => {
    setDraft((current) => {
      const endpoint = current[key] ?? {
        formula: key === 'from' ? 'MIN' : 'MAX',
        constant: null,
      };
      const next = { ...endpoint, ...patch };
      return key === 'from'
        ? { ...current, from: next }
        : { ...current, to: next };
    });
    setError('');
  };

  const usesField =
    draft.kind === 'distribution' ||
    (draft.kind === 'line' && draft.formula !== 'CONSTANT') ||
    (draft.kind === 'band' &&
      (draft.from?.formula !== 'CONSTANT' ||
        draft.to?.formula !== 'CONSTANT'));

  const selectedField = draft.field;
  const selectedMeasure = measures.findIndex(
    ({ pill }) =>
      selectedField != null &&
      pill.field === selectedField.field &&
      pill.agg === selectedField.agg,
  );

  const save = () => {
    if (usesField && !draft.field) {
      setError('Select a measure for this computation.');
      return;
    }
    if (
      draft.kind === 'line' &&
      draft.formula === 'CONSTANT' &&
      invalidConstant(draft.constant)
    ) {
      setError('Value must be a number.');
      return;
    }
    if (
      draft.kind === 'band' &&
      draft.from?.formula === 'CONSTANT' &&
      invalidConstant(draft.from.constant)
    ) {
      setError('From value must be a number.');
      return;
    }
    if (
      draft.kind === 'band' &&
      draft.to?.formula === 'CONSTANT' &&
      invalidConstant(draft.to.constant)
    ) {
      setError('To value must be a number.');
      return;
    }

    let percentiles = draft.percentiles;
    if (draft.kind === 'distribution') {
      const parts = percentileText
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const values = parts.map(Number);
      if (values.length === 0 || values.some((value) => !Number.isFinite(value))) {
        setError('Percentiles must be comma-separated numbers.');
        return;
      }
      if (values.some((value) => value < 0 || value > 100)) {
        setError('Percentiles must be between 0 and 100.');
        return;
      }
      percentiles = values;
    }

    onSave({
      ...draft,
      field: usesField ? draft.field : null,
      percentiles,
    });
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reference-line-dialog-title"
      >
        <div className="td-head">
          <h2 id="reference-line-dialog-title">Edit Reference Line</h2>
        </div>

        <div className="td-body">
          <div className="td-row">
            <label className="td-label" htmlFor="rl-scope">Scope</label>
            <select
              id="rl-scope"
              className="td-input"
              data-testid="rl-scope"
              value={draft.scope}
              onChange={(event) =>
                update({ scope: event.target.value as ReferenceLine['scope'] })
              }
            >
              <option value="table">Entire Table</option>
              <option value="pane">Per Pane</option>
              <option value="cell">Per Cell</option>
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="rl-axis">Axis</label>
            <select
              id="rl-axis"
              className="td-input"
              data-testid="rl-axis"
              value={draft.axis}
              onChange={(event) =>
                update({ axis: event.target.value as ReferenceLine['axis'] })
              }
            >
              <option value="rows">Rows</option>
              <option value="columns">Columns</option>
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="rl-kind">Kind</label>
            <select
              id="rl-kind"
              className="td-input"
              data-testid="rl-kind"
              value={draft.kind}
              onChange={(event) =>
                update({ kind: event.target.value as ReferenceLine['kind'] })
              }
            >
              <option value="line">Line</option>
              <option value="band">Band</option>
              <option value="distribution">Distribution</option>
            </select>
          </div>

          {usesField && (
            <div className="td-row">
              <label className="td-label" htmlFor="rl-field">Measure</label>
              <select
                id="rl-field"
                className="td-input"
                data-testid="rl-field"
                value={selectedMeasure >= 0 ? String(selectedMeasure) : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  update({
                    field:
                      value === '' ? null : measures[Number(value)]?.pill ?? null,
                  });
                }}
              >
                <option value="">Select a measure</option>
                {measures.map((measure, index) => (
                  <option key={`${measure.label}-${index}`} value={String(index)}>
                    {measure.label}
                  </option>
                ))}
              </select>
              {measures.length === 0 && (
                <span className="td-muted">No measures available.</span>
              )}
            </div>
          )}

          {draft.kind === 'line' && (
            <div className="td-row">
              <label className="td-label" htmlFor="rl-formula">Value</label>
              <FormulaSelect
                testId="rl-formula"
                value={draft.formula}
                onChange={(formula) => update({ formula })}
              />
              {draft.formula === 'CONSTANT' && (
                <input
                  type="number"
                  step="any"
                  className="td-input"
                  data-testid="rl-constant"
                  aria-label="Constant value"
                  value={draft.constant ?? ''}
                  onChange={(event) =>
                    update({ constant: parseNumber(event.target.value) })
                  }
                />
              )}
            </div>
          )}

          {draft.kind === 'band' && (
            <>
              <div className="td-row">
                <label className="td-label" htmlFor="rl-from-formula">From</label>
                <FormulaSelect
                  testId="rl-from-formula"
                  value={draft.from?.formula ?? 'MIN'}
                  onChange={(formula) => updateEndpoint('from', { formula })}
                />
                {draft.from?.formula === 'CONSTANT' && (
                  <input
                    type="number"
                    step="any"
                    className="td-input"
                    data-testid="rl-from-constant"
                    aria-label="From constant value"
                    value={draft.from.constant ?? ''}
                    onChange={(event) =>
                      updateEndpoint('from', {
                        constant: parseNumber(event.target.value),
                      })
                    }
                  />
                )}
              </div>
              <div className="td-row">
                <label className="td-label" htmlFor="rl-to-formula">To</label>
                <FormulaSelect
                  testId="rl-to-formula"
                  value={draft.to?.formula ?? 'MAX'}
                  onChange={(formula) => updateEndpoint('to', { formula })}
                />
                {draft.to?.formula === 'CONSTANT' && (
                  <input
                    type="number"
                    step="any"
                    className="td-input"
                    data-testid="rl-to-constant"
                    aria-label="To constant value"
                    value={draft.to.constant ?? ''}
                    onChange={(event) =>
                      updateEndpoint('to', {
                        constant: parseNumber(event.target.value),
                      })
                    }
                  />
                )}
              </div>
            </>
          )}

          {draft.kind === 'distribution' && (
            <div className="td-row">
              <label className="td-label" htmlFor="rl-percentiles">
                Percentiles
              </label>
              <input
                id="rl-percentiles"
                type="text"
                className="td-input"
                data-testid="rl-percentiles"
                value={percentileText}
                onChange={(event) => {
                  setPercentileText(event.target.value);
                  setError('');
                }}
              />
            </div>
          )}

          <div className="td-row">
            <label className="td-label" htmlFor="rl-label">Label</label>
            <select
              id="rl-label"
              className="td-input"
              data-testid="rl-label"
              value={draft.label ?? 'value'}
              onChange={(event) =>
                update({
                  label: event.target
                    .value as NonNullable<ReferenceLine['label']>,
                })
              }
            >
              <option value="value">Value</option>
              <option value="computation">Computation</option>
              <option value="custom">Custom</option>
            </select>
          </div>

          {draft.label === 'custom' && (
            <div className="td-row">
              <label className="td-label" htmlFor="rl-label-text">
                Custom label
              </label>
              <input
                id="rl-label-text"
                type="text"
                className="td-input"
                data-testid="rl-label-text"
                value={draft.labelText ?? ''}
                onChange={(event) => update({ labelText: event.target.value })}
              />
            </div>
          )}

          <div className="td-label" style={{ marginTop: 10, fontWeight: 600 }}>Formatting</div>
          <div className="td-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <label className="td-label">
              Line
              <select className="td-input" data-testid="rl-line-style" value={draft.lineStyle ?? 'dashed'}
                onChange={(event) => update({ lineStyle: event.target.value as NonNullable<ReferenceLine['lineStyle']> })}>
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="dotted">Dotted</option>
              </select>
            </label>
            <label className="td-label">
              Colour
              <input type="color" data-testid="rl-line-color" value={draft.color ?? '#666666'}
                onChange={(event) => update({ color: event.target.value })} />
            </label>
            <label className="td-label">
              Thickness
              <input type="number" className="td-input" data-testid="rl-thickness" min={1} max={8} style={{ width: 56 }}
                value={draft.thickness ?? 1}
                onChange={(event) => update({ thickness: Math.max(1, Math.min(8, Number(event.target.value) || 1)) })} />
            </label>
            {draft.kind !== 'line' && (
              <label className="td-label">
                Fill
                <input type="color" data-testid="rl-fill" value={draft.fill ?? '#4e79a7'}
                  onChange={(event) => update({ fill: event.target.value })} />
              </label>
            )}
          </div>
          {draft.kind === 'line' && (
            <label className="td-label" style={{ display: 'block', marginTop: 6 }}>
              <input type="checkbox" data-testid="rl-recalc" checked={draft.recalculated ?? false}
                onChange={(event) => update({ recalculated: event.target.checked })} />
              Show recalculated line for highlighted or selected data points
            </label>
          )}

          {error && <div className="td-error" role="alert">{error}</div>}
        </div>

        <div className="td-foot">
          {onDelete && (
            <button
              type="button"
              className="td-btn"
              data-testid="rl-delete"
              style={{ marginRight: 'auto' }}
              onClick={onDelete}
            >
              Delete
            </button>
          )}
          <button
            type="button"
            className="td-btn"
            data-testid="rl-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="rl-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
