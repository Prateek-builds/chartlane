// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import './dialogs.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Default Properties > Date Properties…: fiscal year start month and week start day. */
export function DateFieldPropsDialog({
  field,
  fiscalYearStart,
  weekStart,
  onSave,
  onClose,
}: {
  field: string;
  fiscalYearStart?: number;
  weekStart?: number;
  onSave: (value: { fiscalYearStart: number; weekStart: number }) => void;
  onClose: () => void;
}) {
  const [fiscal, setFiscal] = useState(fiscalYearStart ?? 1);
  const [week, setWeek] = useState(weekStart ?? 0);
  return (
    <div className="td-overlay" data-testid="date-props-overlay">
      <div className="td-dialog" role="dialog" aria-modal="true" aria-label="Date Properties" style={{ maxWidth: 380 }}>
        <div className="td-head"><h2>Date Properties [{field}]</h2></div>
        <div className="td-body">
          <label className="td-label">
            Fiscal year start
            <select className="td-input" data-testid="date-fiscal" value={fiscal} onChange={(event) => setFiscal(Number(event.target.value))}>
              {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
            </select>
          </label>
          <label className="td-label">
            Week starts on
            <select className="td-input" data-testid="date-week" value={week} onChange={(event) => setWeek(Number(event.target.value))}>
              {DAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
            </select>
          </label>
        </div>
        <div className="td-foot">
          <button type="button" className="td-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="td-btn td-btn-primary" data-testid="date-props-ok" onClick={() => { onSave({ fiscalYearStart: fiscal, weekStart: week }); onClose(); }}>OK</button>
        </div>
      </div>
    </div>
  );
}
