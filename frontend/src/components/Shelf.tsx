// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { isValidElement, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  DragEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react';
import type { LucideIcon } from 'lucide-react';
import { useDropTarget } from '../dnd';
import type { DragPayload } from '../dnd';
import { canDrillDown, drillDown, drillUp } from '../hierarchy';
import { useStore } from '../store';
import type { PillShelf } from '../store/sheetSlice';
import { pillFor } from '../types';
import type { Pill as PillModel } from '../types';
import { Pill as PillView } from './Pill';
import { TooltipEditor } from '../dialogs/TooltipEditor';
import { pillLabel } from '../types';
import './Shelf.css';

export type ShelfName = PillShelf | 'filters';
export type MarkSlot =
  | 'color'
  | 'size'
  | 'shape'
  | 'angle'
  | 'path'
  | 'label'
  | 'detail'
  | 'tooltip';

type Direction = 'horizontal' | 'vertical';
type EditPill = (pill: PillModel, index: number) => void;
type ListRef = { readonly current: HTMLDivElement | null };

const AGGREGATE_FORMULA =
  /\b(SUM|AVG|COUNTD?|MIN|MAX|MEDIAN|STDEV|VAR|ATTR)\s*\(/i;

export interface ShelfProps {
  label: string;
  shelf: ShelfName;
  pills: PillModel[];
  direction?: Direction;
  onEditPill?: EditPill;
}

export interface MarksSlotProps {
  label: string;
  slot: MarkSlot;
  icon?: ReactNode | LucideIcon;
  onEditPill?: EditPill;
}

function accepts(payload: DragPayload): boolean {
  if (payload.kind === 'analytics') return false;
  return payload.kind === 'pill' || payload.source === 'data';
}

function isRowColumnShelf(shelf: ShelfName): shelf is 'rows' | 'columns' {
  return shelf === 'rows' || shelf === 'columns';
}

function insertionIndex(
  e: DragEvent,
  ref: ListRef,
  direction: Direction,
  count: number,
): number {
  const children = ref.current?.querySelectorAll<HTMLElement>('[data-pill-index]');
  if (!children) return count;

  const position = direction === 'vertical' ? e.clientY : e.clientX;
  for (let index = 0; index < children.length; index += 1) {
    const rect = children.item(index).getBoundingClientRect();
    const midpoint = direction === 'vertical'
      ? rect.top + rect.height / 2
      : rect.left + rect.width / 2;
    if (position < midpoint) return index;
  }
  return count;
}

function usePillDrop(
  shelf: ShelfName,
  direction: Direction,
  count: number,
  ref: ListRef,
  single = false,
) {
  const addPill = useStore((state) => state.addPill);
  const movePill = useStore((state) => state.movePill);
  const addFilter = useStore((state) => state.addFilter);

  return useDropTarget<DragPayload>((payload, e) => {
    // Analytics items are not pills and must never be added to shelves.
    if (payload.kind === 'analytics') return;

    if (shelf === 'filters') {
      if (payload.kind === 'field') {
        for (const f of payload.fields?.length ? payload.fields : [payload.field]) addFilter(pillFor(f));
      } else {
        addFilter(payload.pill);
      }
      // Tableau opens the Filter dialog at once; Cancel removes the pill.
      const state = useStore.getState();
      const count = state.workbook.sheets[state.activeTab]?.filters.length ?? 0;
      if (count > 0) {
        window.dispatchEvent(
          new CustomEvent('chartlane:edit-filter', {
            detail: { index: count - 1, created: true },
          }),
        );
      }
      return;
    }

    const index = single ? 0 : insertionIndex(e, ref, direction, count);
    const target = shelf as PillShelf;

    if (payload.kind === 'field') {
      const all = payload.fields?.length ? payload.fields : [payload.field];
      all.forEach((f, i) => addPill(target, pillFor(f), index + i));
      return;
    }

    // The store removes the source before inserting at the destination.
    const adjusted = !single && payload.shelf === shelf && payload.index < index
      ? index - 1
      : index;
    movePill(payload.shelf as PillShelf, payload.index, target, adjusted);
  }, accepts);
}

interface DrillControlsProps {
  shelf: 'rows' | 'columns';
  index: number;
}

function DrillControls({ shelf, index }: DrillControlsProps) {
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);
  const replaceSheet = useStore((state) => state.replaceSheet);
  const sheet = workbook.sheets[activeTab];

  if (!sheet) return null;

  const hierarchies = workbook.datasources.find(
    (datasource) => datasource.id === sheet.datasource,
  )?.hierarchies ?? [];
  const showDrillDown = canDrillDown(sheet, hierarchies, shelf, index);
  const drilledUp = drillUp(sheet, hierarchies, shelf, index);
  const showDrillUp = drilledUp !== sheet;

  if (!showDrillDown && !showDrillUp) return null;

  return (
    <>
      {showDrillDown && (
        <button
          type="button"
          className="pill-drill"
          data-testid={`drill-down-${shelf}-${index}`}
          aria-label="Expand" title="Expand (+)"
          onClick={() => replaceSheet(drillDown(sheet, hierarchies, shelf, index))}
        >
          +
        </button>
      )}
      {showDrillUp && (
        <button
          type="button"
          className="pill-drill"
          data-testid={`drill-up-${shelf}-${index}`}
          aria-label="Collapse" title="Collapse (-)"
          onClick={() => replaceSheet(drillUp(sheet, hierarchies, shelf, index))}
        >
          −
        </button>
      )}
    </>
  );
}

