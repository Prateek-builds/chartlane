// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useState } from 'react';
import { fetchDistinct } from '../filters/FilterDialog';
import type { Filter } from '../types';

export interface DataSourceFilterDialogProps {
  fields: { name: string; type: string }[];
  /** A sample of the source's rows (columns in the same order as `fields`): the member list is drawn from it. */
  rows: unknown[][];
  filters: Filter[];
  /** The data source being edited, so the full member list can be queried. */
  datasource?: string;
  onSave: (filters: Filter[]) => void;
  onClose: () => void;
}

const NUMERIC = /int|real|float|double|decimal|number|numeric/i;
const DATE = /date|time/i;

function describe(filter: Filter): string {
  const name = filter.field.field;
  if (filter.kind === 'range') {
    return `${name}: ${filter.min ?? 'min'} to ${filter.max ?? 'max'}`;
  }
  if (filter.kind === 'wildcard') {
    return `${name} ${filter.wildcard?.match ?? 'contains'} "${filter.wildcard?.value ?? ''}"`;
  }
  const members = (filter.values ?? []).map(String).join(', ');
  return `${name}${filter.exclude ? ' excludes' : ':'} ${members}`;
}

type Tab = 'general' | 'wildcard';

/**
 * Tableau's "Edit Data Source Filters": a list of the filters with Add…, Edit and Remove. The editor is the same
 * layout as the worksheet filter dialog: a field list on the left; General (member list with search, All, None,
 * Exclude, or a range for numbers and dates) and Wildcard on the right. The result is a list of ordinary context
 * filters stored on the data source; run_sheet and the preview grid apply them.
 */
