// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { Pill, SortSpec } from '../types';
import './dialogs.css';

interface SortDialogProps {
  field: string;
  members: string[];
  measures: { label: string; pill: Pill }[];
  value: SortSpec | null;
  /** Dimensions before this one on its shelf: with any, a field sort is nested or non-nested. */
  parents?: string[];
  onApply: (value: SortSpec | null) => void;
  onClose: () => void;
}

type SortMode = SortSpec['by'] | 'none';
type Direction = SortSpec['direction'];

function initialOrder(members: string[], value: SortSpec | null): string[] {
  if (value?.by !== 'manual') {
    return [...members];
  }

  const remaining = [...members];
  const ordered: string[] = [];

  for (const item of value.order) {
    const index = remaining.findIndex((member) => member === item);
    if (index >= 0) {
      ordered.push(remaining[index]);
      remaining.splice(index, 1);
    }
  }

  return [...ordered, ...remaining];
}

function initialMeasureIndex(
  measures: { label: string; pill: Pill }[],
  value: SortSpec | null,
): number {
  if (measures.length === 0) {
    return -1;
  }

  const initialPill = value?.by === 'field' ? value.pill : null;
  if (!initialPill) {
    return 0;
  }

  const index = measures.findIndex(
    ({ pill }) =>
      pill === initialPill ||
      (pill.field === initialPill.field &&
        pill.agg === initialPill.agg &&
        pill.discrete === initialPill.discrete),
  );

  return index >= 0 ? index : 0;
}

export function SortDialog({
  field,
  members,
  measures,
  value,
  parents = [],
  onApply,
  onClose,
}: SortDialogProps) {
  const [mode, setMode] = useState<SortMode>(value?.by ?? 'none');
  const [direction, setDirection] = useState<Direction>(
    value?.direction ?? 'asc',
  );
  const [measureIndex, setMeasureIndex] = useState(() =>
    initialMeasureIndex(measures, value),
  );
  const [order, setOrder] = useState<string[]>(() =>
    initialOrder(members, value),
  );
  const [nested, setNested] = useState(value?.nested !== false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const moveMember = (index: number, offset: number) => {
    setOrder((current) => {
      const target = index + offset;
      if (
        index < 0 ||
        index >= current.length ||
        target < 0 ||
        target >= current.length
      ) {
        return current;
      }

      const next = [...current];
      const member = next[index];
      next.splice(index, 1);
      next.splice(target, 0, member);
      return next;
    });
  };

  const apply = () => {
    if (mode === 'none') {
      onApply(null);
      return;
    }

    const pill =
      mode === 'field' && measureIndex >= 0
        ? measures[measureIndex]?.pill ?? null
        : null;

    onApply({
      field,
      by: mode,
      pill,
      direction,
      order: mode === 'manual' ? order : [],
      // Only a field sort of an inner dimension has the choice; per-parent manual orders are kept as they are.
      ...(mode === 'field' && parents.length > 0 ? { nested } : {}),
      ...(mode === 'manual' && value?.parent ? { parent: value.parent, orders: value.orders } : {}),
    });
  };

  const sortMode = (testId: string, nextMode: SortMode, label: string) => (
    <label className="td-label td-row">
      <input
        type="radio"
        name="sort-order"
        data-testid={testId}
        checked={mode === nextMode}
        onChange={() => setMode(nextMode)}
      />
      <span>{label}</span>
    </label>
  );

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sort-dialog-title"
      >
        <div className="td-head">
          <h2 id="sort-dialog-title">Sort [{field}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="so-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <div className="td-label">Sort order</div>
          {sortMode('so-none', 'none', 'Data source order')}
          {sortMode('so-alpha', 'alpha', 'Alphabetic')}
          {sortMode('so-field', 'field', 'Field')}

          {mode === 'field' && (
            <div style={{ margin: '8px 0 8px 24px' }}>
              <label className="td-label" htmlFor="sort-dialog-measure">
                Measure
              </label>
              <select
                id="sort-dialog-measure"
                className="td-input"
                data-testid="so-measure"
                value={measureIndex >= 0 ? String(measureIndex) : ''}
                disabled={measures.length === 0}
                onChange={(event) =>
                  setMeasureIndex(Number(event.target.value))
                }
              >
                {measures.length === 0 && (
                  <option value="">No measures available</option>
                )}
                {measures.map((measure, index) => (
                  <option
                    key={`${measure.label}-${index}`}
                    value={String(index)}
                  >
                    {measure.label}
                  </option>
                ))}
              </select>
              {measures.length === 0 && (
                <div className="td-muted">
                  Add a measure before sorting by field.
                </div>
              )}
            </div>
          )}

          {mode === 'field' && parents.length > 0 && (
            <div style={{ margin: '8px 0 8px 24px' }} role="radiogroup" aria-label="Nested sort">
              <label className="td-label td-row">
                <input type="radio" name="sort-nested" data-testid="so-nested" checked={nested} onChange={() => setNested(true)} />
                <span>Nested: sort within each {parents[parents.length - 1]}</span>
              </label>
              <label className="td-label td-row">
                <input type="radio" name="sort-nested" data-testid="so-non-nested" checked={!nested} onChange={() => setNested(false)} />
                <span>Non-nested: one order for every {parents[parents.length - 1]}</span>
              </label>
            </div>
          )}

          {(mode === 'alpha' || mode === 'field') && (
            <div style={{ margin: '8px 0 8px 24px' }}>
              <div className="td-label">Direction</div>
              <div className="td-row">
                <label className="td-label td-row">
                  <input
                    type="radio"
                    name="sort-direction"
                    data-testid="so-asc"
                    checked={direction === 'asc'}
                    onChange={() => setDirection('asc')}
                  />
                  <span>Ascending</span>
                </label>
                <label className="td-label td-row">
                  <input
                    type="radio"
                    name="sort-direction"
                    data-testid="so-desc"
                    checked={direction === 'desc'}
                    onChange={() => setDirection('desc')}
                  />
                  <span>Descending</span>
                </label>
              </div>
            </div>
          )}

          {sortMode('so-manual', 'manual', 'Manual')}

          {mode === 'manual' && (
            <div style={{ margin: '8px 0 0 24px' }}>
              {order.length === 0 ? (
                <div className="td-muted">No members available.</div>
              ) : (
                <ol style={{ margin: 0, paddingLeft: '24px' }}>
                  {order.map((member, index) => (
                    <li
                      key={`${member}-${index}`}
                      style={{ margin: '4px 0', cursor: 'grab' }}
                      draggable
                      data-testid={`so-item-${member}`}
                      onDragStart={() => setDragFrom(index)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (dragFrom !== null && dragFrom !== index) moveMember(dragFrom, index - dragFrom);
                        setDragFrom(null);
                      }}
                      onDragEnd={() => setDragFrom(null)}
                    >
                      <div className="td-row">
                        <span
                          data-testid={`so-member-${member}`}
                          style={{ flex: 1 }}
                        >
                          {member}
                        </span>
                        <button
                          type="button"
                          className="td-btn"
                          data-testid={`so-up-${member}`}
                          aria-label={`Move ${member} up`}
                          title={`Move ${member} up`}
                          disabled={index === 0}
                          onClick={() => moveMember(index, -1)}
                        >
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="td-btn"
                          data-testid={`so-down-${member}`}
                          aria-label={`Move ${member} down`}
                          title={`Move ${member} down`}
                          disabled={index === order.length - 1}
                          onClick={() => moveMember(index, 1)}
                        >
                          <ArrowDown size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="so-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="so-apply"
            onClick={apply}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
