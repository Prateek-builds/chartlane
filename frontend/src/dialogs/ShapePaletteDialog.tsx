// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { SHAPE_OPTIONS, SHAPE_PALETTES, applyShapePalette, glyphFor } from '../shapes';
import './dialogs.css';

interface ShapePaletteDialogProps {
  members: string[];
  value: Record<string, string> | undefined;
  onSave: (value: Record<string, string> | undefined) => void;
  onClose: () => void;
}

export function ShapePaletteDialog({
  members,
  value,
  onSave,
  onClose,
}: ShapePaletteDialogProps) {
  const [draft, setDraft] = useState<Record<string, string>>(() => ({
    ...(value ?? {}),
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

  const save = () => {
    const result: Record<string, string> = {};

    for (const member of members) {
      const shape = draft[member];
      if (shape) {
        result[member] = shape;
      }
    }

    onSave(Object.keys(result).length > 0 ? result : undefined);
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shape-palette-dialog-title"
      >
        <div className="td-head">
          <h2 id="shape-palette-dialog-title">Edit Shapes</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="sp-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="td-body">
          <p className="td-muted">
            Choose a shape for each member, or use the automatic assignment.
          </p>
          <div className="td-row">
            <label className="td-label" htmlFor="shape-palette-select">Select Shape Palette</label>
            <select
              id="shape-palette-select"
              className="td-input"
              data-testid="sp-palette"
              defaultValue=""
              onChange={(event) => {
                if (event.target.value) setDraft(applyShapePalette(members, event.target.value));
              }}
            >
              <option value="">Custom</option>
              {SHAPE_PALETTES.map((palette) => (
                <option key={palette.id} value={palette.id}>{palette.label}</option>
              ))}
            </select>
          </div>
          {members.map((member, index) => {
            const selected = draft[member] ?? '';
            const selectId = `shape-palette-member-${index}`;

            return (
              <div
                key={`${member}-${index}`}
                className="td-row"
                data-testid={`sp-row-${member}`}
              >
                <label className="td-label" htmlFor={selectId}>
                  {member}
                </label>
                <select
                  id={selectId}
                  className="td-input"
                  data-testid={`sp-shape-${member}`}
                  aria-label={`Shape for ${member}`}
                  value={selected}
                  onChange={(event) => {
                    const shape = event.target.value;
                    setDraft((current) => {
                      const next = { ...current };
                      if (shape) {
                        next[member] = shape;
                      } else {
                        delete next[member];
                      }
                      return next;
                    });
                  }}
                >
                  <option value="">Automatic</option>
                  {SHAPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.glyph} {option.value}
                    </option>
                  ))}
                </select>
                <span aria-hidden="true" title={selected || 'Automatic'}>
                  {glyphFor(selected)}
                </span>
              </div>
            );
          })}
          {members.length === 0 && (
            <div className="td-muted">No members available.</div>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="sp-reset"
            style={{ marginRight: 'auto' }}
            onClick={() => setDraft({})}
          >
            Reset
          </button>
          <button
            type="button"
            className="td-btn"
            data-testid="sp-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="sp-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
