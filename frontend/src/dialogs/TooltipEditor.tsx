// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import './dialogs.css';
import { fontStyleFromAttrs } from '../viz/richTooltip';

interface TooltipEditorProps {
  /** Dialog title; "Edit Label" reuses this editor for the Label tile text. */
  title?: string;
  text: string;
  tokens: string[];
  sheets?: string[];
  tooltipSheet?: string | null;
  showTooltips?: boolean;
  onSave: (text: string, tooltipSheet?: string | null, showTooltips?: boolean) => void;
  onClose: () => void;
}

export function renderTooltip(
  text: string,
  values: Record<string, string>,
): string {
  return text
    .replace(/<\/?(?:b|i|font\b[^<>]*)>/gi, '')
    .replace(/<([^<>]+)>/g, (_match, token: string) =>
      Object.prototype.hasOwnProperty.call(values, token)
        ? values[token] ?? ''
        : '',
    );
}

type PreviewPart =
  | { kind: 'text'; value: string }
  | { kind: 'token'; value: string }
  | { kind: 'format'; tag: 'b' | 'i' | 'font'; style?: string; children: PreviewPart[] };

function parsePreview(text: string): PreviewPart[] {
  const root: PreviewPart[] = [];
  const containers: PreviewPart[][] = [root];
  const formats: Array<'b' | 'i' | 'font'> = [];
  let current = root;
  let cursor = 0;
  let match: RegExpExecArray | null;
  const pattern = /<[^<>]+>/g;
  const addText = (value: string) => {
    if (value) current.push({ kind: 'text', value });
  };

  while ((match = pattern.exec(text)) !== null) {
    addText(text.slice(cursor, match.index));
    const raw = match[0];
    const tag = raw.toLowerCase();

    if (tag === '<b>' || tag === '<i>' || /^<font\b/.test(tag)) {
      const format = (/^<font\b/.test(tag) ? 'font' : tag[1]) as 'b' | 'i' | 'font';
      const children: PreviewPart[] = [];
      current.push({ kind: 'format', tag: format, style: format === 'font' ? fontStyleFromAttrs(raw.slice(5, -1)) : undefined, children });
      formats.push(format);
      containers.push(children);
      current = children;
    } else if (tag === '</b>' || tag === '</i>' || tag === '</font>') {
      const format = (tag === '</font>' ? 'font' : tag[2]) as 'b' | 'i' | 'font';
      const index = formats.lastIndexOf(format);
      if (index >= 0) {
        formats.length = index;
        containers.length = index + 1;
        current = containers[containers.length - 1];
      }
    } else {
      current.push({ kind: 'token', value: raw.slice(1, -1) });
    }
    cursor = match.index + raw.length;
  }

  addText(text.slice(cursor));
  return root;
}

