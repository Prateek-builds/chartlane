// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useRef, useState } from 'react';
import type { Zone2 } from './spec2';
import { TextFormat } from './TextFormat';
import './EditTextDialog.css';

const INSERTS = ['<Sheet Name>', '<Dashboard Name>', '<Page Name>'] as const;

/** Tableau's Edit Text dialog for a dashboard text object. */
export function EditTextDialog({
  zone,
  onSave,
  onClose,
}: {
  zone: Zone2;
  onSave: (patch: Partial<Zone2>) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Zone2>(zone);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const patch = (next: Partial<Zone2>) => setDraft((current) => ({ ...current, ...next }));

  const insert = (token: string) => {
    const area = areaRef.current;
    const text = draft.text ?? '';
    const start = area?.selectionStart ?? text.length;
    const end = area?.selectionEnd ?? text.length;
    patch({ text: text.slice(0, start) + token + text.slice(end) });
  };

  const save = () => {
    const { text, fontSize, bold, italic, underline, color, align } = draft;
    onSave({ text, fontSize, bold, italic, underline, color, align });
    onClose();
  };

  return (
    <div className="edit-text__backdrop" onClick={(event) => event.stopPropagation()}>
      <div className="edit-text" role="dialog" aria-label="Edit Text" aria-modal="true">
        <h2>Edit Text</h2>
        <div className="edit-text__toolbar">
          <TextFormat zone={draft} onChange={patch} />
          <button
            type="button"
            aria-label="Underline"
            aria-pressed={draft.underline === true}
            onClick={() => patch({ underline: !draft.underline })}
          >
            U
          </button>
          <select
            aria-label="Insert"
            value=""
            onChange={(event) => {
              if (event.target.value) insert(event.target.value);
            }}
          >
            <option value="">Insert</option>
            {INSERTS.map((token) => (
              <option key={token} value={token}>
                {token}
              </option>
            ))}
          </select>
        </div>
        <textarea
          ref={areaRef}
          aria-label="Text content"
          rows={6}
          autoFocus
          value={draft.text ?? ''}
          style={{
            fontSize: draft.fontSize ?? 12,
            fontWeight: draft.bold ? 'bold' : undefined,
            fontStyle: draft.italic ? 'italic' : undefined,
            textDecoration: draft.underline ? 'underline' : undefined,
            color: draft.color,
            textAlign: draft.align ?? 'left',
          }}
          onChange={(event) => patch({ text: event.target.value })}
        />
        <div className="edit-text__footer">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="edit-text__ok" onClick={save}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
