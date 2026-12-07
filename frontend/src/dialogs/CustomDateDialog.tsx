// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { useStore } from '../store';
import './dialogs.css';

const DETAILS = [
  ['Years', 'year'],
  ['Quarters', 'quarter'],
  ['Months', 'month'],
  ['Weeks', 'week'],
  ['Days', 'day'],
  ['Hours', 'hour'],
  ['Minutes', 'minute'],
  ['Seconds', 'second'],
] as const;

/** The formula of a custom date: DATEPART for a Date Part (an integer), DATETRUNC for a Date Value (an exact date). */
export function customDateFormula(field: string, unit: string, mode: 'part' | 'value'): string {
  const ref = `[${field.replace(/]/g, ']]')}]`;
  return mode === 'part' ? `DATEPART('${unit}', ${ref})` : `DATETRUNC('${unit}', ${ref})`;
}

/** Create > Custom Date…: Name, Detail (Years … Seconds) and Date Part / Date Value, creating a calculated field. */
export function CustomDateDialog({ field, datasource, onClose }: { field: string; datasource: string; onClose: () => void }) {
  const calcs = useStore((state) => state.workbook.calcs);
  const addCalc = useStore((state) => state.addCalc);
  const [unit, setUnit] = useState<string>('month');
  const [mode, setMode] = useState<'part' | 'value'>('value');
  const label = DETAILS.find(([, value]) => value === unit)?.[0] ?? unit;
  const [name, setName] = useState(`${field} (${label})`);
  const [edited, setEdited] = useState(false);
  const taken = calcs.some((calc) => calc.name.toLowerCase() === name.trim().toLowerCase());
  const ok = name.trim() !== '' && !taken;

  return (
    <div className="td-overlay" data-testid="custom-date-overlay">
      <div className="td-dialog" role="dialog" aria-modal="true" aria-label="Create Custom Date" style={{ maxWidth: 420 }}>
        <div className="td-head"><h2>Create Custom Date</h2></div>
        <div className="td-body">
          <label className="td-label">
            Name
            <input className="td-input" data-testid="custom-date-name" value={name} onChange={(event) => { setName(event.target.value); setEdited(true); }} />
          </label>
          {taken && <div className="td-muted">A field with this name exists.</div>}
          <label className="td-label">
            Detail
            <select
              className="td-input"
              data-testid="custom-date-detail"
              value={unit}
              onChange={(event) => {
                const next = event.target.value;
                setUnit(next);
                if (!edited) setName(`${field} (${DETAILS.find(([, value]) => value === next)?.[0] ?? next})`);
              }}
            >
              {DETAILS.map(([text, value]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
          <div className="td-row">
            <label className="td-label"><input type="radio" name="custom-date-mode" data-testid="custom-date-part" checked={mode === 'part'} onChange={() => setMode('part')} /> Date Part</label>
            <label className="td-label"><input type="radio" name="custom-date-mode" data-testid="custom-date-value" checked={mode === 'value'} onChange={() => setMode('value')} /> Date Value</label>
          </div>
        </div>
        <div className="td-foot">
          <button type="button" className="td-btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="custom-date-ok"
            disabled={!ok}
            onClick={() => {
              addCalc({ datasource, name: name.trim(), formula: customDateFormula(field, unit, mode) });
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
