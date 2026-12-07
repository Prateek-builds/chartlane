// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { FontSpec } from '../types';
import './dialogs.css';

type BorderSpec = {
  color?: string;
  style?: string;
  width?: number;
};

type PaneFormat = {
  font?: FontSpec;
  shading?: string;
  border?: BorderSpec;
  lines?: boolean;
  banding?: boolean;
  zeroLines?: boolean;
  align?: 'left' | 'center' | 'right' | 'automatic';
  indent?: number;
  wrap?: boolean;
  colWidth?: number;
  rowHeight?: number;
  showTitle?: boolean;
  showCaption?: boolean;
  caption?: string;
  hideRowLabels?: boolean;
  hideColumnLabels?: boolean;
  /** Rows / Columns: the font of the axis titles, separate from the header labels' `font`. */
  titleFont?: FontSpec;
};

interface PaneFormatDialogProps {
  area: 'worksheet' | 'rows' | 'columns' | 'grid';
  value: PaneFormat;
  onSave: (value: object) => void;
  onClose: () => void;
  inline?: boolean;
}

const FAMILIES = [
  'ChartLane Book',
  'Arial',
  'Helvetica',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'Verdana',
];

function compact<T extends object>(input: T | undefined): T {
  const output = {} as T;
  for (const [key, value] of Object.entries(input ?? {})) {
    if (value !== undefined && value !== '') {
      Object.assign(output, { [key]: value });
    }
  }
  return output;
}

