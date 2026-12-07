// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { Datasource } from '../types';

/** Replace Data Source: sheets that use `current` read the chosen source instead; fields are matched by name. */
export function ReplaceSourceDialog({
  current,
  sources,
  onReplace,
  onClose,
}: {
  current: Datasource;
  sources: Datasource[];
  onReplace: (toId: string) => void;
  onClose: () => void;
}) {
  const options = sources.filter((source) => source.id !== current.id);
  const [target, setTarget] = useState(options[0]?.id ?? '');
  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 1000, display: 'grid', placeItems: 'center' }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Replace Data Source"
        style={{ background: '#fff', padding: 16, minWidth: 320, border: '1px solid #bbb', borderRadius: 4 }}
      >
        <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Replace Data Source</h2>
        <p style={{ margin: '0 0 8px' }}>
          Sheets that use <strong>{current.name}</strong> will use the new source. Fields are matched by name.
        </p>
        {options.length === 0 ? (
          <p>There is no other data source in this workbook.</p>
        ) : (
          <label>
            Replacement{' '}
            <select aria-label="Replacement data source" value={target} onChange={(event) => setTarget(event.target.value)}>
              {options.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <footer style={{ marginTop: 12, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={!target} onClick={() => onReplace(target)}>
            OK
          </button>
        </footer>
      </section>
    </div>
  );
}
