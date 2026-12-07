// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Agg, FieldMeta, FieldRole, FieldType } from '../types';
import './dialogs.css';

interface FieldPropsDialogProps {
  field: string;
  role: 'dimension' | 'measure';
  type: string;
  meta: FieldMeta;
  onSave: (patch: Partial<FieldMeta>) => void;
  onClose: () => void;
}

export function FieldPropsDialog({
  field,
  role,
  type,
  meta,
  onSave,
  onClose,
}: FieldPropsDialogProps) {
  const originalCaption = meta.caption ?? field;
  const originalComment = meta.comment ?? '';
  const originalFolder = meta.folder ?? '';
  const originalRole = meta.role ?? role;
  const originalType = (meta.type ?? type) as FieldType;
  const originalAgg = meta.defaultAgg ?? 'SUM';
  const originalHidden = meta.hidden ?? false;

  const [caption, setCaption] = useState(originalCaption);
  const [comment, setComment] = useState(originalComment);
  const [folder, setFolder] = useState(originalFolder);
  const [draftRole, setDraftRole] = useState<FieldRole>(originalRole);
  const [draftType, setDraftType] = useState<FieldType>(originalType);
  const [defaultAgg, setDefaultAgg] = useState<Agg>(originalAgg);
  const [hidden, setHidden] = useState(originalHidden);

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
    const patch: Partial<FieldMeta> = {};

    if (caption !== originalCaption) {
      patch.caption = caption;
    }
    if (comment !== originalComment) {
      patch.comment = comment;
    }
    if (folder !== originalFolder) {
      patch.folder = folder;
    }
    if (draftRole !== originalRole) {
      patch.role = draftRole;
    }
    if (draftType !== originalType) {
      patch.type = draftType;
    }
    if (draftRole === 'measure' && defaultAgg !== originalAgg) {
      patch.defaultAgg = defaultAgg;
    }
    if (hidden !== originalHidden) {
      patch.hidden = hidden;
    }

    onSave(patch);
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="field-props-dialog-title"
      >
        <div className="td-head">
          <h2 id="field-props-dialog-title">Field properties [{field}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="fp-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="td-body">
          <div className="td-row">
            <label className="td-label" htmlFor="field-props-caption">
              Name/caption
            </label>
            <input
              id="field-props-caption"
              type="text"
              className="td-input"
              data-testid="fp-caption"
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
            />
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="field-props-comment">
              Comment
            </label>
            <textarea
              id="field-props-comment"
              className="td-input"
              data-testid="fp-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="field-props-folder">
              Folder
            </label>
            <input
              id="field-props-folder"
              type="text"
              className="td-input"
              data-testid="fp-folder"
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
            />
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="field-props-role">
              Role
            </label>
            <select
              id="field-props-role"
              className="td-input"
              data-testid="fp-role"
              value={draftRole}
              onChange={(event) =>
                setDraftRole(event.target.value as FieldRole)
              }
            >
              <option value="dimension">dimension</option>
              <option value="measure">measure</option>
            </select>
          </div>

          <div className="td-row">
            <label className="td-label" htmlFor="field-props-type">
              Data type
            </label>
            <select
              id="field-props-type"
              className="td-input"
              data-testid="fp-type"
              value={draftType}
              onChange={(event) =>
                setDraftType(event.target.value as FieldType)
              }
            >
              <option value="string">string</option>
              <option value="integer">integer</option>
              <option value="real">real</option>
              <option value="boolean">boolean</option>
              <option value="date">date</option>
              <option value="datetime">datetime</option>
            </select>
          </div>

          {draftRole === 'measure' && (
            <div className="td-row">
              <label className="td-label" htmlFor="field-props-agg">
                Default aggregation
              </label>
              <select
                id="field-props-agg"
                className="td-input"
                data-testid="fp-agg"
                value={defaultAgg}
                onChange={(event) =>
                  setDefaultAgg(event.target.value as Agg)
                }
              >
                <option value="SUM">SUM</option>
                <option value="AVG">AVG</option>
                <option value="MIN">MIN</option>
                <option value="MAX">MAX</option>
                <option value="COUNT">COUNT</option>
                <option value="COUNTD">COUNTD</option>
                <option value="MEDIAN">MEDIAN</option>
                <option value="ATTR">ATTR</option>
              </select>
            </div>
          )}

          <div className="td-row">
            <label className="td-label" htmlFor="field-props-hidden">
              Hidden
            </label>
            <input
              id="field-props-hidden"
              type="checkbox"
              data-testid="fp-hidden"
              checked={hidden}
              onChange={(event) => setHidden(event.target.checked)}
            />
          </div>
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="fp-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="fp-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
