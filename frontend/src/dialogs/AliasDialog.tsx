// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import './dialogs.css';

interface AliasDialogProps {
  field: string;
  members: string[];
  aliases: Record<string, string>;
  onSave: (aliases: Record<string, string>) => void;
  onClose: () => void;
}

export function AliasDialog({
  field,
  members,
  aliases,
  onSave,
  onClose,
}: AliasDialogProps) {
  const [draft, setDraft] = useState<Record<string, string>>(() => ({
    ...aliases,
  }));

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const updateAlias = (member: string, value: string) => {
    setDraft((current) => ({ ...current, [member]: value }));
  };

  const resetAlias = (member: string) => {
    setDraft((current) => ({ ...current, [member]: '' }));
  };

  const save = () => {
    const result: Record<string, string> = {};

    for (const member of members) {
      const alias = (draft[member] ?? '').trim();
      if (alias && alias !== member) {
        result[member] = alias;
      }
    }

    onSave(result);
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alias-dialog-title"
      >
        <div className="td-head">
          <h2 id="alias-dialog-title">Edit Aliases [{field}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="alias-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <div className="td-list">
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th scope="col" style={{ textAlign: 'left' }}>
                    Member
                  </th>
                  <th scope="col" style={{ textAlign: 'left' }}>
                    Alias
                  </th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr
                    key={member}
                    className="td-item"
                    data-testid={`alias-row-${member}`}
                  >
                    <td>{member}</td>
                    <td>
                      <div className="td-row">
                        <input
                          type="text"
                          className="td-input"
                          data-testid={`alias-input-${member}`}
                          aria-label={`Alias for ${member}`}
                          placeholder={member}
                          value={draft[member] ?? ''}
                          onChange={(event) =>
                            updateAlias(member, event.target.value)
                          }
                        />
                        <button
                          type="button"
                          className="td-btn"
                          data-testid={`alias-reset-${member}`}
                          aria-label={`Reset alias for ${member}`}
                          title={`Reset alias for ${member}`}
                          onClick={() => resetAlias(member)}
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                          Reset
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {members.length === 0 && (
              <div className="td-muted">No members available.</div>
            )}
          </div>
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="alias-clear-all"
            style={{ marginRight: 'auto' }}
            onClick={() => setDraft({})}
          >
            Clear Aliases
          </button>
          <button
            type="button"
            className="td-btn"
            data-testid="alias-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="alias-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
