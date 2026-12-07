// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { Hierarchy } from '../types';
import './dialogs.css';

interface HierarchyDialogProps {
  dimensions: string[];
  initial?: Hierarchy;
  seedField?: string;
  /** Levels to start with, e.g. when one dimension was dropped on another. */
  seedLevels?: string[];
  onSave: (hierarchy: Hierarchy) => void;
  onClose: () => void;
}

export function HierarchyDialog({
  dimensions,
  initial,
  seedField,
  seedLevels,
  onSave,
  onClose,
}: HierarchyDialogProps) {
  const [name, setName] = useState(
    () =>
      initial?.name ??
      (seedField ? `${seedField} Hierarchy` : 'Hierarchy'),
  );
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [levels, setLevels] = useState<string[]>(() =>
    seedLevels?.length
      ? [...seedLevels]
      : seedField
        ? [seedField]
        : [...(initial?.levels ?? [])],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const availableDimensions = Array.from(new Set(dimensions)).filter(
    (dimension) => !levels.includes(dimension),
  );
  const trimmedName = name.trim();
  const canSave = trimmedName.length > 0 && levels.length >= 2;

  const addLevel = (dimension: string) => {
    if (!dimension) {
      return;
    }

    setLevels((current) =>
      current.includes(dimension) ? current : [...current, dimension],
    );
  };

  const moveLevel = (index: number, offset: number) => {
    setLevels((current) => {
      const target = index + offset;
      if (index < 0 || index >= current.length || target < 0 || target >= current.length) {
        return current;
      }

      const next = [...current];
      const level = next[index];
      next[index] = next[target];
      next[target] = level;
      return next;
    });
  };

  const dragLevel = (from: number, to: number) => {
    setLevels((current) => {
      const next = [...current];
      const [level] = next.splice(from, 1);
      next.splice(to, 0, level!);
      return next;
    });
  };

  const removeLevel = (index: number) => {
    setLevels((current) => current.filter((_, levelIndex) => levelIndex !== index));
  };

  const save = () => {
    if (canSave) {
      onSave({ name: trimmedName, levels: [...levels] });
    }
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hierarchy-dialog-title"
      >
        <div className="td-head">
          <h2 id="hierarchy-dialog-title">Create Hierarchy</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="hier-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="td-body">
          <label className="td-label" htmlFor="hierarchy-name">
            Name
          </label>
          <input
            id="hierarchy-name"
            type="text"
            className="td-input"
            data-testid="hier-name"
            value={name}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
          {!trimmedName && <div className="td-error">Enter a hierarchy name.</div>}

          <div className="td-label" style={{ marginTop: 12 }}>
            Levels
          </div>
          <ol className="td-list" aria-label="Hierarchy levels">
            {levels.map((level, index) => (
              <li
                draggable
                style={{ cursor: 'grab' }}
                onDragStart={() => setDragFrom(index)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragFrom !== null && dragFrom !== index) dragLevel(dragFrom, index);
                  setDragFrom(null);
                }}
                onDragEnd={() => setDragFrom(null)}
                key={`${level}-${index}`}
                className="td-item td-row"
                data-testid={`hier-level-${index}`}
              >
                <span style={{ flex: 1 }}>{level}</span>
                <button
                  type="button"
                  className="td-btn"
                  data-testid={`hier-up-${index}`}
                  aria-label={`Move ${level} up`}
                  title="Move up"
                  disabled={index === 0}
                  onClick={() => moveLevel(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="td-btn"
                  data-testid={`hier-down-${index}`}
                  aria-label={`Move ${level} down`}
                  title="Move down"
                  disabled={index === levels.length - 1}
                  onClick={() => moveLevel(index, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="td-btn"
                  data-testid={`hier-remove-${index}`}
                  aria-label={`Remove ${level}`}
                  onClick={() => removeLevel(index)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>

          {levels.length === 0 && (
            <div className="td-muted">No levels added yet.</div>
          )}

          <div className="td-row" style={{ marginTop: 8 }}>
            <select
              className="td-input"
              data-testid="hier-add"
              aria-label="Add hierarchy level"
              value=""
              disabled={availableDimensions.length === 0}
              onChange={(event) => addLevel(event.target.value)}
            >
              <option value="">Add dimension…</option>
              {availableDimensions.map((dimension) => (
                <option key={dimension} value={dimension}>
                  {dimension}
                </option>
              ))}
            </select>
          </div>

          {levels.length < 2 && (
            <div className="td-muted">Add at least two levels to save.</div>
          )}
          {availableDimensions.length === 0 && dimensions.length > 0 && (
            <div className="td-muted">All dimensions are already used.</div>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="hier-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="hier-save"
            disabled={!canSave}
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
