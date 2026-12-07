// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { BinDef } from '../types';
import './dialogs.css';

export function suggestBinSize(
  min: number | null,
  max: number | null,
): number {
  if (
    min === null ||
    max === null ||
    !Number.isFinite(min) ||
    !Number.isFinite(max)
  ) {
    return 1;
  }

  const span = Math.abs(max - min);
  if (span === 0 || !Number.isFinite(span)) {
    return 1;
  }

  const raw = span / 10;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const nice =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const suggestion = nice * magnitude;

  return Number.isFinite(suggestion) && suggestion > 0 ? suggestion : 1;
}

export function BinDialog(props: {
  field: string;
  min: number | null;
  max: number | null;
  parameters: { name: string }[];
  initial?: BinDef;
  onSave: (b: BinDef) => void;
  onClose: () => void;
}) {
  const { field, min, max, parameters, initial, onSave, onClose } = props;
  const [name, setName] = useState(
    () => initial?.name ?? `${field} (bin)`,
  );
  const [sizeText, setSizeText] = useState(() =>
    String(initial?.size ?? suggestBinSize(min, max)),
  );
  const [sizeParam, setSizeParam] = useState<string | null>(
    () => initial?.sizeParam ?? null,
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const size = sizeText.trim() === '' ? Number.NaN : Number(sizeText);
  const invalid = !Number.isFinite(size) || size <= 0;
  const range =
    min !== null &&
    max !== null &&
    Number.isFinite(min) &&
    Number.isFinite(max)
      ? Math.abs(max - min)
      : null;
  const estimatedBins =
    range !== null && !invalid
      ? Math.max(1, Math.ceil(range / size))
      : null;
  const rangeText = range !== null ? `${min} to ${max}` : 'unknown';
  const binCountText =
    estimatedBins !== null && Number.isFinite(estimatedBins)
      ? String(estimatedBins)
      : '—';

  const save = () => {
    if (invalid) {
      return;
    }
    onSave({ name, field, size, sizeParam });
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bin-dialog-title"
      >
        <div className="td-head">
          <span id="bin-dialog-title">Edit Bins [{field}]</span>
          <button
            type="button"
            className="td-btn"
            data-testid="bin-close"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="td-body">
          <label className="td-label" htmlFor="bin-name-input">
            New field name
          </label>
          <input
            id="bin-name-input"
            className="td-input"
            data-testid="bin-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
          />

          <label className="td-label" htmlFor="bin-size-input">
            Size of bins
          </label>
          <div className="td-row">
            <input
              id="bin-size-input"
              className="td-input"
              data-testid="bin-size"
              type="number"
              step="any"
              value={sizeText}
              onChange={(event) => setSizeText(event.target.value)}
            />
            <button
              type="button"
              className="td-btn"
              data-testid="bin-suggest"
              onClick={() => setSizeText(String(suggestBinSize(min, max)))}
            >
              Suggest
            </button>
          </div>

          <label className="td-label" htmlFor="bin-param-select">
            Bind size to parameter
          </label>
          <select
            id="bin-param-select"
            className="td-input"
            data-testid="bin-param"
            value={sizeParam ?? ''}
            onChange={(event) =>
              setSizeParam(event.target.value || null)
            }
          >
            <option value="">None</option>
            {parameters.map((parameter, index) => (
              <option
                key={`${parameter.name}-${index}`}
                value={parameter.name}
              >
                {parameter.name}
              </option>
            ))}
          </select>

          <div
            className="td-muted"
            data-testid="bin-info"
            aria-live="polite"
          >
            Range: {rangeText} · Estimated bins: {binCountText}
          </div>

          {invalid && (
            <div
              className="td-muted"
              data-testid="bin-error"
              role="alert"
            >
              Size of bins must be a number greater than 0.
            </div>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="bin-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="bin-save"
            disabled={invalid}
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
