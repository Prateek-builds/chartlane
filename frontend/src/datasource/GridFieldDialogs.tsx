// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { SEPARATORS, separatorLabel } from './splitField';
import type { SplitOff } from './splitField';

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="ds-modal-backdrop">
      <section className="ds-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="ds-modal-header">
          <h2>{title}</h2>
          <button type="button" className="ds-icon-button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="ds-modal-body">{children}</div>
      </section>
    </div>
  );
}

export function PromptDialog({
  title,
  label,
  initial,
  onOk,
  onClose,
}: {
  title: string;
  label: string;
  initial: string;
  onOk: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Modal title={title} onClose={onClose}>
      <label>
        {label} <input aria-label={label} value={value} autoFocus onChange={(event) => setValue(event.target.value)} />
      </label>
      <footer className="ds-modal-footer">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="ds-button-primary" disabled={value === ''} onClick={() => onOk(value)}>
          OK
        </button>
      </footer>
    </Modal>
  );
}

export function AliasesDialog({
  column,
  values,
  aliases,
  onSave,
  onClose,
}: {
  column: string;
  values: string[];
  aliases: Record<string, string>;
  onSave: (aliases: Record<string, string>) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(aliases);
  return (
    <Modal title={`Edit Aliases [${column}]`} onClose={onClose}>
      <table>
        <thead>
          <tr>
            <th>Value</th>
            <th>Alias</th>
          </tr>
        </thead>
        <tbody>
          {values.map((value) => (
            <tr key={value}>
              <td>{value}</td>
              <td>
                <input aria-label={`Alias for ${value}`} value={draft[value] ?? ''} placeholder={value} onChange={(event) => setDraft({ ...draft, [value]: event.target.value })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <footer className="ds-modal-footer">
        <button type="button" onClick={() => setDraft({})}>
          Clear Aliases
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="ds-button-primary"
          onClick={() => onSave(Object.fromEntries(Object.entries(draft).filter(([value, alias]) => alias !== '' && alias !== value)))}
        >
          OK
        </button>
      </footer>
    </Modal>
  );
}

export function CustomSplitDialog({
  column,
  detected,
  parts,
  onOk,
  onClose,
}: {
  column: string;
  detected: string | null;
  parts: (separator: string) => number;
  onOk: (choice: { separator: string; off: SplitOff; count: number }) => void;
  onClose: () => void;
}) {
  const [separator, setSeparator] = useState(detected ?? ',');
  const [off, setOff] = useState<SplitOff>('all');
  const [count, setCount] = useState(2);
  return (
    <Modal title={`Custom Split [${column}]`} onClose={onClose}>
      <p data-testid="split-detected">{detected !== null ? `Detected separator: ${separatorLabel(detected)}` : 'No separator detected'}</p>
      <label>
        Separator{' '}
        <input aria-label="Separator" value={separator} onChange={(event) => setSeparator(event.target.value)} />
      </label>
      <div role="group" aria-label="Common separators">
        {SEPARATORS.map((choice) => (
          <button key={choice.label} type="button" aria-pressed={separator === choice.value} onClick={() => setSeparator(choice.value)}>
            {choice.label}
          </button>
        ))}
      </div>
      <label>
        Split off{' '}
        <select aria-label="Split off" value={off} onChange={(event) => setOff(event.target.value as SplitOff)}>
          <option value="first">First</option>
          <option value="last">Last</option>
          <option value="all">All</option>
        </select>
      </label>
      <label>
        {off === 'all' ? 'Fields' : 'N fields'}{' '}
        <input
          type="number"
          aria-label="N fields"
          min={1}
          max={10}
          disabled={off === 'all'}
          value={off === 'all' ? (separator ? parts(separator) : 1) : count}
          onChange={(event) => setCount(Math.max(1, Math.min(10, Math.round(Number(event.target.value) || 1))))}
        />
      </label>
      <footer className="ds-modal-footer">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="ds-button-primary" disabled={separator === ''} onClick={() => onOk({ separator, off, count })}>
          OK
        </button>
      </footer>
    </Modal>
  );
}
