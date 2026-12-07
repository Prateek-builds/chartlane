// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { ForecastSpec } from '../types';
import './dialogs.css';

interface ForecastDialogProps {
  value: ForecastSpec;
  hasColor: boolean;
  onSave: (value: ForecastSpec) => void;
  onDelete?: () => void;
  onClose: () => void;
}

type ForecastModel = NonNullable<ForecastSpec['model']>;
type ForecastConfidence = NonNullable<ForecastSpec['confidence']>;

interface ForecastDraft {
  lengthMode: 'automatic' | 'exact';
  periods: string;
  model: ForecastModel;
  confidence: ForecastConfidence;
  ignoreLast: string;
  perColor: boolean;
}

function draftFromValue(value: ForecastSpec): ForecastDraft {
  const exact = value.periods > 0;

  return {
    lengthMode: exact ? 'exact' : 'automatic',
    periods: exact ? String(value.periods) : '1',
    model: value.model ?? 'auto',
    confidence: value.confidence ?? 95,
    ignoreLast: String(value.ignoreLast ?? 0),
    perColor: Boolean(value.perColor),
  };
}

export function ForecastDialog({
  value,
  hasColor,
  onSave,
  onDelete,
  onClose,
}: ForecastDialogProps) {
  const [draft, setDraft] = useState<ForecastDraft>(() =>
    draftFromValue(value),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(draftFromValue(value));
    setError(null);
  }, [value]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const update = (patch: Partial<ForecastDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  };

  const save = () => {
    const periods = Number(draft.periods);
    if (
      draft.lengthMode === 'exact' &&
      (!Number.isInteger(periods) || periods < 1 || periods > 100)
    ) {
      setError('Forecast periods must be a whole number between 1 and 100.');
      return;
    }

    const ignoreLast =
      draft.ignoreLast.trim() === '' ? 0 : Number(draft.ignoreLast);
    if (!Number.isInteger(ignoreLast) || ignoreLast < 0) {
      setError('Ignore last must be a non-negative whole number of periods.');
      return;
    }

    onSave({
      periods: draft.lengthMode === 'automatic' ? 0 : periods,
      model: draft.model,
      confidence: draft.confidence,
      ignoreLast,
      perColor: hasColor && draft.perColor,
    });
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="forecast-dialog-title"
      >
        <div className="td-head">
          <h2 id="forecast-dialog-title">Forecast Options</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="tf-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <div className="td-label">Forecast length</div>
          <div className="td-row">
            <label>
              <input
                type="radio"
                name="forecast-length"
                data-testid="tf-length-auto"
                checked={draft.lengthMode === 'automatic'}
                onChange={() => update({ lengthMode: 'automatic' })}
              />{' '}
              Automatic
            </label>
            <label>
              <input
                type="radio"
                name="forecast-length"
                data-testid="tf-length-exact"
                checked={draft.lengthMode === 'exact'}
                onChange={() => update({ lengthMode: 'exact' })}
              />{' '}
              Exactly
            </label>
            {draft.lengthMode === 'exact' && (
              <input
                type="number"
                className="td-input"
                data-testid="tf-periods"
                aria-label="Forecast periods"
                min={1}
                max={100}
                step={1}
                value={draft.periods}
                onChange={(event) => update({ periods: event.target.value })}
              />
            )}
          </div>
          {draft.lengthMode === 'automatic' && (
            <div className="td-muted">
              The forecast engine determines the forecast length.
            </div>
          )}

          <div className="td-label" style={{ marginTop: 12 }}>
            Source data
          </div>
          <div className="td-row">
            <label className="td-label" htmlFor="forecast-ignore-last">
              Ignore last
            </label>
            <input
              id="forecast-ignore-last"
              type="number"
              className="td-input"
              data-testid="tf-ignore-last"
              min={0}
              step={1}
              value={draft.ignoreLast}
              onChange={(event) => update({ ignoreLast: event.target.value })}
            />
            <span className="td-muted">periods</span>
          </div>

          <div className="td-row" style={{ marginTop: 12 }}>
            <label className="td-label" htmlFor="forecast-model">
              Forecast model
            </label>
            <select
              id="forecast-model"
              className="td-input"
              data-testid="tf-model"
              value={draft.model}
              onChange={(event) =>
                update({ model: event.target.value as ForecastModel })
              }
            >
              <option value="auto">Automatic</option>
              <option value="additive">Automatic without seasonality</option>
              <option value="multiplicative">Multiplicative seasonality</option>
              <option value="none">None (trend only)</option>
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="forecast-confidence">
              Prediction interval
            </label>
            <select
              id="forecast-confidence"
              className="td-input"
              data-testid="tf-confidence"
              value={draft.confidence}
              onChange={(event) =>
                update({
                  confidence: Number(
                    event.target.value,
                  ) as ForecastConfidence,
                })
              }
            >
              <option value={90}>90%</option>
              <option value={95}>95%</option>
              <option value={99}>99%</option>
            </select>
          </div>

          {hasColor && (
            <div className="td-row">
              <label>
                <input
                  type="checkbox"
                  data-testid="tf-percolor"
                  checked={draft.perColor}
                  onChange={(event) =>
                    update({ perColor: event.target.checked })
                  }
                />{' '}
                Forecast per color
              </label>
            </div>
          )}

          {error && (
            <div className="td-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="td-foot">
          {onDelete && (
            <button
              type="button"
              className="td-btn"
              data-testid="tf-delete"
              style={{ marginRight: 'auto' }}
              onClick={onDelete}
            >
              Remove
            </button>
          )}
          <button
            type="button"
            className="td-btn"
            data-testid="tf-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="tf-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
