// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { Union } from './types';

export interface UnionCandidate {
  id: string;
  name: string;
  /** The root table: already the first member of the union, shown ticked and fixed. */
  locked?: boolean;
}

export interface UnionDialogProps {
  union: Union;
  candidates: UnionCandidate[];
  onSave(union: Union): void;
  onDelete(): void;
  onClose(): void;
}

type UnionMode = 'specific' | 'wildcard';

export function UnionDialog({
  union,
  candidates,
  onSave,
  onDelete,
  onClose,
}: UnionDialogProps) {
  // Keep the editing state separate from Union. Union is a discriminated union:
  // while editing, users may switch modes before the saved value is valid.
  const [mode, setMode] = useState<UnionMode>(
    union.wildcard ? 'wildcard' : 'specific',
  );
  const [tables, setTables] = useState<string[]>(() => [
    ...(union.tables ?? []),
  ]);
  const [pattern, setPattern] = useState<string>(
    () => union.wildcard?.pattern ?? '',
  );
  const [folder, setFolder] = useState<string>(
    () => union.wildcard?.folder ?? '',
  );
  const [addSourceColumn, setAddSourceColumn] = useState<boolean>(
    union.addSourceColumn,
  );

  function toggleTable(tableId: string, checked: boolean): void {
    setTables((current) => {
      if (checked) {
        return current.includes(tableId) ? current : [...current, tableId];
      }
      return current.filter((id) => id !== tableId);
    });
  }

  function save(): void {
    if (mode === 'specific') {
      onSave({
        id: union.id,
        tables: [...tables],
        addSourceColumn,
      });
      return;
    }

    const trimmedFolder = folder.trim();
    onSave({
      id: union.id,
      wildcard: {
        pattern: pattern.trim(),
        ...(trimmedFolder ? { folder: trimmedFolder } : {}),
      },
      addSourceColumn,
    });
  }

  return (
    <div className="ds-m-dialog-backdrop">
      <section
        className="ds-m-dialog ds-m-union-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-m-union-dialog-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="ds-m-dialog-header">
          <h2 id="ds-m-union-dialog-title" className="ds-m-dialog-title">
            Union
          </h2>
          <p className="ds-m-dialog-subtitle">
            Combine rows from tables with matching columns.
          </p>
        </header>

        <div className="ds-m-dialog-body">
          <div
            className="ds-m-tabs"
            role="tablist"
            aria-label="Union mode"
          >
            <button
              id="ds-m-union-specific-tab"
              type="button"
              role="tab"
              aria-selected={mode === 'specific'}
              aria-controls="ds-m-union-specific-panel"
              className={`ds-m-tab${
                mode === 'specific' ? ' ds-m-is-selected' : ''
              }`}
              onClick={() => setMode('specific')}
            >
              Specific (manual)
            </button>
            <button
              id="ds-m-union-wildcard-tab"
              type="button"
              role="tab"
              aria-selected={mode === 'wildcard'}
              aria-controls="ds-m-union-wildcard-panel"
              className={`ds-m-tab${
                mode === 'wildcard' ? ' ds-m-is-selected' : ''
              }`}
              onClick={() => setMode('wildcard')}
            >
              Wildcard (automatic)
            </button>
          </div>

          {mode === 'specific' ? (
            <div
              id="ds-m-union-specific-panel"
              className="ds-m-tab-panel"
              role="tabpanel"
              aria-labelledby="ds-m-union-specific-tab"
            >
              <fieldset className="ds-m-union-candidates">
                <legend className="ds-m-section-title">Tables to union</legend>
                {candidates.length === 0 ? (
                  <p className="ds-m-empty-message">
                    No other physical tables are available.
                  </p>
                ) : (
                  candidates.map((candidate) => (
                    <label
                      className="ds-m-check-row"
                      key={candidate.id}
                    >
                      <input
                        type="checkbox"
                        disabled={candidate.locked}
                        checked={candidate.locked || tables.includes(candidate.id)}
                        onChange={(event) =>
                          toggleTable(candidate.id, event.target.checked)
                        }
                      />
                      <span>{candidate.name}{candidate.locked ? ' (first member)' : ''}</span>
                    </label>
                  ))
                )}
              </fieldset>
            </div>
          ) : (
            <div
              id="ds-m-union-wildcard-panel"
              className="ds-m-tab-panel"
              role="tabpanel"
              aria-labelledby="ds-m-union-wildcard-tab"
            >
              <div className="ds-m-form-field">
                <label htmlFor="ds-m-union-pattern">Pattern</label>
                <input
                  id="ds-m-union-pattern"
                  className="ds-m-text-input"
                  type="text"
                  value={pattern}
                  placeholder="sales_* or *.csv"
                  autoComplete="off"
                  onChange={(event) => setPattern(event.target.value)}
                />
                <p className="ds-m-field-help">
                  Use * to match tables automatically.
                </p>
              </div>
              <div className="ds-m-form-field">
                <label htmlFor="ds-m-union-folder">Folder (optional)</label>
                <input
                  id="ds-m-union-folder"
                  className="ds-m-text-input"
                  type="text"
                  value={folder}
                  placeholder="Optional folder"
                  autoComplete="off"
                  onChange={(event) => setFolder(event.target.value)}
                />
              </div>
            </div>
          )}

          <label className="ds-m-check-row ds-m-source-column">
            <input
              type="checkbox"
              checked={addSourceColumn}
              onChange={(event) =>
                setAddSourceColumn(event.target.checked)
              }
            />
            <span>Add source column (Table Name)</span>
          </label>
        </div>

        <footer className="ds-m-dialog-footer">
          <button
            type="button"
            className="ds-m-danger-button"
            onClick={onDelete}
          >
            Delete
          </button>
          <div className="ds-m-dialog-actions">
            <button
              type="button"
              className="ds-m-secondary-button"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ds-m-primary-button"
              onClick={save}
            >
              OK
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export default UnionDialog;
