// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { ConditionEditor } from '../filters/ConditionEditor';
import type { SetDef } from '../types';
import './dialogs.css';

export function SetDialog({
  field,
  members,
  initial,
  measures = [],
  onSave,
  onClose,
}: {
  field: string;
  members: string[];
  initial?: SetDef;
  measures?: string[];
  onSave: (s: SetDef) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? `${field} Set`);
  const [query, setQuery] = useState('');
  const [exclude, setExclude] = useState(initial?.exclude ?? false);
  const [tab, setTab] = useState<'general' | 'condition' | 'top'>(
    initial?.top ? 'top' : initial?.condition ? 'condition' : 'general',
  );
  const [condition, setCondition] = useState<string>(initial?.condition ?? '');
  const [topDir, setTopDir] = useState<'top' | 'bottom'>(initial?.top?.direction ?? 'top');
  const [topN, setTopN] = useState<number>(initial?.top?.n ?? 10);
  const [topField, setTopField] = useState<string>(initial?.top?.by.field ?? measures[0] ?? '');
  const [topAgg, setTopAgg] = useState<string>(initial?.top?.by.agg ?? 'SUM');
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set((initial?.members ?? []).map((member) => String(member))),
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

  const normalizedQuery = query.trim().toLowerCase();
  const visibleMembers = members.filter((member) =>
    member.toLowerCase().includes(normalizedQuery),
  );

  const toggleMember = (member: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(member)) {
        next.delete(member);
      } else {
        next.add(member);
      }
      return next;
    });
  };

  const save = () => {
    // The tab that is open when you press Save decides the kind of set, like Tableau.
    if (tab === 'condition' && condition.trim()) {
      onSave({ name, field, members: [], exclude: false, condition: condition.trim(), top: null });
      return;
    }
    if (tab === 'top' && topField) {
      onSave({ name, field, members: [], exclude: false, condition: null, top: { n: Math.max(1, topN), by: { field: topField, agg: topAgg }, direction: topDir } });
      return;
    }
    onSave({
      name,
      field,
      members: members.filter((member) => selected.has(member)),
      exclude,
    });
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-dialog-title"
      >
        <div className="td-head">
          <h2 id="set-dialog-title">Create Set [{field}]</h2>
          <button
            type="button"
            className="td-btn"
            aria-label="Close"
            data-testid="set-close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="td-body">
          <label className="td-label" htmlFor="set-name-input">
            Name
          </label>
          <input
            id="set-name-input"
            className="td-input"
            data-testid="set-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />

          <div className="td-row" role="tablist" aria-label="Set options">
            {(['general', 'condition', 'top'] as const).map((id) => (
              <button
                key={id}
                type="button"
                className="td-btn"
                role="tab"
                aria-selected={tab === id}
                data-testid={`set-tab-${id}`}
                style={tab === id ? { fontWeight: 700, borderBottom: '2px solid #4e79a7' } : undefined}
                onClick={() => setTab(id)}
              >
                {id === 'general' ? 'General' : id === 'condition' ? 'Condition' : 'Top'}
              </button>
            ))}
          </div>

          {tab === 'condition' && (
            <div role="tabpanel" aria-label="Condition" data-testid="set-condition-panel">
              <ConditionEditor measures={measures} value={condition} onChange={setCondition} />
            </div>
          )}

          {tab === 'top' && (
            <div role="tabpanel" aria-label="Top" data-testid="set-top-panel" className="td-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <select aria-label="Direction" data-testid="set-top-direction" value={topDir} onChange={(e) => setTopDir(e.target.value as 'top' | 'bottom')}>
                <option value="top">Top</option>
                <option value="bottom">Bottom</option>
              </select>
              <input type="number" min={1} aria-label="N" data-testid="set-top-n" value={topN} onChange={(e) => setTopN(Math.max(1, Math.round(Number(e.target.value) || 1)))} style={{ width: 60 }} />
              <span>by</span>
              <select aria-label="Measure" data-testid="set-top-field" value={topField} onChange={(e) => setTopField(e.target.value)}>
                {measures.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <select aria-label="Aggregation" data-testid="set-top-agg" value={topAgg} onChange={(e) => setTopAgg(e.target.value)}>
                {['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNTD', 'MEDIAN'].map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
          )}

          <div
            id="set-general-panel"
            role="tabpanel"
            aria-label="General"
            hidden={tab !== 'general'}
          >
            <input
              type="search"
              className="td-input"
              aria-label="Search members"
              placeholder="Search members"
              data-testid="set-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />

            <div className="td-row">
              <button
                type="button"
                className="td-btn"
                data-testid="set-all"
                onClick={() => setSelected(new Set(members))}
              >
                All
              </button>
              <button
                type="button"
                className="td-btn"
                data-testid="set-none"
                onClick={() => setSelected(new Set())}
              >
                None
              </button>
            </div>

            <div className="td-list" data-testid="set-members" style={{ maxHeight: 220, overflowY: 'auto' }}>
              {visibleMembers.map((member, index) => (
                <label
                  key={`${member}-${index}`}
                  className={
                    selected.has(member)
                      ? 'td-item td-item-selected'
                      : 'td-item'
                  }
                >
                  <input
                    type="checkbox"
                    data-testid={`set-member-${member}`}
                    checked={selected.has(member)}
                    onChange={() => toggleMember(member)}
                  />
                  <span>{member}</span>
                </label>
              ))}
              {visibleMembers.length === 0 && (
                <div className="td-item td-muted">No matching members</div>
              )}
            </div>

            <label className="td-row">
              <input
                type="checkbox"
                data-testid="set-exclude"
                checked={exclude}
                onChange={(event) => setExclude(event.target.checked)}
              />
              <span>Exclude</span>
            </label>

            <div className="td-muted" aria-live="polite">
              {selected.size} of {members.length} members selected
            </div>
          </div>
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="set-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="set-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