interface PillItemsProps {
  pills: PillModel[];
  shelf: ShelfName;
  onEditPill?: EditPill;
}

function PillItems({ pills, shelf, onEditPill }: PillItemsProps) {
  const updatePill = useStore((state) => state.updatePill);
  const removePillRaw = useStore((state) => state.removePill);
  const removeFilter = useStore((state) => state.removeFilter);
  const removePill = (sh: PillShelf, i: number) =>
    shelf === 'filters' ? removeFilter(i) : removePillRaw(sh, i);
  const target = shelf as PillShelf;
  const drillShelf = shelf === 'rows' || shelf === 'columns' ? shelf : null;

  return (
    <>
      {pills.map((pill, index) => (
        <div
          className={`shelf-pill ${pill.discrete ? 'is-discrete' : 'is-continuous'}`}
          data-pill-index={index}
          data-discrete={pill.discrete ? 'true' : 'false'}
          key={`${pill.field}-${index}`}
        >
          <PillView
            pill={pill}
            shelf={target}
            index={index}
            onChange={(patch: Partial<PillModel>) => shelf !== 'filters' && updatePill(target, index, patch)}
            onRemove={() => removePill(target, index)}
            onEdit={() => onEditPill?.(pill, index)}
          />
          {drillShelf && <DrillControls shelf={drillShelf} index={index} />}
        </div>
      ))}
    </>
  );
}

export function Shelf({
  label,
  shelf,
  pills,
  direction = 'horizontal',
  onEditPill,
}: ShelfProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [adhocFormula, setAdhocFormula] = useState('');
  const addCalc = useStore((state) => state.addCalc);
  const addPill = useStore((state) => state.addPill);
  const { props: dropProps, isOver } = usePillDrop(
    shelf,
    direction,
    pills.length,
    listRef,
  );

  const cancelAdhoc = () => {
    setAdhocOpen(false);
    setAdhocFormula('');
  };

  const openAdhoc = (event: MouseEvent<HTMLDivElement>) => {
    if (!isRowColumnShelf(shelf) || event.target !== event.currentTarget) {
      return;
    }
    setAdhocFormula('');
    setAdhocOpen(true);
  };

  const submitAdhoc = () => {
    if (!isRowColumnShelf(shelf)) return;

    const formula = adhocFormula.trim();
    if (!formula) return;

    const state = useStore.getState();
    const sheet = state.workbook.sheets[state.activeTab];
    if (!sheet) {
      cancelAdhoc();
      return;
    }

    const name = `Calculation ${state.workbook.calcs.length + 1}`;
    const aggregating = AGGREGATE_FORMULA.test(formula);

    addCalc({ datasource: sheet.datasource, name, formula });
    addPill(shelf, {
      field: name,
      agg: 'NONE',
      discrete: !aggregating,
    });
    cancelAdhoc();
  };

  const handleAdhocKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitAdhoc();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelAdhoc();
    }
  };

  return (
    <div
      {...dropProps}
      className={`shelf ${direction}${isOver ? ' is-over drag-over' : ''}`}
      data-testid={`shelf-${shelf}`}
      data-drag-over={isOver ? 'true' : undefined}
    >
      <span className="shelf-label">{label}</span>
      <div
        className="shelf-pills"
        ref={listRef}
        onDoubleClick={openAdhoc}
      >
        <PillItems pills={pills} shelf={shelf} onEditPill={onEditPill} />
        {adhocOpen && isRowColumnShelf(shelf) && (
          <input
            type="text"
            className="shelf-adhoc-input"
            data-testid="shelf-adhoc-input"
            placeholder="Type a formula, Enter to add"
            value={adhocFormula}
            autoFocus
            onChange={(event) => setAdhocFormula(event.target.value)}
            onKeyDown={handleAdhocKeyDown}
            onBlur={cancelAdhoc}
          />
        )}
      </div>
    </div>
  );
}

