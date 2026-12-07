// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { FontSpec } from '../types';
import './dialogs.css';

const FAMILIES = ['ChartLane Book', 'Arial', 'Helvetica', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana'];

export interface TextFormat {
  title?: string;
  titleFont?: FontSpec;
  labelFont?: FontSpec;
}

/** Style of a card's title and its text (legend, filter and parameter cards): title text, title font, label font. */
export function fontStyle(font: FontSpec | undefined): Record<string, string | number> {
  const style: Record<string, string | number> = {};
  if (!font) return style;
  if (font.family) style.fontFamily = font.family;
  if (font.size !== undefined) style.fontSize = font.size;
  if (font.color) style.color = font.color;
  if (font.bold !== undefined) style.fontWeight = font.bold ? 700 : 400;
  if (font.italic !== undefined) style.fontStyle = font.italic ? 'italic' : 'normal';
  return style;
}

function FontFields({ prefix, font, onChange }: { prefix: string; font: FontSpec | undefined; onChange: (next: FontSpec | undefined) => void }) {
  const set = (patch: Partial<FontSpec>) => {
    const merged: FontSpec = { ...(font ?? {}), ...patch };
    for (const key of Object.keys(merged) as Array<keyof FontSpec>) if (merged[key] === undefined || merged[key] === '') delete merged[key];
    onChange(Object.keys(merged).length ? merged : undefined);
  };
  return (
    <>
      <div className="td-row">
        <label className="td-label" htmlFor={`${prefix}-family`}>Family</label>
        <select id={`${prefix}-family`} className="td-input" data-testid={`${prefix}-family`} value={font?.family ?? ''} onChange={(event) => set({ family: event.target.value || undefined })}>
          <option value="">Default</option>
          {FAMILIES.map((family) => (
            <option key={family} value={family}>{family === 'ChartLane Book' ? 'ChartLane Book' : family}</option>
          ))}
        </select>
        <label className="td-label" htmlFor={`${prefix}-size`}>Size</label>
        <input id={`${prefix}-size`} type="number" min={1} className="td-input" data-testid={`${prefix}-size`} value={font?.size ?? ''} onChange={(event) => set({ size: event.target.value === '' ? undefined : Number(event.target.value) })} />
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor={`${prefix}-color`}>Colour</label>
        <input id={`${prefix}-color`} type="text" className="td-input" data-testid={`${prefix}-color`} placeholder="#000000" value={font?.color ?? ''} onChange={(event) => set({ color: event.target.value || undefined })} />
        <label className="td-label"><input type="checkbox" data-testid={`${prefix}-bold`} checked={Boolean(font?.bold)} onChange={(event) => set({ bold: event.target.checked })} /> Bold</label>
        <label className="td-label"><input type="checkbox" data-testid={`${prefix}-italic`} checked={Boolean(font?.italic)} onChange={(event) => set({ italic: event.target.checked })} /> Italic</label>
      </div>
    </>
  );
}

export function TextFormatDialog({
  heading,
  value,
  defaultTitle,
  onSave,
  onClose,
}: {
  heading: string;
  value: TextFormat;
  defaultTitle: string;
  onSave: (value: TextFormat) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TextFormat>({ ...value });
  return (
    <div className="td-overlay">
      <div className="td-dialog" role="dialog" aria-modal="true" aria-label={heading} data-testid="text-format-dialog">
        <div className="td-head">
          <h2>{heading}</h2>
          <button type="button" className="td-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="td-body">
          <h3>Title</h3>
          <div className="td-row">
            <label className="td-label" htmlFor="tf-title">Text</label>
            <input id="tf-title" type="text" className="td-input" data-testid="tf-title" placeholder={defaultTitle} value={draft.title ?? ''} onChange={(event) => setDraft({ ...draft, title: event.target.value || undefined })} />
          </div>
          <FontFields prefix="tf-title-font" font={draft.titleFont} onChange={(titleFont) => setDraft({ ...draft, titleFont })} />
          <h3>Text</h3>
          <FontFields prefix="tf-label-font" font={draft.labelFont} onChange={(labelFont) => setDraft({ ...draft, labelFont })} />
        </div>
        <div className="td-foot">
          <button type="button" className="td-btn" data-testid="tf-reset" style={{ marginRight: 'auto' }} onClick={() => setDraft({})}>Reset</button>
          <button type="button" className="td-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="td-btn td-btn-primary" data-testid="tf-save" onClick={() => onSave(draft)}>Save</button>
        </div>
      </div>
    </div>
  );
}