function renderPreviewParts(parts: PreviewPart[]): ReactNode[] {
  return parts.map((part, index) => {
    if (part.kind === 'text') {
      return <Fragment key={index}>{part.value}</Fragment>;
    }
    if (part.kind === 'token') {
      return (
        <span
          key={index}
          className="ao-tooltip-token"
          style={{ backgroundColor: '#fff3cd' }}
        >
          {part.value}
        </span>
      );
    }

    const children = renderPreviewParts(part.children);
    if (part.tag === 'font') {
      const style: Record<string, string> = {};
      for (const declaration of (part.style ?? '').split(';')) {
        const [name, value] = declaration.split(':');
        if (name && value) style[name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = value;
      }
      return <span key={index} style={style}>{children}</span>;
    }
    return part.tag === 'b' ? (
      <strong key={index}>{children}</strong>
    ) : (
      <em key={index}>{children}</em>
    );
  });
}

export function TooltipEditor({
  title = 'Edit Tooltip',
  text,
  tokens,
  sheets,
  tooltipSheet,
  showTooltips,
  onSave,
  onClose,
}: TooltipEditorProps) {
  const [draft, setDraft] = useState(text);
  const [insertChoice, setInsertChoice] = useState('');
  const [sheetChoice, setSheetChoice] = useState(tooltipSheet ?? '');
  const [show, setShow] = useState(showTooltips !== false);
  const [fontFamily, setFontFamily] = useState('');
  const [fontSize, setFontSize] = useState('');
  const [fontColor, setFontColor] = useState('#cc0000');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    }
  }, [draft]);

  const editSelection = (replacement: (selected: string) => string) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? draft.length;
    const end = textarea?.selectionEnd ?? start;
    const inserted = replacement(draft.slice(start, end));
    setDraft(draft.slice(0, start) + inserted + draft.slice(end));
    pendingCaret.current = start + inserted.length;
  };

  const save = () => {
    if (sheets !== undefined) {
      onSave(draft, sheetChoice === '' ? null : sheetChoice, show);
    } else {
      onSave(draft, undefined, show);
    }
  };

  return (
    <div className="td-overlay ao-tooltip-overlay">
      <div
        className="td-dialog ao-tooltip-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tooltip-editor-title"
      >
        <div className="td-head ao-tooltip-head">
          <h2 id="tooltip-editor-title">{title}</h2>
          <button
            type="button"
            className="td-btn ao-tooltip-close"
            data-testid="tt-close"
            aria-label="Close"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div
          className="td-body ao-tooltip-body"
          style={{ display: 'grid', gap: 8 }}
        >
          <label
            className="td-label ao-tooltip-text-label"
            htmlFor="tooltip-editor-text"
          >
            {title === 'Edit Tooltip' ? 'Tooltip text' : 'Label text'}
          </label>
          <textarea
            id="tooltip-editor-text"
            ref={textareaRef}
            className="td-input ao-tooltip-text"
            data-testid="tt-text"
            aria-label={title === 'Edit Tooltip' ? 'Tooltip text' : 'Label text'}
            rows={7}
            style={{ width: '100%', resize: 'vertical' }}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />

          {title === 'Edit Tooltip' && (
          <label className="ao-tooltip-show" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              data-testid="tt-show"
              checked={show}
              onChange={(event) => setShow(event.target.checked)}
            />
            Show tooltips
          </label>
          )}

          <div
            className="ao-tooltip-toolbar"
            style={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <select
              className="td-input ao-tooltip-insert"
              data-testid="tt-insert"
              aria-label="Insert"
              style={{ flex: 1, minWidth: 180 }}
              value={insertChoice}
              onChange={(event) => {
                const choice = event.target.value;
                setInsertChoice('');
                if (choice) editSelection(() => `<${choice}>`);
              }}
            >
              <option value="">Insert</option>
              <option value="All Fields">{'<All Fields>'}</option>
              {tokens.map((token) => (
                <option key={token} value={token}>
                  {token}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="td-btn ao-tooltip-bold"
              data-testid="tt-bold"
              aria-label="Bold"
              onClick={() => editSelection((selected) => `<b>${selected}</b>`)}
            >
              <strong aria-hidden="true">B</strong>
            </button>
            <button
              type="button"
              className="td-btn ao-tooltip-italic"
              data-testid="tt-italic"
              aria-label="Italic"
              onClick={() => editSelection((selected) => `<i>${selected}</i>`)}
            >
              <em aria-hidden="true">I</em>
            </button>
          </div>

          <div
            className="ao-tooltip-fonts"
            style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
          >
            <select
              className="td-input"
              data-testid="tt-font-family"
              aria-label="Font"
              value={fontFamily}
              onChange={(event) => setFontFamily(event.target.value)}
            >
              <option value="">Font</option>
              {['Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Trebuchet MS'].map((family) => (
                <option key={family} value={family}>{family}</option>
              ))}
            </select>
            <select
              className="td-input"
              data-testid="tt-font-size"
              aria-label="Size"
              value={fontSize}
              onChange={(event) => setFontSize(event.target.value)}
            >
              <option value="">Size</option>
              {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24].map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
            <input
              type="color"
              className="td-input"
              data-testid="tt-font-color"
              aria-label="Colour"
              value={fontColor}
              onChange={(event) => setFontColor(event.target.value)}
            />
            <button
              type="button"
              className="td-btn"
              data-testid="tt-font-apply"
              aria-label="Apply font to selection"
              onClick={() =>
                editSelection((selected) => {
                  const attrs = [
                    fontFamily ? ` family="${fontFamily}"` : '',
                    fontSize ? ` size="${fontSize}"` : '',
                    fontColor ? ` color="${fontColor}"` : '',
                  ].join('');
                  return `<font${attrs}>${selected}</font>`;
                })
              }
            >
              Apply to selection
            </button>
          </div>

          {sheets !== undefined && (
            <>
              <label
                className="td-label ao-tooltip-sheet-label"
                htmlFor="tooltip-editor-sheet"
              >
                Viz in tooltip
              </label>
              <select
                id="tooltip-editor-sheet"
                className="td-input ao-tooltip-sheet"
                data-testid="tt-sheet"
                aria-label="Viz in tooltip"
                value={sheetChoice}
                onChange={(event) => setSheetChoice(event.target.value)}
              >
                <option value="">None</option>
                {sheets.map((sheet) => (
                  <option key={sheet} value={sheet}>
                    {sheet}
                  </option>
                ))}
              </select>
            </>
          )}

          <div className="td-label ao-tooltip-preview-label">Preview</div>
          <div
            className="td-input ao-tooltip-preview"
            data-testid="tt-preview"
            role="region"
            aria-label="Tooltip preview"
            style={{ minHeight: 72, whiteSpace: 'pre-wrap' }}
          >
            {renderPreviewParts(parsePreview(draft))}
          </div>
        </div>

        <div className="td-foot ao-tooltip-foot">
          <button
            type="button"
            className="td-btn ao-tooltip-cancel"
            data-testid="tt-cancel"
            aria-label="Cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary ao-tooltip-save"
            data-testid="tt-save"
            aria-label="Save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
