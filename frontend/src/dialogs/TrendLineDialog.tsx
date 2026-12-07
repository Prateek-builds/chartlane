// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { TrendLineSpec } from '../types';
import './dialogs.css';

interface TrendLineDialogProps {
  value: TrendLineSpec;
  hasColor: boolean;
  onSave: (value: TrendLineSpec) => void;
  onDelete?: () => void;
  onClose: () => void;
}

const MODELS = [
  { value: 'linear', label: 'Linear', testId: 'tl-model-linear' },
  { value: 'log', label: 'Logarithmic', testId: 'tl-model-log' },
  { value: 'exp', label: 'Exponential', testId: 'tl-model-exp' },
  { value: 'poly', label: 'Polynomial', testId: 'tl-model-poly' },
  { value: 'power', label: 'Power', testId: 'tl-model-power' },
] as const;

export function TrendLineDialog({
  value,
  hasColor,
  onSave,
  onDelete,
  onClose,
}: TrendLineDialogProps) {
  const [draft, setDraft] = useState<TrendLineSpec>(() => ({ ...value }));
  const [degreeText, setDegreeText] = useState(() =>
    String(value.degree ?? 2),
  );
  const [degreeError, setDegreeError] = useState<string | null>(null);

  useEffect(() => {
    setDraft({ ...value });
    setDegreeText(String(value.degree ?? 2));
    setDegreeError(null);
  }, [value]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const selectModel = (model: TrendLineSpec['model']) => {
    setDraft((current) => ({ ...current, model }));
    setDegreeError(null);
  };

  const save = () => {
    const result: TrendLineSpec = { ...draft, id: value.id };

    if (draft.model === 'poly') {
      const degree = Number(degreeText);
      if (
        degreeText.trim() === '' ||
        !Number.isInteger(degree) ||
        degree < 2 ||
        degree > 8
      ) {
        setDegreeError('Degree must be a whole number between 2 and 8.');
        return;
      }
      result.degree = degree;
    } else {
      delete result.degree;
    }

    onSave(result);
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trend-line-dialog-title"
      >
        <div className="td-head">
          <h2 id="trend-line-dialog-title">Trend Line Options</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="tl-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <div className="td-label">Model</div>
          <div role="radiogroup" aria-label="Trend line model">
            {MODELS.map((model) => (
              <label className="td-row" key={model.value}>
                <input
                  type="radio"
                  name="trend-line-model"
                  value={model.value}
                  data-testid={model.testId}
                  checked={draft.model === model.value}
                  onChange={() => selectModel(model.value)}
                />
                {model.label}
              </label>
            ))}
          </div>

          {draft.model === 'poly' && (
            <div className="td-row">
              <label className="td-label" htmlFor="tl-degree">
                Degree
              </label>
              <input
                id="tl-degree"
                className="td-input"
                type="number"
                data-testid="tl-degree"
                min={2}
                max={8}
                step={1}
                required
                value={degreeText}
                aria-invalid={degreeError !== null}
                aria-describedby={degreeError ? 'tl-degree-error' : undefined}
                onChange={(event) => {
                  setDegreeText(event.target.value);
                  setDegreeError(null);
                }}
              />
            </div>
          )}
          {draft.model === 'poly' && degreeError && (
            <div className="td-error" id="tl-degree-error" role="alert">
              {degreeError}
            </div>
          )}

          <label className="td-row">
            <input
              type="checkbox"
              data-testid="tl-confidence"
              checked={draft.confidence ?? false}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  confidence: event.target.checked,
                }))
              }
            />
            Show confidence bands
          </label>

          <label className="td-row">
            <input
              type="checkbox"
              data-testid="tl-force-zero"
              checked={draft.forceZero ?? false}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  forceZero: event.target.checked,
                }))
              }
            />
            Force y-intercept to zero
          </label>

          {hasColor && (
            <label className="td-row">
              <input
                type="checkbox"
                data-testid="tl-percolor"
                checked={draft.perColor ?? false}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    perColor: event.target.checked,
                  }))
                }
              />
              Allow a trend line per color
            </label>
          )}

          <label className="td-row">
            <input
              type="checkbox"
              data-testid="tl-equation"
              checked={draft.showEquation ?? false}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  showEquation: event.target.checked,
                }))
              }
            />
            Show equation
          </label>
        </div>

        <div className="td-foot">
          {onDelete && (
            <button
              type="button"
              className="td-btn"
              data-testid="tl-delete"
              style={{ marginRight: 'auto' }}
              onClick={onDelete}
            >
              Remove
            </button>
          )}
          <button
            type="button"
            className="td-btn"
            data-testid="tl-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="tl-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