function parseNumber(raw: string): number | undefined {
  if (raw === '') return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalisePaneFormat(
  area: PaneFormatDialogProps['area'],
  draft: PaneFormat,
  shadingNone: boolean,
): PaneFormat {
  const output: PaneFormat = {};
  const font = compact<FontSpec>(draft.font);
  const border = compact<BorderSpec>(draft.border);

  if (Object.keys(font).length) output.font = font;
  const titleFont = compact<FontSpec>(draft.titleFont);
  if ((area === 'rows' || area === 'columns') && Object.keys(titleFont).length) output.titleFont = titleFont;
  if (!shadingNone && draft.shading?.trim()) {
    output.shading = draft.shading.trim();
  }
  if (Object.keys(border).length) output.border = border;

  if (draft.align !== undefined) output.align = draft.align;
  if (draft.indent !== undefined) output.indent = draft.indent;
  if (draft.wrap !== undefined) output.wrap = draft.wrap;
  if (draft.colWidth !== undefined) output.colWidth = draft.colWidth;
  if (draft.rowHeight !== undefined) output.rowHeight = draft.rowHeight;

  if (area === 'worksheet') {
    if (draft.showTitle !== undefined) output.showTitle = draft.showTitle;
    if (draft.showCaption !== undefined) {
      output.showCaption = draft.showCaption;
    }
    if (draft.caption !== undefined && draft.caption !== '') {
      output.caption = draft.caption;
    }
    if (draft.hideRowLabels !== undefined) {
      output.hideRowLabels = draft.hideRowLabels;
    }
    if (draft.hideColumnLabels !== undefined) {
      output.hideColumnLabels = draft.hideColumnLabels;
    }
  }

  if (area === 'grid') {
    for (const key of ['lines', 'banding', 'zeroLines'] as const) {
      const flag = draft[key];
      if (flag !== undefined) output[key] = flag;
    }
  }

  return output;
}

export function PaneFormatDialog({
  area,
  value,
  onSave,
  onClose,
  inline = false,
}: PaneFormatDialogProps) {
  const [draft, setDraft] = useState<PaneFormat>(() => ({ ...value }));
  const [shadingNone, setShadingNone] = useState(!value.shading);

  useEffect(() => {
    setDraft({ ...value });
    setShadingNone(!value.shading);
  }, [value]);

  useEffect(() => {
    if (inline) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inline, onClose]);

  const commit = (next: PaneFormat, nextShadingNone = shadingNone) => {
    setDraft(next);
    setShadingNone(nextShadingNone);
    if (inline) {
      onSave(normalisePaneFormat(area, next, nextShadingNone));
    }
  };

  const updateFont = (patch: Partial<FontSpec>) => {
    const next = { ...draft };
    const font = compact<FontSpec>({ ...draft.font, ...patch });
    if (Object.keys(font).length) next.font = font;
    else delete next.font;
    commit(next);
  };

  const updateTitleFont = (patch: Partial<FontSpec>) => {
    const next = { ...draft };
    const titleFont = compact<FontSpec>({ ...draft.titleFont, ...patch });
    if (Object.keys(titleFont).length) next.titleFont = titleFont;
    else delete next.titleFont;
    commit(next);
  };

  const updateBorder = (patch: Partial<BorderSpec>) => {
    const next = { ...draft };
    const border = compact<BorderSpec>({ ...draft.border, ...patch });
    if (Object.keys(border).length) next.border = border;
    else delete next.border;
    commit(next);
  };

  const changeShading = (raw: string) => {
    const color = raw.trim();
    const next = { ...draft };
    if (color) next.shading = color;
    else delete next.shading;
    commit(next, !color);
  };

  const toggleShadingNone = (checked: boolean) => {
    const next = { ...draft };
    if (checked) delete next.shading;
    commit(next, checked);
  };

  const setFlag = (
    key:
      | 'lines'
      | 'banding'
      | 'zeroLines'
      | 'wrap'
      | 'showTitle'
      | 'showCaption'
      | 'hideRowLabels'
      | 'hideColumnLabels',
    checked: boolean,
  ) => {
    const next: PaneFormat = { ...draft, [key]: checked };
    commit(next);
  };

  const changeAlign = (raw: string) => {
    const align = raw as PaneFormat['align'];
    const next = { ...draft };
    if (align) next.align = align;
    else delete next.align;
    commit(next);
  };

  const setNumber = (
    key: 'indent' | 'colWidth' | 'rowHeight',
    raw: string,
  ) => {
    const parsed = parseNumber(raw);
    const next = { ...draft };
    if (parsed === undefined) delete next[key];
    else Object.assign(next, { [key]: parsed });
    commit(next);
  };

  const changeCaption = (raw: string) => {
    const next = { ...draft };
    if (raw) next.caption = raw;
    else delete next.caption;
    commit(next);
  };

  const save = () => {
    onSave(normalisePaneFormat(area, draft, shadingNone));
  };

  const reset = () => {
    commit({}, true);
  };

  const font = draft.font ?? {};
  const titleFont = draft.titleFont ?? {};
  const border = draft.border ?? {};

  const body = (
    <div className="td-body">
      <h3>{area === 'rows' || area === 'columns' ? 'Header font' : 'Font'}</h3>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-font-family">Family</label>
        <select
          id="pf-font-family"
          className="td-input"
          data-testid="pf-font-family"
          value={font.family ?? ''}
          onChange={(event) =>
            updateFont({ family: event.target.value || undefined })
          }
        >
          <option value="">Default</option>
          {FAMILIES.map((family) => (
            <option key={family} value={family}>{family === 'ChartLane Book' ? 'ChartLane Book' : family}</option>
          ))}
        </select>
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-font-size">Size</label>
        <input
          id="pf-font-size"
          type="number"
          min={1}
          className="td-input"
          data-testid="pf-font-size"
          value={font.size ?? ''}
          onChange={(event) =>
            updateFont({ size: parseNumber(event.target.value) })
          }
        />
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-font-color">Colour</label>
        <input
          id="pf-font-color"
          type="text"
          className="td-input"
          data-testid="pf-font-color"
          placeholder="#000000"
          value={font.color ?? ''}
          onChange={(event) =>
            updateFont({ color: event.target.value || undefined })
          }
        />
        <input
          type="color"
          className="pf-swatch"
          data-testid="pf-font-color-swatch"
          aria-label="Pick colour"
          value={/^#[0-9a-fA-F]{6}$/.test(font.color ?? '') ? (font.color as string) : '#000000'}
          onChange={(event) => updateFont({ color: event.target.value })}
        />
      </div>
      <div className="td-row">
        <label className="td-label">
          <input
            type="checkbox"
            data-testid="pf-bold"
            checked={Boolean(font.bold)}
            onChange={(event) => updateFont({ bold: event.target.checked })}
          />
          Bold
        </label>
        <label className="td-label">
          <input
            type="checkbox"
            data-testid="pf-italic"
            checked={Boolean(font.italic)}
            onChange={(event) => updateFont({ italic: event.target.checked })}
          />
          Italic
        </label>
      </div>

      {(area === 'rows' || area === 'columns') && (
        <>
          <h3>Axis title font</h3>
          <div className="td-row">
            <label className="td-label" htmlFor="pf-title-family">Family</label>
            <select
              id="pf-title-family"
              className="td-input"
              data-testid="pf-title-family"
              value={titleFont.family ?? ''}
              onChange={(event) => updateTitleFont({ family: event.target.value || undefined })}
            >
              <option value="">Default</option>
              {FAMILIES.map((family) => (
                <option key={family} value={family}>{family === 'ChartLane Book' ? 'ChartLane Book' : family}</option>
              ))}
            </select>
          </div>
          <div className="td-row">
            <label className="td-label" htmlFor="pf-title-size">Size</label>
            <input
              id="pf-title-size"
              type="number"
              min={1}
              className="td-input"
              data-testid="pf-title-size"
              value={titleFont.size ?? ''}
              onChange={(event) => updateTitleFont({ size: parseNumber(event.target.value) })}
            />
          </div>
          <div className="td-row">
            <label className="td-label" htmlFor="pf-title-color">Colour</label>
            <input
              id="pf-title-color"
              type="text"
              className="td-input"
              data-testid="pf-title-color"
              placeholder="#000000"
              value={titleFont.color ?? ''}
              onChange={(event) => updateTitleFont({ color: event.target.value || undefined })}
            />
          </div>
          <div className="td-row">
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-title-bold"
                checked={Boolean(titleFont.bold)}
                onChange={(event) => updateTitleFont({ bold: event.target.checked })}
              />
              Bold
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-title-italic"
                checked={Boolean(titleFont.italic)}
                onChange={(event) => updateTitleFont({ italic: event.target.checked })}
              />
              Italic
            </label>
          </div>
        </>
      )}

      <h3>Shading</h3>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-shading">Colour</label>
        <input
          id="pf-shading"
          type="text"
          className="td-input"
          data-testid="pf-shading"
          placeholder="#ffffff"
          value={draft.shading ?? ''}
          onChange={(event) => changeShading(event.target.value)}
        />
        <input
          type="color"
          className="pf-swatch"
          data-testid="pf-shading-swatch"
          aria-label="Pick colour"
          value={/^#[0-9a-fA-F]{6}$/.test(draft.shading ?? '') ? (draft.shading as string) : '#000000'}
          onChange={(event) => changeShading(event.target.value)}
        />
        <label className="td-label">
          <input
            type="checkbox"
            data-testid="pf-shading-none"
            checked={shadingNone}
            onChange={(event) => toggleShadingNone(event.target.checked)}
          />
          None
        </label>
      </div>

      <h3>Border</h3>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-border-color">Colour</label>
        <input
          id="pf-border-color"
          type="text"
          className="td-input"
          data-testid="pf-border-color"
          placeholder="#000000"
          value={border.color ?? ''}
          onChange={(event) =>
            updateBorder({ color: event.target.value || undefined })
          }
        />
        <input
          type="color"
          className="pf-swatch"
          data-testid="pf-border-color-swatch"
          aria-label="Pick colour"
          value={/^#[0-9a-fA-F]{6}$/.test(border.color ?? '') ? (border.color as string) : '#000000'}
          onChange={(event) => updateBorder({ color: event.target.value })}
        />
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-border-style">Style</label>
        <select
          id="pf-border-style"
          className="td-input"
          data-testid="pf-border-style"
          value={border.style ?? 'none'}
          onChange={(event) => updateBorder({ style: event.target.value })}
        >
          {['none', 'solid', 'dashed', 'dotted'].map((style) => (
            <option key={style} value={style}>{style}</option>
          ))}
        </select>
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-border-width">Width</label>
        <input
          id="pf-border-width"
          type="number"
          min={0}
          className="td-input"
          data-testid="pf-border-width"
          value={border.width ?? ''}
          onChange={(event) =>
            updateBorder({ width: parseNumber(event.target.value) })
          }
        />
      </div>

      <h3>Layout</h3>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-align">Alignment</label>
        <select
          id="pf-align"
          className="td-input"
          data-testid="pf-align"
          value={draft.align ?? 'automatic'}
          onChange={(event) => changeAlign(event.target.value)}
        >
          <option value="automatic">Automatic</option>
          <option value="left">Left</option>
          <option value="center">Center</option>
          <option value="right">Right</option>
        </select>
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-indent">Indent</label>
        <input
          id="pf-indent"
          type="number"
          min={0}
          className="td-input"
          data-testid="pf-indent"
          value={draft.indent ?? ''}
          onChange={(event) => setNumber('indent', event.target.value)}
        />
      </div>
      <div className="td-row">
        <label className="td-label">
          <input
            type="checkbox"
            data-testid="pf-wrap"
            checked={Boolean(draft.wrap)}
            onChange={(event) => setFlag('wrap', event.target.checked)}
          />
          Wrap text
        </label>
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-col-width">
          Column width (px)
        </label>
        <input
          id="pf-col-width"
          type="number"
          min={0}
          className="td-input"
          data-testid="pf-col-width"
          value={draft.colWidth ?? ''}
          onChange={(event) => setNumber('colWidth', event.target.value)}
        />
      </div>
      <div className="td-row">
        <label className="td-label" htmlFor="pf-row-height">
          Row height (px)
        </label>
        <input
          id="pf-row-height"
          type="number"
          min={0}
          className="td-input"
          data-testid="pf-row-height"
          value={draft.rowHeight ?? ''}
          onChange={(event) => setNumber('rowHeight', event.target.value)}
        />
      </div>

      {area === 'worksheet' && (
        <>
          <h3>Worksheet</h3>
          <div className="td-row">
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-show-title"
                checked={draft.showTitle ?? true}
                onChange={(event) =>
                  setFlag('showTitle', event.target.checked)
                }
              />
              Show title
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-show-caption"
                checked={Boolean(draft.showCaption)}
                onChange={(event) =>
                  setFlag('showCaption', event.target.checked)
                }
              />
              Show caption
            </label>
          </div>
          <div className="td-row">
            <label className="td-label" htmlFor="pf-caption">Caption</label>
            <input
              id="pf-caption"
              type="text"
              className="td-input"
              data-testid="pf-caption"
              value={draft.caption ?? ''}
              onChange={(event) => changeCaption(event.target.value)}
            />
          </div>
          <div className="td-row">
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-hide-row-labels"
                checked={Boolean(draft.hideRowLabels)}
                onChange={(event) =>
                  setFlag('hideRowLabels', event.target.checked)
                }
              />
              Hide row labels
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-hide-col-labels"
                checked={Boolean(draft.hideColumnLabels)}
                onChange={(event) =>
                  setFlag('hideColumnLabels', event.target.checked)
                }
              />
              Hide column labels
            </label>
          </div>
        </>
      )}

      {area === 'grid' && (
        <>
          <h3>Grid</h3>
          <div className="td-row">
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-lines"
                checked={Boolean(draft.lines)}
                onChange={(event) => setFlag('lines', event.target.checked)}
              />
              Grid lines
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-banding"
                checked={Boolean(draft.banding)}
                onChange={(event) => setFlag('banding', event.target.checked)}
              />
              Row banding
            </label>
            <label className="td-label">
              <input
                type="checkbox"
                data-testid="pf-zero-lines"
                checked={Boolean(draft.zeroLines)}
                onChange={(event) => setFlag('zeroLines', event.target.checked)}
              />
              Zero lines
            </label>
          </div>
        </>
      )}
    </div>
  );

  const footer = (
    <div className="td-foot">
      <button
        type="button"
        className="td-btn"
        data-testid="pf-reset"
        style={{ marginRight: 'auto' }}
        onClick={reset}
      >
        Reset
      </button>
      {!inline && (
        <>
          <button type="button" className="td-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="pf-save"
            onClick={save}
          >
            Save
          </button>
        </>
      )}
    </div>
  );

  if (inline) {
    return (
      <section data-testid="pane-format-inline">
        {body}
        {footer}
      </section>
    );
  }

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pane-format-title"
      >
        <div className="td-head">
          <h2 id="pane-format-title">Format [{area}]</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="pf-close"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {body}
        {footer}
      </div>
    </div>
  );
}
