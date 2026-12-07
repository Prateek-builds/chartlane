// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/**
 * Chart interactions that Vega-Lite does not give us, all done by hit-testing
 * the scenegraph (axis labels and legends are not interactive in Vega):
 *   - rubber-band: drag a rectangle on empty space to select the marks in it
 *     (Ctrl/Cmd adds to the current selection);
 *   - header click: a discrete axis label or a facet header selects its marks;
 *   - legend click: a legend entry highlights its marks.
 */
import type { QueryResult } from '../types';

export interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type HitKind = 'mark' | 'legend' | 'header';

export interface Hit {
  kind: HitKind;
  /** Mark datum (marks), legend value or header label. */
  datum: Record<string, unknown> | null;
  label: string | null;
  rect: Rect;
  /** Datums of the enclosing groups: a facet pane carries its row/column values. */
  context: Record<string, unknown>;
}

interface SceneItem {
  x?: number;
  y?: number;
  datum?: Record<string, unknown>;
  text?: unknown;
  bounds?: { x1: number; y1: number; x2: number; y2: number };
  items?: SceneItem[];
}
interface SceneMark {
  marktype?: string;
  role?: string;
  items?: SceneItem[];
}

export interface SceneView {
  scenegraph(): { root: SceneMark };
  origin(): number[];
}

const HEADER_ROLES = new Set(['row-header', 'column-header']);

function classify(role: string | undefined, inHeader: boolean): HitKind | null {
  if (role === 'mark') return 'mark';
  if (role === 'legend-label' || role === 'legend-symbol') return 'legend';
  if (role === 'axis-label' || (role === 'title-text' && inHeader)) {
    return 'header';
  }
  return null;
}

/** Every mark, legend entry and header label with its rectangle in client pixels. */
export function sceneHits(view: SceneView, svg: Element): Hit[] {
  const box = svg.getBoundingClientRect();
  // The svg is fitted into its box by its viewBox (uniform scale, centred).
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const vbw = vb.length === 4 && vb[2] > 0 ? vb[2] : Number.parseFloat(svg.getAttribute('width') ?? '');
  const vbh = vb.length === 4 && vb[3] > 0 ? vb[3] : Number.parseFloat(svg.getAttribute('height') ?? '');
  const fit =
    vbw > 0 && vbh > 0 && box.width > 0 && box.height > 0
      ? Math.min(box.width / vbw, box.height / vbh)
      : vbw > 0 && box.width > 0
        ? box.width / vbw
        : 1;
  const scale = fit;
  const padX = vbw > 0 && vbh > 0 && box.height > 0 ? (box.width - vbw * fit) / 2 : 0;
  const padY = vbw > 0 && vbh > 0 && box.height > 0 ? (box.height - vbh * fit) / 2 : 0;
  const origin = view.origin();
  const left = box.left + padX + (origin[0] ?? 0) * scale;
  const top = box.top + padY + (origin[1] ?? 0) * scale;
  const hits: Hit[] = [];

  const visitMark = (
    mark: SceneMark,
    ox: number,
    oy: number,
    inHeader: boolean,
    ctx: Record<string, unknown>,
  ): void => {
    const header = inHeader || HEADER_ROLES.has(mark.role ?? '');
    if (mark.marktype === 'group') {
      for (const group of mark.items ?? []) {
        for (const child of group.items ?? []) {
          visitMark(
            child as SceneMark & SceneItem,
            ox + (group.x ?? 0),
            oy + (group.y ?? 0),
            header,
            group.datum ? { ...ctx, ...group.datum } : ctx,
          );
        }
      }
      return;
    }
    const kind = classify(mark.role, header);
    if (!kind) return;
    for (const item of mark.items ?? []) {
      const bounds = item.bounds;
      if (!bounds) continue;
      const datum = item.datum ?? null;
      let label: string | null = null;
      if (kind === 'legend') {
        const value = datum?.value;
        if (value === undefined || value === null) continue;
        label = String(value);
      } else if (kind === 'header') {
        if (mark.role === 'axis-label') {
          // Continuous axes label numbers; only discrete ones are headers.
          if (typeof datum?.value !== 'string') continue;
          label = datum.value;
        } else {
          if (typeof item.text !== 'string' || item.text === '') continue;
          label = item.text;
        }
      } else if (!datum) {
        continue;
      }
      hits.push({
        kind,
        datum,
        label,
        context: ctx,
        rect: {
          x1: left + (ox + bounds.x1) * scale,
          y1: top + (oy + bounds.y1) * scale,
          x2: left + (ox + bounds.x2) * scale,
          y2: top + (oy + bounds.y2) * scale,
        },
      });
    }
  };

  visitMark(view.scenegraph().root, 0, 0, false, {});
  return hits;
}