export function DataSourceFilterDialog({ fields, rows, filters, datasource, onSave, onClose }: DataSourceFilterDialogProps) {
  const [list, setList] = useState<Filter[]>(filters);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [field, setField] = useState(fields[0]?.name ?? '');
  const [tab, setTab] = useState<Tab>('general');
  const [kind, setKind] = useState<'categorical' | 'range'>('categorical');
  const [picked, setPicked] = useState<string[]>([]);
  const [exclude, setExclude] = useState(false);
  const [search, setSearch] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [match, setMatch] = useState<'contains' | 'starts_with' | 'ends_with' | 'exactly'>('contains');
  const [text, setText] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const column = fields.findIndex((f) => f.name === field);
  const members = useMemo(() => {
    if (column < 0) return [];
    const seen = new Set<string>();
    for (const row of rows) {
      const value = row[column];
      if (value !== null && value !== undefined) seen.add(String(value));
    }
    return Array.from(seen).sort();
  }, [rows, column]);
  // The member list: the preview sample first, then the full distinct list from the engine.
  const [fullMembers, setFullMembers] = useState<{ field: string; values: string[] } | null>(null);
  useEffect(() => {
    if (!field || !datasource || editing === null) return;
    let live = true;
    void fetchDistinct({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null } as never, {
      datasource,
      ignoreDatasourceFilters: true,
    }).then(
      (values) => live && setFullMembers({ field, values }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [field, datasource, editing]);
  const allMembers = fullMembers?.field === field ? fullMembers.values : members;
  const shown = allMembers.filter((m) => m.toLowerCase().includes(search.toLowerCase()));

  function chooseField(name: string) {
    setField(name);
    setPicked([]);
    setSearch('');
    const type = fields.find((f) => f.name === name)?.type ?? '';
    setKind(NUMERIC.test(type) || DATE.test(type) ? 'range' : 'categorical');
  }

  function startAdding() {
    chooseField(fields[0]?.name ?? '');
    setExclude(false);
    setMin('');
    setMax('');
    setText('');
    setTab('general');
    setEditing('new');
  }

  function startEditing(index: number) {
    const f = list[index]!;
    setField(f.field.field);
    setSearch('');
    setExclude(Boolean(f.exclude));
    setPicked((f.values ?? []).map(String));
    setMin(f.min == null ? '' : String(f.min));
    setMax(f.max == null ? '' : String(f.max));
    setKind(f.kind === 'range' ? 'range' : 'categorical');
    setMatch(f.wildcard?.match ?? 'contains');
    setText(f.wildcard?.value ?? '');
    setTab(f.kind === 'wildcard' ? 'wildcard' : 'general');
    setEditing(index);
  }

  const complete =
    tab === 'wildcard'
      ? text.trim() !== ''
      : kind === 'categorical'
        ? picked.length > 0
        : min.trim() !== '' || max.trim() !== '';

  function commit() {
    if (!field || !complete || editing === null) return;
    const base = { context: true, show: false };
    let next: Filter;
    if (tab === 'wildcard') {
      next = { ...base, field: { field, agg: 'NONE', discrete: true } as Filter['field'], kind: 'wildcard', wildcard: { match, value: text.trim() } };
    } else if (kind === 'categorical') {
      next = { ...base, field: { field, agg: 'NONE', discrete: true } as Filter['field'], kind: 'categorical', values: picked, exclude };
    } else {
      next = {
        ...base,
        field: { field, agg: 'NONE', discrete: false } as Filter['field'],
        kind: 'range',
        min: min.trim() === '' ? null : Number.isNaN(Number(min)) ? min.trim() : Number(min),
        max: max.trim() === '' ? null : Number.isNaN(Number(max)) ? max.trim() : Number(max),
      };
    }
    setList((current) => (editing === 'new' ? [...current, next] : current.map((f, i) => (i === editing ? next : f))));
    setEditing(null);
  }

  return (
    <div className="ds-modal-backdrop">
      <section className="ds-modal ds-filters-dialog" role="dialog" aria-modal="true" aria-labelledby="ds-dsf-title" style={{ minWidth: 560 }}>
        <header className="ds-modal-header">
          <h2 id="ds-dsf-title">Edit Data Source Filters</h2>
          <button type="button" className="ds-icon-button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="ds-modal-body">
          {editing === null ? (
            <>
              {list.length === 0 ? <p>No data source filters</p> : null}
              <ul data-testid="dsf-list" style={{ listStyle: 'none', padding: 0, margin: '0 0 12px' }}>
                {list.map((filter, index) => (
                  <li key={index} data-testid="dsf-row" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid #e4e4e4' }}>
                    <span style={{ flex: 1 }}>{describe(filter)}</span>
                    <button type="button" className="ds-button" data-testid="dsf-edit" aria-label={`Edit filter ${index + 1}`} onClick={() => startEditing(index)}>
                      Edit
                    </button>
                    <button type="button" className="ds-button" data-testid="dsf-remove" aria-label={`Remove filter ${index + 1}`} onClick={() => setList(list.filter((_, i) => i !== index))}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="ds-button" onClick={startAdding} disabled={fields.length === 0}>
                Add…
              </button>
            </>
          ) : (
            <div data-testid="dsf-editor" style={{ display: 'grid', gridTemplateColumns: '180px 1fr', gap: 12 }}>
              <ul aria-label="Fields" data-testid="dsf-fields" style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 280, overflowY: 'auto', border: '1px solid #d4d4d4' }}>
                {fields.map((f) => (
                  <li key={f.name}>
                    <button
                      type="button"
                      aria-pressed={f.name === field}
                      data-testid={`dsf-field-${f.name}`}
                      onClick={() => chooseField(f.name)}
                      style={{ width: '100%', textAlign: 'left', padding: '5px 8px', border: 0, background: f.name === field ? '#dbe7f3' : 'transparent', cursor: 'pointer' }}
                    >
                      {f.name}
                    </button>
                  </li>
                ))}
              </ul>
              <div>
                <div role="tablist" style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
                  {(['general', 'wildcard'] as const).map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`dsf-tab-${t}`} className="ds-button"
                      style={tab === t ? { fontWeight: 700, borderBottom: '2px solid #4e79a7' } : undefined}
                      onClick={() => setTab(t)}>
                      {t === 'general' ? 'General' : 'Wildcard'}
                    </button>
                  ))}
                </div>
                {tab === 'wildcard' ? (
                  <div data-testid="dsf-wildcard" style={{ display: 'flex', gap: 8 }}>
                    <select aria-label="Match" value={match} onChange={(e) => setMatch(e.target.value as typeof match)}>
                      <option value="contains">Contains</option>
                      <option value="starts_with">Starts with</option>
                      <option value="ends_with">Ends with</option>
                      <option value="exactly">Exactly matches</option>
                    </select>
                    <input aria-label="Value" value={text} onChange={(e) => setText(e.target.value)} />
                  </div>
                ) : kind === 'categorical' ? (
                  <div>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                      <input aria-label="Search values" placeholder="Search values" value={search} onChange={(e) => setSearch(e.target.value)} />
                      <button type="button" className="ds-button" data-testid="dsf-all" onClick={() => setPicked(allMembers)}>All</button>
                      <button type="button" className="ds-button" data-testid="dsf-none" onClick={() => setPicked([])}>None</button>
                      <button type="button" className="ds-button" onClick={() => setKind('range')}>Range…</button>
                    </div>
                    <div className="td-muted" data-testid="dsf-count" style={{ fontSize: 11, marginBottom: 2 }}>{shown.length} of {allMembers.length} values</div>
                    <div data-testid="dsf-members" style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid #d4d4d4', padding: 4 }}>
                      {shown.map((member) => (
                        <label key={member} style={{ display: 'block' }}>
                          <input type="checkbox" checked={picked.includes(member)} onChange={(event) => setPicked(event.target.checked ? [...picked, member] : picked.filter((m) => m !== member))} /> {member}
                        </label>
                      ))}
                    </div>
                    <label style={{ display: 'block', marginTop: 6 }}>
                      <input type="checkbox" checked={exclude} onChange={(event) => setExclude(event.target.checked)} /> Exclude selected values
                    </label>
                  </div>
                ) : (
                  <div data-testid="dsf-range" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <label>Minimum <input aria-label="Minimum" value={min} onChange={(event) => setMin(event.target.value)} /></label>
                    <label>Maximum <input aria-label="Maximum" value={max} onChange={(event) => setMax(event.target.value)} /></label>
                    <button type="button" className="ds-button" onClick={() => setKind('categorical')}>Select from list…</button>
                  </div>
                )}
                <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                  <button type="button" className="ds-button ds-button-primary" disabled={!complete} onClick={commit}>
                    Add filter
                  </button>
                  <button type="button" className="ds-button" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        <footer className="ds-modal-footer">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="ds-button-primary" onClick={() => onSave(list)}>
            OK
          </button>
        </footer>
      </section>
    </div>
  );
}
