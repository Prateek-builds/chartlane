// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { FormatSpec } from '../types';
import { formatWithSpec } from '../formatSpec';
import './dialogs.css';

const DATE_PRESETS = [
  'yyyy-mm-dd',
  'mmm yyyy',
  'mmmm d',
  'yyyy',
  'm/d/yyyy',
  'yyyy-mm',
];

function cleanSpec(spec: FormatSpec): FormatSpec {
  const result: FormatSpec = {};

  for (const [key, value] of Object.entries(spec)) {
    if (value === undefined || value === null || value === '') continue;
    if (key === 'number' && value === 'automatic') continue;
    if (
      key === 'decimals' &&
      (typeof value !== 'number' || !Number.isFinite(value))
    ) {
      continue;
    }
    Object.assign(result, { [key]: value });
  }

  return result;
}

interface FormatDialogProps {
  field: string;
  isDate: boolean;
  sample: unknown;
  value: FormatSpec;
  onSave: (value: FormatSpec) => void;
  onClose: () => void;
}

export function FormatDialog({
  field,
  isDate,
  sample,
  value,
  onSave,
  onClose,
}: FormatDialogProps) {
  const [draft, setDraft] = useState<FormatSpec>(() => ({ ...value }));
  const [tab, setTab] = useState<'numbers' | 'custom'>('numbers');

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const update = (key: keyof FormatSpec, nextValue: string | number | null) => {
    setDraft((current) => {
      const next: FormatSpec = { ...current };
      if (
        nextValue === null ||
        nextValue === '' ||
        (key === 'number' && nextValue === 'automatic')
      ) {
        delete next[key];
      } else {
        Object.assign(next, { [key]: nextValue });
      }
      return next;
    });
  };

  const changeKind = (nextKind: string) => {
    setDraft((current) => {
      const next: FormatSpec = { ...current };
      if (nextKind === 'automatic') {
        delete next.number;
        if (isDate) delete next.date;
      } else {
        next.number = nextKind;
      }
      return next;
    });
  };

  const changeDate = (date: string) => {
    setDraft((current) => {
      const next: FormatSpec = { ...current, number: 'date' };
      if (date) next.date = date;
      else delete next.date;
      return next;
    });
  };

  const kinds = isDate
    ? ['automatic', 'date']
    : ['automatic', 'number', 'currency', 'percent', 'scientific'];
  const kind =
    draft.number && draft.number !== 'automatic'
      ? draft.number
      : isDate && draft.date
        ? 'date'
        : 'automatic';
  const preset =
    draft.date && DATE_PRESETS.includes(draft.date) ? draft.date : '';

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="format-dialog-title"
      >
        <div className="td-head">
          <h2 id="format-dialog-title">Format [{field}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="ff-close"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="td-body">
          <div className="td-row" role="tablist" aria-label="Format options">
            {(['numbers', 'custom'] as const).map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={tab === name}
                aria-controls="format-panel"
                className={tab === name ? 'td-btn td-btn-primary' : 'td-btn'}
                data-testid={`ff-tab-${name}`}
                onClick={() => setTab(name)}
              >
                {name === 'numbers' ? 'Numbers' : 'Custom'}
              </button>
            ))}
          </div>

          <div id="format-panel" role="tabpanel">
            {tab === 'numbers' ? (
              <>
                <div className="td-row">
                  <label className="td-label" htmlFor="ff-kind">Format</label>
                  <select
                    id="ff-kind"
                    className="td-input"
                    data-testid="ff-kind"
                    value={kind}
                    onChange={(event) => changeKind(event.target.value)}
                  >
                    {kinds.map((option) => (
                      <option key={option} value={option}>
                        {option.charAt(0).toUpperCase() + option.slice(1)}
                      </option>
                    ))}
                  </select>
                </div>

                {isDate ? (
                  <>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-date">Date format</label>
                      <input
                        id="ff-date"
                        className="td-input"
                        data-testid="ff-date"
                        placeholder="yyyy-mm-dd"
                        value={draft.date ?? ''}
                        onChange={(event) => changeDate(event.target.value)}
                      />
                    </div>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-date-preset">Presets</label>
                      <select
                        id="ff-date-preset"
                        className="td-input"
                        data-testid="ff-date-preset"
                        value={preset}
                        onChange={(event) => changeDate(event.target.value)}
                      >
                        <option value="">Select a preset</option>
                        {DATE_PRESETS.map((option) => (
                          <option key={option} value={option}>{option}</option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-decimals">Decimal places</label>
                      <input
                        id="ff-decimals"
                        type="number"
                        min={0}
                        max={20}
                        step={1}
                        className="td-input"
                        data-testid="ff-decimals"
                        value={draft.decimals ?? ''}
                        onChange={(event) =>
                          update(
                            'decimals',
                            event.target.value === '' ? null : Number(event.target.value),
                          )
                        }
                      />
                    </div>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-units">Units</label>
                      <select
                        id="ff-units"
                        className="td-input"
                        data-testid="ff-units"
                        value={draft.units ?? 'none'}
                        onChange={(event) => update('units', event.target.value)}
                      >
                        {['none', 'K', 'M', 'B'].map((option) => (
                          <option key={option} value={option}>{option}</option>
                        ))}
                      </select>
                    </div>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-prefix">Prefix</label>
                      <input
                        id="ff-prefix"
                        className="td-input"
                        data-testid="ff-prefix"
                        value={draft.prefix ?? ''}
                        onChange={(event) => update('prefix', event.target.value)}
                      />
                    </div>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-suffix">Suffix</label>
                      <input
                        id="ff-suffix"
                        className="td-input"
                        data-testid="ff-suffix"
                        value={draft.suffix ?? ''}
                        onChange={(event) => update('suffix', event.target.value)}
                      />
                    </div>
                    <div className="td-row">
                      <label className="td-label" htmlFor="ff-negative">Negative values</label>
                      <select
                        id="ff-negative"
                        className="td-input"
                        data-testid="ff-negative"
                        value={draft.negative ?? 'minus'}
                        onChange={(event) => update('negative', event.target.value)}
                      >
                        <option value="minus">Minus</option>
                        <option value="parens">Parentheses</option>
                      </select>
                    </div>
                  </>
                )}

                <div className="td-row">
                  <label className="td-label" htmlFor="ff-null">Null text</label>
                  <input
                    id="ff-null"
                    className="td-input"
                    data-testid="ff-null"
                    value={draft.null ?? ''}
                    onChange={(event) => update('null', event.target.value)}
                  />
                </div>
              </>
            ) : (
              <div className="td-row">
                <label className="td-label" htmlFor="ff-tableau">Custom format</label>
                <input
                  id="ff-tableau"
                  className="td-input"
                  data-testid="ff-tableau"
                  placeholder="#,##0.0;(#,##0.0)"
                  value={draft.tableau ?? ''}
                  onChange={(event) => update('tableau', event.target.value)}
                />
              </div>
            )}
          </div>

          <div className="td-muted" data-testid="ff-preview" aria-live="polite">
            Preview: {formatWithSpec(sample, draft)}
          </div>
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="ff-reset"
            style={{ marginRight: 'auto' }}
            onClick={() => setDraft({})}
          >
            Reset
          </button>
          <button type="button" className="td-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="ff-save"
            onClick={() => onSave(cleanSpec(draft))}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
