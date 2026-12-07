// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { Annotation, QueryResult, SheetSpec } from '../types';
import type { ViewLayout } from '../viz/VegaView';

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function shown(value: unknown): string {
  if (value == null) return 'Null';
  return typeof value === 'number' ? NUMBER.format(value) : String(value);
}

/** The row of the result a hovered mark came from: the first row holding all its values. */
export function markRow(result: QueryResult, values: string[]): unknown[] | null {
  return result.rows.find((row) => values.every((v) => row.some((cell) => String(cell) === v))) ?? null;
}

/**
 * Tableau prefills a Mark annotation with one line per dimension and measure of
 * the mark: "Category: Technology / Sub-Category: Copiers / Sales: 13,946,312".
 */
export function markAnnotation(result: QueryResult, values: string[]): { text: string; data: Record<string, string> } | null {
  const row = markRow(result, values);
  if (!row) return null;
  const data: Record<string, string> = {};
  const lines: string[] = [];
  result.columns.forEach((column, index) => {
    if (column.shelf === 'tooltip' || column.shelf === 'pages' || column.shelf === 'filter') return;
    if (column.name in data) return;
    data[column.name] = shown(row[index]);
    lines.push(`${column.name}: ${data[column.name]}`);
  });
  return { text: lines.join('\n'), data };
}

/** Replaces <Field> tokens (Insert menu) with the mark's values. */
export function resolveTokens(text: string, data?: Record<string, string>): string {
  return data ? text.replace(/<([^<>]+)>/g, (whole, name: string) => data[name] ?? whole) : text;
}

/**
 * Annotations drawn over the view: a text box joined to its mark, point or
 * area by a connector line. Editable in the editor (double-click the text,
 * drag the box, × to delete); read-only in viewers and dashboards.
 */
const BOX_W = 200;

/**
 * Annotations drawn over the view: a text box joined to its mark, point or
 * area by a connector line. A Mark annotation follows its mark (found in the
 * drawn chart by its data values, so it keeps up when the view is resized or
 * filtered and disappears with the mark); point and area annotations hold a
 * position as fractions of the chart. Editable in the editor (double-click the
 * text, drag the box, × to delete); read-only in viewers and dashboards.
 */