function slotIcon(icon: MarksSlotProps['icon']): ReactNode {
  if (icon == null) return null;
  if (isValidElement(icon) || Array.isArray(icon)) return icon;
  if (typeof icon !== 'function' && typeof icon !== 'object') return icon;
  const Icon = icon as LucideIcon;
  return <Icon size={16} strokeWidth={1.8} />;
}

export function MarksSlot({ label, slot, icon, onEditPill }: MarksSlotProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const marks = useStore((state) => state.workbook.sheets[state.activeTab]?.marks);
  const value = marks?.[slot];
  const pills: PillModel[] = Array.isArray(value) ? value : value ? [value] : [];
  const single = slot === 'color' || slot === 'size' || slot === 'shape' || slot === 'angle' || slot === 'path';
  const { props: dropProps, isOver } = usePillDrop(
    slot,
    'vertical',
    pills.length,
    listRef,
    single,
  );

  const patchMarks = useStore((state) => state.patchMarks);
  const [pop, setPop] = useState<{ x: number; y: number } | null>(null);
  const [labelTextOpen, setLabelTextOpen] = useState(false);
  const hasPopup = slot === 'color' || slot === 'label' || slot === 'size';
  const lo = marks?.labelOptions ?? {};
  const check = (text: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '2px 0' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span>{text}</span>
    </label>
  );

  return (
    <div
      {...dropProps}
      className={`marks-slot${isOver ? ' is-over drag-over' : ''}`}
      data-testid={`slot-${slot}`}
      data-drag-over={isOver ? 'true' : undefined}
      onClick={(event) => {
        if (!hasPopup) return;
        if ((event.target as HTMLElement).closest('[data-testid=pill]')) return;
        const rect = event.currentTarget.getBoundingClientRect();
        setPop(pop ? null : { x: rect.left, y: rect.bottom + 4 });
      }}
    >
      {labelTextOpen && marks && createPortal(
        <TooltipEditor
          title="Edit Label"
          text={marks.labelText ?? ''}
          tokens={(() => {
            const sh = useStore.getState().workbook.sheets[useStore.getState().activeTab];
            const all = sh ? [...sh.rows, ...sh.columns, ...(sh.marks.label ?? []), ...(sh.marks.detail ?? []), ...(sh.marks.tooltip ?? [])] : [];
            return [...new Set(all.map((p) => pillLabel(p)))];
          })()}
          onSave={(text) => {
            patchMarks({ labelText: text.trim() === '' ? undefined : text });
            setLabelTextOpen(false);
          }}
          onClose={() => setLabelTextOpen(false)}
        />,
        document.body,
      )}
      {pop && marks && hasPopup && createPortal(
        <>
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 999 }}
            onMouseDown={() => setPop(null)}
          />
          <div
            role="dialog"
            aria-label={slot === 'color' ? 'Colour options' : slot === 'size' ? 'Size options' : 'Label options'}
            data-testid={`slot-popup-${slot}`}
            tabIndex={-1}
            ref={(el) => el?.focus()}
            onKeyDown={(e) => { if (e.key === 'Escape') setPop(null); }}
            onClick={(e) => e.stopPropagation()}
            style={{ position: 'fixed', left: pop.x, top: pop.y, zIndex: 1000, width: 260, padding: 12, background: '#fff', border: '1px solid #bebebe', boxShadow: '0 2px 6px rgba(0,0,0,.25)', fontSize: 12, display: 'grid', gap: 6 }}
          >
            {slot === 'size' ? (
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span>Size</span>
                <input type="range" min={0} max={100} data-testid="size-slider" aria-label="Size"
                  value={(marks.sizeValue ?? 0.5) * 100}
                  onChange={(e) => patchMarks({ sizeValue: Number(e.currentTarget.value) / 100 })} />
              </label>
            ) : slot === 'color' ? (
              <>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span>Opacity</span>
                  <input type="range" min={0} max={100} value={(marks.opacity ?? 1) * 100}
                    onChange={(e) => patchMarks({ opacity: Number(e.currentTarget.value) / 100 })} />
                </label>
                <div style={{ fontWeight: 600 }}>Effects</div>
                {check('Border', marks.border != null, (v) => patchMarks({ border: v ? { color: '#000000' } : null }))}
                {check('Halo', lo.halo === true, (v) => patchMarks({ labelOptions: { ...lo, halo: v } }))}
                <div style={{ fontWeight: 600 }}>Markers</div>
                {check('Show markers', marks.line?.markers === true, (v) => patchMarks({ line: { ...(marks.line ?? {}), markers: v } }))}
              </>
            ) : (
              <>
                <button type="button" data-testid="label-text-btn" onClick={() => { setPop(null); setLabelTextOpen(true); }}>
                  Text… {marks.labelText ? '(custom)' : ''}
                </button>
                {check('Show mark labels', marks.label.length > 0, (v) => {
                  // Same as the toolbar button: label the marks with the view's measures (untick removes them).
                  const sheetNow = useStore.getState().workbook.sheets[useStore.getState().activeTab];
                  const measures = sheetNow
                    ? [...sheetNow.rows, ...sheetNow.columns].filter((p) => p.agg !== 'NONE' && !p.discrete && p.date == null)
                    : [];
                  patchMarks({
                    label: v ? (marks.label.length ? marks.label : measures) : [],
                    labelOptions: { ...lo, show: v },
                  });
                })}
                <div style={{ fontWeight: 600 }}>Marks to Label</div>
                {(['all', 'selected', 'highlighted', 'minmax', 'ends'] as const).map((w) => (
                  <label key={w} style={{ display: 'flex', gap: 6 }}>
                    <input type="radio" name="marks-to-label" checked={(lo.which ?? 'all') === w}
                      onChange={() => patchMarks({ labelOptions: { ...lo, which: w } })} />
                    <span>{{ all: 'All', selected: 'Selected', highlighted: 'Highlighted', minmax: 'Min/Max', ends: 'Line Ends' }[w]}</span>
                  </label>
                ))}
                <div style={{ fontWeight: 600 }}>Label Appearance</div>
                <label style={{ display: 'flex', gap: 8 }}>
                  <span>Alignment</span>
                  <select value={lo.align ?? 'center'} onChange={(e) => patchMarks({ labelOptions: { ...lo, align: e.currentTarget.value } })}>
                    <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                  </select>
                </label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} data-testid="label-font">
                  <select aria-label="Font" data-testid="label-font-family" value={lo.font?.family ?? ''} onChange={(e) => patchMarks({ labelOptions: { ...lo, font: { ...(lo.font ?? {}), family: e.currentTarget.value || undefined } } })}>
                    <option value="">Default</option>
                    {['Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana'].map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                  <input type="number" min={6} max={36} aria-label="Font size" data-testid="label-font-size" style={{ width: 52 }} value={lo.font?.size ?? ''} placeholder="Size"
                    onChange={(e) => patchMarks({ labelOptions: { ...lo, font: { ...(lo.font ?? {}), size: e.currentTarget.value ? Number(e.currentTarget.value) : undefined } } })} />
                  {check('Bold', lo.font?.bold === true, (v) => patchMarks({ labelOptions: { ...lo, font: { ...(lo.font ?? {}), bold: v } } }))}
                </div>
                {check('Allow labels to overlap other marks', lo.allowOverlap === true, (v) => patchMarks({ labelOptions: { ...lo, allowOverlap: v } }))}
                {check('Match mark color', lo.matchColor === true, (v) => patchMarks({ labelOptions: { ...lo, matchColor: v } }))}
              </>
            )}
          </div>
        </>,
        document.body,
      )}
      <div className="marks-slot-tile" title={label}>
        <span className="marks-slot-icon" aria-hidden="true">{slotIcon(icon)}</span>
        <span className="marks-slot-label">{label}</span>
      </div>
      <div className="marks-slot-pills" ref={listRef}>
        <PillItems pills={pills} shelf={slot} onEditPill={onEditPill} />
      </div>
    </div>
  );
}
