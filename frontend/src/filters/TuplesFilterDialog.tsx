// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { useStore } from '../store';

/**
 * Edit a combined (tuples) filter, like Tableau's "Region, Category (2)" pill:
 * pick Keep only / Exclude and which combinations stay in the list.
 */
export function TuplesFilterDialog({
  filterIndex,
  onClose,
}: {
  filterIndex: number;
  onClose: () => void;
}) {
  const filter = useStore((state) => state.workbook.sheets[state.activeTab]?.filters[filterIndex]);
  const updateFilter = useStore((state) => state.updateFilter);
  const removeFilter = useStore((state) => state.removeFilter);
  const tuples = filter?.tuples ?? [];
  const [exclude, setExclude] = useState(Boolean(filter?.exclude));
  const [kept, setKept] = useState<boolean[]>(() => tuples.map(() => true));
  if (!filter) return null;
  const names = (filter.fields ?? []).map((pill) => pill.field);

  return (
    <div className="td-overlay" data-testid="tuples-filter-overlay">
      <div className="td-dialog" role="dialog" aria-modal="true" aria-label="Edit Filter" style={{ maxWidth: 520 }}>
        <div className="td-head"><h2>Filter [{names.join(', ')}]</h2></div>
        <div className="td-body" style={{ maxHeight: 340, overflow: 'auto' }}>
          <div role="radiogroup" aria-label="Mode" style={{ display: 'flex', gap: 16, marginBottom: 8 }}>
            <label><input type="radio" name="tuples-mode" checked={!exclude} onChange={() => setExclude(false)} data-testid="tuples-keep" /> Keep only</label>
            <label><input type="radio" name="tuples-mode" checked={exclude} onChange={() => setExclude(true)} data-testid="tuples-exclude" /> Exclude</label>
          </div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {tuples.map((tuple, index) => (
              <li key={index}>
                <label>
                  <input
                    type="checkbox"
                    data-testid={`tuples-item-${index}`}
                    checked={kept[index] ?? true}
                    onChange={() => setKept((current) => current.map((value, at) => (at === index ? !value : value)))}
                  />{' '}
                  {tuple.map((value) => (value === null ? 'Null' : String(value))).join(', ')}
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="tuples-remove"
            onClick={() => {
              removeFilter(filterIndex);
              onClose();
            }}
          >
            Remove filter
          </button>
          <button type="button" className="td-btn" data-testid="tuples-cancel" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="tuples-ok"
            onClick={() => {
              const next = tuples.filter((_, index) => kept[index] ?? true);
              if (next.length === 0 && !exclude) removeFilter(filterIndex);
              else updateFilter(filterIndex, { tuples: next, exclude });
              onClose();
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