export function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x1 && x <= rect.x2 && y >= rect.y1 && y <= rect.y2;
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1;
}

export function hitAt(hits: Hit[], x: number, y: number): Hit | null {
  for (let index = hits.length - 1; index >= 0; index -= 1) {
    if (contains(hits[index].rect, x, y)) return hits[index];
  }
  return null;
}

export function marksInRect(hits: Hit[], rect: Rect): Hit[] {
  return hits.filter((hit) => hit.kind === 'mark' && overlaps(hit.rect, rect));
}

/**
 * The dimension a header label belongs to: the first row/column dimension that
 * has the label among its values.
 */
export function headerField(
  label: string,
  result: QueryResult,
): string | null {
  for (let index = 0; index < result.columns.length; index += 1) {
    const column = result.columns[index];
    if (column.role !== 'dimension') continue;
    if (column.shelf !== 'columns' && column.shelf !== 'rows') continue;
    if (result.rows.some((row) => String(row[index]) === label)) {
      return column.field;
    }
  }
  return null;
}

export interface InteractionHandlers {
  /** Marks inside a dragged rectangle; `additive` when Ctrl/Cmd was held. */
  onBand(marks: Hit[], additive: boolean): void;
  onLegend(label: string, additive: boolean): void;
  onHeader(label: string, additive: boolean, context: Record<string, unknown>): void;
  /** A header dragged onto another one: `ordered` are the labels of that header list in drawing order. */
  onReorder?(label: string, target: string, ordered: string[], context: Record<string, unknown>, panes: { context: Record<string, unknown>; labels: string[] }[]): void;
}

/** Every pane's list of the same header (a facet repeats an inner dimension's labels per parent member), in drawing order. */
export function headerPanes(hits: Hit[], hit: Hit): { context: Record<string, unknown>; labels: string[] }[] {
  const aligned = hits.filter((item) => item.kind === 'header' && item.label !== null && Math.abs(item.rect.x2 - hit.rect.x2) < 3);
  const groups = new Map<string, Hit[]>();
  for (const item of aligned) groups.set(JSON.stringify(item.context), [...(groups.get(JSON.stringify(item.context)) ?? []), item]);
  return [...groups.values()].map((items) => ({
    context: items[0].context,
    labels: [...items].sort((a, b) => a.rect.y1 - b.rect.y1).map((item) => item.label as string),
  }));
}

/** The headers drawn in the same list as `hit` (same column of row labels, or same row of column labels), in order. */
export function headerList(hits: Hit[], hit: Hit): Hit[] {
  // Only the labels of the same pane (a facet repeats its inner headers per parent member).
  const pane = JSON.stringify(hit.context);
  const headers = hits.filter((item) => item.kind === 'header' && item.label !== null && JSON.stringify(item.context) === pane);
  const sameX = headers.filter((item) => Math.abs(item.rect.x2 - hit.rect.x2) < 3);
  if (sameX.length > 1) return [...sameX].sort((a, b) => a.rect.y1 - b.rect.y1);
  const sameY = headers.filter((item) => Math.abs(item.rect.y1 - hit.rect.y1) < 3);
  return [...sameY].sort((a, b) => a.rect.x1 - b.rect.x1);
}

const DRAG_THRESHOLD = 4;

