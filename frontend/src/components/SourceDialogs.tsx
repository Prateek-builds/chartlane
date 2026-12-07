// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { BlendSpec } from '../types';

const backdrop = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 1000, display: 'grid', placeItems: 'center' } as const;
const panel = { background: '#fff', padding: 16, minWidth: 360, border: '1px solid #bbb', borderRadius: 4 } as const;

/** Rename Data Source. */
export function RenameSourceDialog({ name, onRename, onClose }: { name: string; onRename: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(name);
  return (
    <div style={backdrop} onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <section role="dialog" aria-modal="true" aria-label="Rename Data Source" style={panel}>
        <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Rename Data Source</h2>
        <input aria-label="Data source name" autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
        <footer style={{ marginTop: 12, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" disabled={!value.trim()} onClick={() => onRename(value.trim())}>OK</button>
        </footer>
      </section>
    </div>
  );
}

/** Data > Edit Blend Relationships: the link fields between the primary and each secondary source. */
export function BlendDialog({
  blend,
  names,
  fields,
  onSave,
  onClose,
}: {
  blend: BlendSpec;
  names: Record<string, string>;
  fields: Record<string, string[]>;
  onSave: (blend: BlendSpec | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<BlendSpec>(() => structuredClone(blend));
  const label = (id: string) => names[id] ?? id;
  const update = (si: number, links: BlendSpec['secondaries'][number]['links']) =>
    setDraft({ ...draft, secondaries: draft.secondaries.map((s, i) => (i === si ? { ...s, links } : s)) });
  return (
    <div style={backdrop} onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <section role="dialog" aria-modal="true" aria-label="Blend Relationships" style={panel}>
        <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Blend Relationships</h2>
        <p style={{ margin: '0 0 8px' }}>Primary data source: <strong>{label(draft.primary)}</strong></p>
        {draft.secondaries.map((secondary, si) => (
          <fieldset key={secondary.datasource} style={{ marginBottom: 8 }}>
            <legend>Secondary: {label(secondary.datasource)}</legend>
            {secondary.links.length === 0 ? <p>No linking fields.</p> : null}
            {secondary.links.map((link, li) => (
              <div key={li} data-testid="blend-link" style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4 }}>
                <input
                  type="checkbox"
                  aria-label={`Link ${li + 1} active`}
                  checked={link.active}
                  onChange={(event) => update(si, secondary.links.map((l, i) => (i === li ? { ...l, active: event.target.checked } : l)))}
                />
                <select
                  aria-label={`Link ${li + 1} primary field`}
                  value={link.primaryField}
                  onChange={(event) => update(si, secondary.links.map((l, i) => (i === li ? { ...l, primaryField: event.target.value } : l)))}
                >
                  <option value="">Primary field</option>
                  {(fields[draft.primary] ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <span aria-hidden="true">=</span>
                <select
                  aria-label={`Link ${li + 1} secondary field`}
                  value={link.secondaryField}
                  onChange={(event) => update(si, secondary.links.map((l, i) => (i === li ? { ...l, secondaryField: event.target.value } : l)))}
                >
                  <option value="">Secondary field</option>
                  {(fields[secondary.datasource] ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <button type="button" aria-label={`Remove link ${li + 1}`} onClick={() => update(si, secondary.links.filter((_, i) => i !== li))}>×</button>
              </div>
            ))}
            <button type="button" onClick={() => update(si, [...secondary.links, { primaryField: '', secondaryField: '', active: true }])}>Add link</button>{' '}
            <button type="button" onClick={() => setDraft({ ...draft, secondaries: draft.secondaries.filter((_, i) => i !== si) })}>Remove secondary</button>
          </fieldset>
        ))}
        <footer style={{ marginTop: 12, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>Cancel</button>
          <button
            type="button"
            onClick={() => {
              const clean = {
                ...draft,
                secondaries: draft.secondaries.map((s) => ({ ...s, links: s.links.filter((l) => l.primaryField && l.secondaryField) })),
              };
              onSave(clean.secondaries.length ? clean : null);
            }}
          >
            OK
          </button>
        </footer>
      </section>
    </div>
  );
}