export function Annotations({
  sheet,
  editable,
  layout,
  onChange,
}: {
  sheet: SheetSpec;
  editable: boolean;
  layout: ViewLayout | null;
  onChange: (annotations: Annotation[]) => void;
}) {
  const list = sheet.annotations ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; startX: number; startY: number; dx: number; dy: number } | null>(null);
  // Positions are read from the drawn chart: re-read once the browser has laid the new render out (and on window resizes).
  const [, bump] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => bump((n) => n + 1));
    const later = setTimeout(() => bump((n) => n + 1), 300);
    // The dashboard can move or resize the chart after the render (loading frame, data, fit): keep re-reading.
    const every = setInterval(() => bump((n) => n + 1), 400);
    const onResize = () => bump((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(later);
      clearInterval(every);
      window.removeEventListener('resize', onResize);
    };
  }, [layout]);
  if (list.length === 0) return null;

  const overlay = root.current?.getBoundingClientRect();
  // A dashboard draws at a CSS scale (a 1200 px dashboard shown at 752 px): screen-pixel differences must be divided by it.
  const scale = root.current && root.current.offsetWidth > 0 && overlay ? overlay.width / root.current.offsetWidth || 1 : 1;
  const cssWidth = root.current?.offsetWidth ?? overlay?.width ?? 0;
  const cssHeight = root.current?.offsetHeight ?? overlay?.height ?? 0;
  const chart = layout?.box() ?? null;

  type Placed = { a: Annotation; ax: number; ay: number; dx: number; dy: number; rw: number; rh: number };
  const placed: Placed[] = [];
  for (const a of list) {
    let ax = a.x;
    let ay = a.y;
    let rw = a.fw && chart ? (a.fw * chart.width * 2) / scale : 80;
    let rh = a.fh && chart ? (a.fh * chart.height * 2) / scale : 60;
    if (overlay && layout) {
      if (a.type === 'mark' && a.values?.length) {
        const rect = layout.findMark(a.values);
        if (!rect) continue; // the mark is gone (filtered out): so is its annotation
        ax = (rect.right - overlay.left) / scale; // the mark's right end (a bar's end; a symbol's edge)
        ay = (rect.top + rect.height / 2 - overlay.top) / scale;
      } else if (chart && a.fx !== undefined && a.fy !== undefined) {
        ax = (chart.left + a.fx * chart.width - overlay.left) / scale;
        ay = (chart.top + a.fy * chart.height - overlay.top) / scale;
      }
    }
    placed.push({ a, ax, ay, dx: a.dx ?? a.bx - a.x, dy: a.dy ?? a.by - a.y, rw, rh });
  }

  const update = (id: string, patch: Partial<Annotation>) =>
    onChange(list.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  const boxPos = (p: Placed) => {
    const maxX = overlay ? Math.max(0, cssWidth - BOX_W) : Infinity;
    const maxY = overlay ? Math.max(0, cssHeight - 40) : Infinity;
    return { left: Math.min(Math.max(0, p.ax + p.dx), maxX), top: Math.min(Math.max(0, p.ay + p.dy), maxY) };
  };

  return (
    <div ref={root} className="annotations" data-testid="annotations" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 8 }}>
      <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        {placed.map((p) => {
          const pos = boxPos(p);
          return (
            <g key={p.a.id}>
              {p.a.type === 'area' && (
                <rect x={p.ax - p.rw / 2} y={p.ay - p.rh / 2} width={p.rw} height={p.rh} fill="rgba(78,121,167,.12)" stroke="#4e79a7" strokeDasharray="4 3" />
              )}
              <line x1={p.ax} y1={p.ay} x2={pos.left + 40} y2={pos.top + 12} stroke="#666" strokeWidth={1} data-testid={`annotation-line-${p.a.id}`} />
              <circle cx={p.ax} cy={p.ay} r={p.a.type === 'point' ? 4 : 3} fill="#666" />
            </g>
          );
        })}
      </svg>
      {placed.map((p) => {
        const a = p.a;
        const pos = boxPos(p);
        return (
          <div
            key={a.id}
            data-testid={`annotation-${a.id}`}
            className="annotation-box"
            style={{
              position: 'absolute', left: pos.left, top: pos.top, minWidth: 80, maxWidth: 220, padding: '4px 8px',
              background: '#fffef5', border: '1px solid #999', boxShadow: '1px 1px 3px rgba(0,0,0,.2)', fontSize: 12,
              pointerEvents: 'auto', cursor: editable ? 'move' : 'default',
            }}
            onMouseDown={(event) => {
              if (!editable || editing === a.id) return;
              drag.current = { id: a.id, startX: event.clientX, startY: event.clientY, dx: p.dx, dy: p.dy };
              const move = (e: MouseEvent) => {
                const d = drag.current;
                if (!d) return;
                update(d.id, { dx: d.dx + (e.clientX - d.startX) / scale, dy: d.dy + (e.clientY - d.startY) / scale });
              };
              const up = () => {
                drag.current = null;
                window.removeEventListener('mousemove', move);
                window.removeEventListener('mouseup', up);
              };
              window.addEventListener('mousemove', move);
              window.addEventListener('mouseup', up);
            }}
            onDoubleClick={() => editable && setEditing(a.id)}
          >
          {editing === a.id ? (
            <textarea
              autoFocus
              data-testid="annotation-editor"
              defaultValue={a.text}
              rows={3}
              style={{ width: 180, font: 'inherit' }}
              onBlur={(e) => {
                update(a.id, { text: e.currentTarget.value });
                setEditing(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditing(null);
              }}
            />
          ) : (
            <span data-testid="annotation-text" style={{ whiteSpace: 'pre-wrap' }}>{resolveTokens(a.text, a.data)}</span>
          )}
          {editable && editing !== a.id && (
            <button type="button" aria-label="Delete annotation" data-testid={`annotation-delete-${a.id}`}
              style={{ marginLeft: 6, border: 0, background: 'transparent', cursor: 'pointer', color: '#999' }}
              onClick={() => onChange(list.filter((x) => x.id !== a.id))}>
              ×
            </button>
          )}
          </div>
        );
      })}
    </div>
  );
}