/** Wire rubber-band, header and legend clicks onto a rendered chart. */
export function attachInteractions(
  host: HTMLElement,
  view: SceneView,
  handlers: InteractionHandlers,
): () => void {
  const hitsNow = (): Hit[] => {
    const svg = host.querySelector('svg');
    return svg ? sceneHits(view, svg) : [];
  };

  let band: HTMLDivElement | null = null;
  let stop: (() => void) | null = null;

  const onMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0 || stop) return;
    const hits = hitsNow();
    // Starting on a header and dragging onto another one reorders the members (manual sort).
    const startHit = hitAt(hits, event.clientX, event.clientY);
    if (startHit?.kind === 'header' && startHit.label !== null && handlers.onReorder) {
      const downX = event.clientX;
      const downY = event.clientY;
      const upHeader = (up: MouseEvent): void => {
        window.removeEventListener('mouseup', upHeader);
        if (Math.hypot(up.clientX - downX, up.clientY - downY) < DRAG_THRESHOLD) return;
        const now = hitsNow();
        const over = hitAt(now, up.clientX, up.clientY);
        const list = headerList(now, startHit);
        if (over?.kind === 'header' && over.label !== null && over.label !== startHit.label && list.some((item) => item.label === over.label)) {
          const swallow = (click: Event): void => click.stopPropagation();
          host.addEventListener('click', swallow, true);
          window.setTimeout(() => host.removeEventListener('click', swallow, true), 0);
          handlers.onReorder?.(startHit.label as string, over.label, list.map((item) => item.label as string), startHit.context, headerPanes(now, startHit));
        }
      };
      window.addEventListener('mouseup', upHeader);
      return;
    }
    // Starting on a mark, header or legend is a click, not a rubber band.
    if (startHit) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;

    const onMove = (move: MouseEvent): void => {
      if (
        !dragging &&
        Math.hypot(move.clientX - startX, move.clientY - startY) <
          DRAG_THRESHOLD
      ) {
        return;
      }
      dragging = true;
      if (!band) {
        band = document.createElement('div');
        band.setAttribute('data-testid', 'rubber-band');
        band.style.cssText =
          'position:fixed;z-index:9999;pointer-events:none;' +
          'border:1px dashed #2f6fb0;background:rgba(47,111,176,0.12);';
        document.body.appendChild(band);
      }
      band.style.left = `${Math.min(startX, move.clientX)}px`;
      band.style.top = `${Math.min(startY, move.clientY)}px`;
      band.style.width = `${Math.abs(move.clientX - startX)}px`;
      band.style.height = `${Math.abs(move.clientY - startY)}px`;
    };

    const finish = (up: MouseEvent | null): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      band?.remove();
      band = null;
      stop = null;
      if (up && dragging) {
        const rect: Rect = {
          x1: Math.min(startX, up.clientX),
          y1: Math.min(startY, up.clientY),
          x2: Math.max(startX, up.clientX),
          y2: Math.max(startY, up.clientY),
        };
        // The click that follows the drag must not clear the selection.
        const swallow = (click: Event): void => click.stopPropagation();
        host.addEventListener('click', swallow, true);
        window.setTimeout(
          () => host.removeEventListener('click', swallow, true),
          0,
        );
        handlers.onBand(
          marksInRect(hitsNow(), rect),
          up.ctrlKey || up.metaKey,
        );
      }
    };
    const onUp = (up: MouseEvent): void => finish(up);
    stop = () => finish(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const onClick = (event: MouseEvent): void => {
    const hit = hitAt(hitsNow(), event.clientX, event.clientY);
    if (!hit || hit.kind === 'mark' || hit.label === null) return;
    event.stopPropagation();
    const additive = event.ctrlKey || event.metaKey;
    if (hit.kind === 'legend') handlers.onLegend(hit.label, additive);
    else handlers.onHeader(hit.label, additive, hit.context);
  };

  host.addEventListener('mousedown', onMouseDown);
  host.addEventListener('click', onClick, true);
  return () => {
    host.removeEventListener('mousedown', onMouseDown);
    host.removeEventListener('click', onClick, true);
    stop?.();
  };
}
