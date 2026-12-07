// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { AxisSpec } from '../types';
import './dialogs.css';

interface AxisDialogProps {
  axisKey: string;
  axisTitle?: string;
  value: AxisSpec;
  onApply: (value: AxisSpec) => void;
  onClose: () => void;
}

interface AxisDraft {
  range: 'auto' | 'fixed';
  min: string;
  max: string;
  reversed: boolean;
  scale: 'linear' | 'log';
  title: string;
  showHeader: boolean;
  zeroLine: boolean;
  gridLines: boolean;
  synchronize: boolean;
}

function numberText(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : '';
}

function draftFromValue(value: AxisSpec): AxisDraft {
  return {
    range: value.range ?? 'auto',
    min: numberText(value.min),
    max: numberText(value.max),
    reversed: value.reversed ?? false,
    scale: value.scale ?? 'linear',
    title: value.title ?? '',
    showHeader: value.showHeader ?? true,
    zeroLine: value.zeroLine ?? true,
    gridLines: value.gridLines ?? true,
    synchronize: value.synchronize ?? false,
  };
}

function numericValue(text: string): number | null {
  if (text.trim() === '') {
    return null;
  }

  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function AxisDialog({
  axisKey,
  axisTitle,
  value,
  onApply,
  onClose,
}: AxisDialogProps) {
  const [draft, setDraft] = useState<AxisDraft>(() => draftFromValue(value));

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

  const update = (patch: Partial<AxisDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const apply = () => {
    const fixed = draft.range === 'fixed';

    onApply({
      range: draft.range,
      min: fixed ? numericValue(draft.min) : null,
      max: fixed ? numericValue(draft.max) : null,
      reversed: draft.reversed,
      scale: draft.scale,
      title: draft.title,
      showHeader: draft.showHeader,
      zeroLine: draft.zeroLine,
      gridLines: draft.gridLines,
      synchronize: draft.synchronize,
    });
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="axis-dialog-title"
      >
        <div className="td-head">
          <h2 id="axis-dialog-title">Edit Axis [{axisTitle ?? axisKey}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="ax-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <h3>General</h3>

          <div className="td-row">
            <span className="td-label">Range</span>
            <div className="td-row" role="radiogroup" aria-label="Range">
              <label className="td-label" htmlFor="axis-range-auto">
                <input
                  id="axis-range-auto"
                  type="radio"
                  name="axis-range"
                  data-testid="ax-range-auto"
                  checked={draft.range === 'auto'}
                  onChange={() => update({ range: 'auto' })}
                />
                Automatic
              </label>
              <label className="td-label" htmlFor="axis-range-fixed">
                <input
                  id="axis-range-fixed"
                  type="radio"
                  name="axis-range"
                  data-testid="ax-range-fixed"
                  checked={draft.range === 'fixed'}
                  onChange={() => update({ range: 'fixed' })}
                />
                Fixed
              </label>
            </div>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="axis-min">
              Fixed start
            </label>
            <input
              id="axis-min"
              type="number"
              step="any"
              className="td-input"
              data-testid="ax-min"
              value={draft.min}
              disabled={draft.range !== 'fixed'}
              onChange={(event) => update({ min: event.target.value })}
            />
            <label className="td-label" htmlFor="axis-max">
              Fixed end
            </label>
            <input
              id="axis-max"
              type="number"
              step="any"
              className="td-input"
              data-testid="ax-max"
              value={draft.max}
              disabled={draft.range !== 'fixed'}
              onChange={(event) => update({ max: event.target.value })}
            />
          </div>

          <div className="td-row">
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="ax-reversed"
                checked={draft.reversed}
                onChange={(event) =>
                  update({ reversed: event.target.checked })
                }
              />
              Reversed
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="ax-sync"
                checked={draft.synchronize}
                onChange={(event) =>
                  update({ synchronize: event.target.checked })
                }
              />
              Synchronize axis
            </label>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="axis-scale">
              Scale
            </label>
            <select
              id="axis-scale"
              className="td-input"
              data-testid="ax-scale"
              value={draft.scale}
              onChange={(event) =>
                update({ scale: event.target.value as 'linear' | 'log' })
              }
            >
              <option value="linear">Linear</option>
              <option value="log">Log</option>
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="axis-title">
              Title
            </label>
            <input
              id="axis-title"
              type="text"
              className="td-input"
              data-testid="ax-title"
              value={draft.title}
              onChange={(event) => update({ title: event.target.value })}
            />
          </div>

          <div className="td-row">
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="ax-show-header"
                checked={draft.showHeader}
                onChange={(event) =>
                  update({ showHeader: event.target.checked })
                }
              />
              Show header
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="ax-zero"
                checked={draft.zeroLine}
                onChange={(event) =>
                  update({ zeroLine: event.target.checked })
                }
              />
              Zero line
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="ax-grid"
                checked={draft.gridLines}
                onChange={(event) =>
                  update({ gridLines: event.target.checked })
                }
              />
              Grid lines
            </label>
          </div>
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="ax-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="ax-save"
            onClick={apply}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
