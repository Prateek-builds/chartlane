// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  AreaChart,
  BarChart3,
  ChevronDown,
  Circle,
  Info,
  Layers,
  LineChart,
  MessageSquare,
  Palette,
  PieChart,
  RotateCw,
  Route as RouteIcon,
  Ruler,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Type as TextIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { CardCollapse, useCollapsed } from './CardCollapse';
import { TextFormatDialog, fontStyle } from '../dialogs/TextFormatDialog';
import { datePillTitle } from '../datePartLabel';
import { measureNamesOrder } from '../viz/vegaLook';
import { compactNumber, formatValue } from '../format';
import { categorical } from '../theme/palettes';
import { useStore } from '../store';
import { useUi } from '../uiStore';
import { dateRange, formatLegendDate } from '../viz/dateTooltip';
import { DEFAULT_SHAPES, glyphFor } from '../shapes';
import { pillLabel } from '../types';
import type {
  Marks,
  MarkType,
  Pill,
  QueryColumn,
  QueryResult,
  ScalarValue,
  SheetSpec,
} from '../types';
import { TooltipEditor } from '../dialogs/TooltipEditor';
import { colorScaleFor } from '../viz/vegaColor';
import { ColorPaletteDialog } from '../dialogs/ColorPaletteDialog';
import { fetchDistinct } from '../filters/FilterDialog';
import { ShapePaletteDialog } from '../dialogs/ShapePaletteDialog';
import { MarksOptions } from './MarksOptions';
import { MarksSlot } from './Shelf';
import type { MarkSlot } from './Shelf';
import './MarksCard.css';

const MARK_TYPES: ReadonlyArray<{
  value: MarkType;
  label: string;
  icon: LucideIcon;
}> = [
  { value: 'automatic', label: 'Automatic', icon: Sparkles },
  { value: 'bar', label: 'Bar', icon: BarChart3 },
  { value: 'line', label: 'Line', icon: LineChart },
  { value: 'area', label: 'Area', icon: AreaChart },
  { value: 'square', label: 'Square', icon: Square },
  { value: 'circle', label: 'Circle', icon: Circle },
  { value: 'text', label: 'Text', icon: TextIcon },
  { value: 'pie', label: 'Pie', icon: PieChart },
  { value: 'gantt', label: 'Gantt Bar', icon: AlignLeft },
  { value: 'shape', label: 'Shape', icon: Shapes },
];

const MARK_SLOTS: ReadonlyArray<{
  label: string;
  slot: MarkSlot;
  icon: LucideIcon;
}> = [
  { label: 'Colour', slot: 'color', icon: Palette },
  { label: 'Size', slot: 'size', icon: Ruler },
  { label: 'Label', slot: 'label', icon: Tag },
  { label: 'Detail', slot: 'detail', icon: Layers },
  { label: 'Tooltip', slot: 'tooltip', icon: Info },
  { label: 'Shape', slot: 'shape', icon: Shapes },
];

function collectTooltipTokens(sheet: SheetSpec | undefined): string[] {
  if (!sheet) return [];

  const pills: Pill[] = [...sheet.rows, ...sheet.columns];
  if (sheet.marks.color) pills.push(sheet.marks.color);
  if (sheet.marks.size) pills.push(sheet.marks.size);
  pills.push(
    ...sheet.marks.label,
    ...sheet.marks.detail,
    ...sheet.marks.tooltip,
  );

  return Array.from(new Set(pills.map((pill) => pillLabel(pill))));
}

function collectMeasureLabels(sheet: SheetSpec | undefined): string[] {
  if (!sheet) return [];

  const labels = [...sheet.rows, ...sheet.columns]
    .filter((pill) => pill.agg !== 'NONE')
    .map((pill) => pillLabel(pill));

  return Array.from(new Set(labels));
}

export interface MarksCardProps {
  onEditPill?: (pill: Pill, index: number) => void;
}

export function MarksCard({ onEditPill }: MarksCardProps) {
  const [marksCollapsed, toggleMarks] = useCollapsed();
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);
  const sheet = workbook.sheets[activeTab];
  const marks = sheet?.marks;
  const setMarkType = useStore((state) => state.setMarkType);
  const patchMarks = useStore((state) => state.patchMarks);
  const setMarksCard = useStore((state) => state.setMarksCard);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [labelTextOpen, setLabelTextOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState('All');
  const optionsButtonRef = useRef<HTMLButtonElement>(null);
  const optionsPanelRef = useRef<HTMLDivElement>(null);

  const dualAxis = sheet?.dualAxis ?? false;
  const measureLabels = collectMeasureLabels(sheet);
  const selectedTabIsMeasure =
    selectedTab !== 'All' && measureLabels.includes(selectedTab);
  const activeMeasureLabel =
    dualAxis && selectedTabIsMeasure ? selectedTab : null;
  const selectedTabName = activeMeasureLabel ?? 'All';
  const activeMarks: Marks | undefined = marks
    ? activeMeasureLabel
      ? {
          ...marks,
          ...(sheet?.marksCards?.[activeMeasureLabel] ?? {}),
        }
      : marks
    : undefined;

  const type = activeMarks?.type ?? 'automatic';
  const current = MARK_TYPES.find((item) => item.value === type) ?? MARK_TYPES[0];
  const MarkIcon = current.icon;
  const tooltipTokens = collectTooltipTokens(sheet);
  const optionsButtonRect = optionsOpen
    ? optionsButtonRef.current?.getBoundingClientRect()
    : undefined;

  const handleOptionsPatch = (patch: Partial<Marks>): void => {
    if (activeMeasureLabel) {
      setMarksCard(activeMeasureLabel, patch);
    } else {
      patchMarks(patch);
    }
  };

  useEffect(() => {
    if (selectedTab !== 'All' && (!dualAxis || !selectedTabIsMeasure)) {
      setSelectedTab('All');
    }
  }, [dualAxis, selectedTab, selectedTabIsMeasure]);

  useEffect(() => {
    if (!optionsOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOptionsOpen(false);
    };

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (optionsPanelRef.current?.contains(target)) return;
      if (optionsButtonRef.current?.contains(target)) return;
      setOptionsOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [optionsOpen]);

  return (
    <section className={`marks-card${marksCollapsed ? ' card-collapsed' : ''}`} data-testid="marks-card" aria-label="Marks">
      <div className="marks-card-header" style={{ position: 'relative' }}>
        <span className="marks-card-title" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <CardCollapse name="marks" collapsed={marksCollapsed} onToggle={toggleMarks} />
          Marks
        </span>
        <div className="mark-type-control">
          <MarkIcon className="mark-type-icon" size={16} strokeWidth={1.8} />
          <select
            data-testid="mark-type"
            aria-label="Mark type"
            value={current.value}
            onChange={(event) => {
              const nextType = event.target.value as MarkType;
              if (activeMeasureLabel) {
                setMarksCard(activeMeasureLabel, { type: nextType });
              } else {
                setMarkType(nextType);
              }
            }}
          >
            {MARK_TYPES.map((item) => (
              <option value={item.value} key={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <ChevronDown className="mark-type-chevron" size={14} aria-hidden="true" />
        </div>

        <div
          className="marks-card-actions"
          style={{ display: 'flex', alignItems: 'center', gap: 4 }}
        >
          <button
            ref={optionsButtonRef}
            type="button"
            className="marks-card-icon-btn marks-options-btn"
            data-testid="marks-options-btn"
            aria-label="Mark options"
            aria-haspopup="dialog"
            aria-expanded={optionsOpen}
            aria-controls="marks-options-panel"
            title="Options"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 4,
              border: 0,
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              lineHeight: 0,
            }}
            onClick={() => setOptionsOpen((open) => !open)}
          >
            <SlidersHorizontal size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="marks-card-icon-btn marks-tooltip-btn"
            data-testid="marks-tooltip-btn"
            aria-label="Edit tooltip"
            aria-haspopup="dialog"
            aria-expanded={tooltipOpen}
            title="Tooltip"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 4,
              border: 0,
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              lineHeight: 0,
            }}
            onClick={() => {
              setOptionsOpen(false);
              setTooltipOpen(true);
            }}
          >
            <MessageSquare size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        {optionsOpen && activeMarks &&
          createPortal(
            <div
              ref={optionsPanelRef}
              id="marks-options-panel"
              className="marks-options-panel"
              data-testid="marks-options-panel"
              role="dialog"
              aria-label="Mark options"
              style={{
                position: 'fixed',
                top: (optionsButtonRect?.bottom ?? 0) + 6,
                left: optionsButtonRect?.left ?? 0,
                zIndex: 1000,
                width: 300,
                maxWidth: 'calc(100vw - 24px)',
                maxHeight: '70vh',
                overflowY: 'auto',
                padding: 12,
                border: '1px solid #bebebe',
                borderRadius: 0,
                background: '#ffffff',
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.25)',
              }}
            >
              <MarksOptions
                marks={activeMarks}
                hasSizePill={activeMarks.size !== null}
                onPatch={handleOptionsPatch}
                onEditLabelText={() => {
                  setOptionsOpen(false);
                  setLabelTextOpen(true);
                }}
              />
            </div>,
            document.body,
          )}
      </div>

      {dualAxis && (
        <div
          className="marks-card-tabs"
          role="tablist"
          aria-label="Marks cards"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 2,
            marginBottom: 6,
            borderBottom: '1px solid #d4d4d4',
          }}
        >
          {['All', ...measureLabels].map((label) => {
            const selected = selectedTabName === label;
            return (
              <button
                key={label}
                type="button"
                role="tab"
                data-testid={`marks-tab-${label}`}
                aria-selected={selected}
                className={`marks-card-tab${selected ? ' is-active' : ''}`}
                title={label}
                onClick={() => setSelectedTab(label)}
                style={{
                  padding: '4px 8px',
                  border: 0,
                  borderBottom: selected
                    ? '2px solid #4e79a7'
                    : '2px solid transparent',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                  font: 'inherit',
                  fontSize: 12,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      <div className="marks-grid">
        {MARK_SLOTS.map(({ label, slot, icon }) => (
          <MarksSlot
            key={slot}
            label={label}
            slot={slot}
            icon={icon}
            onEditPill={onEditPill}
          />
        ))}
        {(type === 'line' || (type === 'automatic' && sheet && drawsLine(sheet))) && (
          <MarksSlot
            label="Path"
            slot="path"
            icon={RouteIcon}
            onEditPill={onEditPill}
          />
        )}
        {type === 'pie' && (
          <MarksSlot
            label="Angle"
            slot="angle"
            icon={RotateCw}
            onEditPill={onEditPill}
          />
        )}
      </div>

      {labelTextOpen && sheet && (
        <TooltipEditor
          title="Edit Label"
          text={sheet.marks.labelText ?? ''}
          tokens={tooltipTokens}
          onSave={(text) => {
            patchMarks({ labelText: text.trim() === '' ? undefined : text });
            setLabelTextOpen(false);
          }}
          onClose={() => setLabelTextOpen(false)}
        />
      )}

      {tooltipOpen && sheet && (
        <TooltipEditor
          text={sheet.marks.tooltipText ?? ''}
          tokens={tooltipTokens}
          sheets={Object.keys(workbook.sheets).filter(
            (name) => name !== activeTab,
          )}
          tooltipSheet={sheet.marks.tooltipSheet ?? null}
          showTooltips={sheet.marks.showTooltips}
          onSave={(text, tooltipSheet, showTooltips) => {
            patchMarks({
              tooltipText: text,
              tooltipSheet: tooltipSheet ?? null,
              showTooltips: showTooltips === false ? false : undefined,
            });
            setTooltipOpen(false);
          }}
          onClose={() => setTooltipOpen(false)}
        />
      )}
    </section>
  );
}

type LegendSlot = 'color' | 'size' | 'shape';
const LEGEND_SLOTS: ReadonlyArray<LegendSlot> = ['color', 'size', 'shape'];

interface ColumnMatch {
  column: QueryColumn;
  index: number;
}

function findColumn(
  result: QueryResult,
  slot: LegendSlot,
  pill: Pill,
): ColumnMatch | null {
  const label = pillLabel(pill);
  let index = result.columns.findIndex(
    (column) =>
      column.shelf === slot &&
      column.field === pill.field &&
      column.agg === pill.agg,
  );
  if (index < 0) {
    index = result.columns.findIndex(
      (column) => column.shelf === slot && column.field === pill.field,
    );
  }
  if (index < 0) {
    index = result.columns.findIndex(
      (column) =>
        column.shelf === slot && (column.name === label || column.key === label),
    );
  }
  if (index < 0) {
    index = result.columns.findIndex(
      (column) => column.name === label || column.key === label,
    );
  }
  return index < 0 ? null : { column: result.columns[index], index };
}

function displayValue(value: ScalarValue): string {
  if (value === null) return 'Null';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
}

function formatContinuousValue(value: number): string {
  return Math.abs(value) >= 1000 ? compactNumber(value) : formatValue(value);
}

function truncateLabel(label: string, maxLength = 24): string {
  return label.length > maxLength
    ? `${label.slice(0, maxLength - 1)}…`
    : label;
}

function distinctValues(values: ScalarValue[]): ScalarValue[] {
  const seen = new Set<ScalarValue>();
  const distinct: ScalarValue[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      distinct.push(value);
    }
  }
  return distinct.sort((a, b) => {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function numericRange(values: ScalarValue[]): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;

  for (const value of values) {
    let number: number | null = null;
    if (typeof value === 'number' && Number.isFinite(value)) number = value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) number = parsed;
    }
    if (number !== null) {
      min = Math.min(min, number);
      max = Math.max(max, number);
      count += 1;
    }
  }
  return count ? [min, max] : null;
}

export interface LegendPanelProps {
  sheet: SheetSpec;
  result?: QueryResult | null;
  /** Dashboard legend zones only show the colours; editing belongs to the worksheet. */
  readOnly?: boolean;
  /** The sheet whose marks a clicked entry highlights (omit for a legend that cannot highlight). */
  sheetName?: string;
}

export function LegendPanel({ sheet, result, readOnly = false, sheetName }: LegendPanelProps) {
  const legendPick = useUi((state) => state.legendPick);
  const setLegendPick = useUi((state) => state.setLegendPick);
  const picked = sheetName && legendPick?.sheet === sheetName ? legendPick.values : [];
  const pickEntry = (raw: string, additive: boolean, field: string) => {
    if (!sheetName) return;
    const next = additive
      ? picked.includes(raw) ? picked.filter((value) => value !== raw) : [...picked, raw]
      : picked.length === 1 && picked[0] === raw ? [] : [raw];
    setLegendPick(next.length ? { sheet: sheetName, field, values: next } : null);
  };
  const patchMarks = useStore((state) => state.patchMarks);
  const legendSelection = useUi((state) => state.legendSelection);
  const setLegendSelection = useUi((state) => state.setLegendSelection);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [colorMembers, setColorMembers] = useState<string[]>([]);
  const [shapePaletteOpen, setShapePaletteOpen] = useState(false);
  const colorPill = sheet.marks.color;
  const colorMatch =
    result && colorPill ? findColumn(result, 'color', colorPill) : null;
  const colorIsMeasure = Boolean(
    colorPill &&
      (colorPill.agg !== 'NONE' || colorMatch?.column.role === 'measure'),
  );
  const shapePill = sheet.marks.shape;
  const shapeMatch =
    result && shapePill ? findColumn(result, 'shape', shapePill) : null;
  const shapeMembers =
    result && shapeMatch
      ? distinctValues(
          result.rows.map((row) => row[shapeMatch.index] ?? null),
        ).map(displayValue)
      : [];

  const [legendMenu, setLegendMenu] = useState(false);
  const [legendFormatOpen, setLegendFormatOpen] = useState(false);
  const legendFormat = sheet.legendFormat;
  const replaceSheetLegend = useStore((state) => state.replaceSheet);
  const hasLegend = Boolean(sheet.marks.color || sheet.marks.size || sheet.marks.shape);
  if (!readOnly && sheet.hideLegend && hasLegend) {
    return (
      <aside className="legend-panel" data-testid="legend" aria-label="Legend">
        <button type="button" className="ds-button" data-testid="legend-show" onClick={() => replaceSheetLegend({ ...sheet, hideLegend: false })}>
          Show legend
        </button>
      </aside>
    );
  }

  return (
    <aside className="legend-panel" data-testid="legend" aria-label="Legend" style={fontStyle(legendFormat?.labelFont)}>
      {legendFormatOpen && (
        <TextFormatDialog
          heading="Format Legend"
          value={legendFormat ?? {}}
          defaultTitle={sheet.marks.color ? pillLabel(sheet.marks.color) : 'Legend'}
          onSave={(value) => {
            replaceSheetLegend({ ...sheet, legendFormat: Object.keys(value).length ? value : undefined });
            setLegendFormatOpen(false);
          }}
          onClose={() => setLegendFormatOpen(false)}
        />
      )}
      {!readOnly && hasLegend && (
        <div style={{ position: 'relative', textAlign: 'right' }}>
          <button type="button" aria-label="Legend menu" data-testid="legend-menu" style={{ border: 0, background: 'transparent', cursor: 'pointer' }} onClick={() => setLegendMenu((v) => !v)}>▾</button>
          {legendMenu && (
            <div role="menu" style={{ position: 'absolute', right: 0, top: 22, zIndex: 20, background: '#fff', border: '1px solid #c8c8c8', boxShadow: '0 2px 8px rgba(0,0,0,.2)', textAlign: 'left' }}>
              {[
                ['legend-sort-asc', 'Sort Ascending', () => sheet.marks.color && useStore.getState().setSort({ field: sheet.marks.color.field, by: 'alpha', pill: null, direction: 'asc', order: [] })],
                ['legend-sort-desc', 'Sort Descending', () => sheet.marks.color && useStore.getState().setSort({ field: sheet.marks.color.field, by: 'alpha', pill: null, direction: 'desc', order: [] })],
                ['legend-highlighter', 'Show Highlighter', () => useUi.getState().toggleHighlighter()],
                ['legend-format', 'Format…', () => setLegendFormatOpen(true)],
                ['legend-hide', 'Hide Card', () => replaceSheetLegend({ ...sheet, hideLegend: true })],
              ].map(([id, label, run]) => (
                <button key={id as string} type="button" role="menuitem" data-testid={id as string} style={{ display: 'block', width: '100%', padding: '6px 12px', border: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => { setLegendMenu(false); (run as () => void)(); }}>
                  {label as string}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {result &&
        LEGEND_SLOTS.map((slot) => {
          const pill = sheet.marks[slot];
          if (!pill) return null;
          const match = findColumn(result, slot, pill);
          if (!match) return null;

          const values = result.rows.map((row) => row[match.index] ?? null);
          const continuous =
            !pill.discrete &&
            (match.column.role === 'measure' || pill.agg !== 'NONE');
          const title = (!pill.alias && datePillTitle(pill)) || pillLabel(pill);

          // A continuous (green) date: a gradient with date ticks, not one entry per date.
          const continuousDate =
            !pill.discrete &&
            pill.date?.mode === 'trunc' &&
            (match.column.type === 'date' || match.column.type === 'datetime');
          if (continuousDate) {
            const span = dateRange(values);
            const part = pill.date?.part;
            const ticks = span ? [span[0], (span[0] + span[1]) / 2, span[1]] : [];
            return (
              <section className={`legend-section legend-${slot}`} key={slot}>
                <h3 className="legend-title" title={title} style={slot === 'color' ? { ...fontStyle(legendFormat?.titleFont) } : undefined}>{slot === 'color' && legendFormat?.title ? legendFormat.title : title}</h3>
                <div className="legend-gradient" role="img" aria-label={`${title} continuous date range`} data-testid={`legend-date-gradient-${slot}`} />
                <div className="legend-range" data-testid={`legend-date-ticks-${slot}`}>
                  {ticks.length ? [ticks[0], ticks[2]].map((tick, index) => <span key={index}>{formatLegendDate(tick, part)}</span>) : <span>—</span>}
                </div>
              </section>
            );
          }

          if (continuous) {
            const range = numericRange(values);
            return (
              <section className={`legend-section legend-${slot}`} key={slot}>
                <h3 className="legend-title" title={title} style={slot === 'color' ? { ...fontStyle(legendFormat?.titleFont) } : undefined}>{slot === 'color' && legendFormat?.title ? legendFormat.title : title}</h3>
                <div
                  className="legend-gradient"
                  role="img"
                  aria-label={`${title} continuous range`}
                  style={slot === 'color' && range && range[0] < 0 && range[1] > 0 && !sheet.marks.colorPalette
                    ? { background: 'linear-gradient(to right, #d9822b, #f5f5f5, #2b5c8a)' }
                    : undefined}
                />
                <div className="legend-range">
                  <span>{range ? formatContinuousValue(range[0]) : '—'}</span>
                  <span>{range ? formatContinuousValue(range[1]) : '—'}</span>
                </div>
              </section>
            );
          }

          return (
            <section className={`legend-section legend-${slot}`} key={slot}>
              <h3 className="legend-title" title={title} style={slot === 'color' ? { ...fontStyle(legendFormat?.titleFont) } : undefined}>{slot === 'color' && legendFormat?.title ? legendFormat.title : title}</h3>
              <ul className="legend-list">
                {(() => {
                  // The same resolved colours as the Vega spec: colorMap first, then the sheet's palette by domain order.
                  const map = slot === 'color' ? sheet.marks.colorMap : undefined;
                  const hasMap = Boolean(map && Object.keys(map).length);
                  const scale = colorScaleFor(slot === 'color' ? sheet.marks.colorPalette : null, 'dimension') as { range?: unknown };
                  const base = Array.isArray(scale.range) && scale.range.length ? (scale.range as string[]) : categorical();
                  const ordered = hasMap
                    ? [...new Set(values.filter((v) => v != null).map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) as ScalarValue[]
                    : distinctValues(values);
                  // A manual order (dragged in the legend) changes the order shown and used by the view, not the colours.
                  const manual = slot === 'color' ? sheet.sort.find((e) => e.field === pill.field && e.by === 'manual')?.order.map(String) : undefined;
                  const shownOrder = manual?.length
                    ? [...manual.filter((m) => ordered.some((o) => String(o) === m)).map((m) => ordered.find((o) => String(o) === m)!), ...ordered.filter((o) => !manual.includes(String(o)))]
                    : ordered;
                  // Measure Names: the order of the Measure Values card.
                  const cardOrder = pill.field === ':Measure Names' && result ? measureNamesOrder(sheet, result) : [];
                  const finalOrder = cardOrder.length
                    ? [...shownOrder].sort((a, b) => (cardOrder.indexOf(String(a)) + 1 || 1e9) - (cardOrder.indexOf(String(b)) + 1 || 1e9))
                    : shownOrder;
                  return finalOrder.map((value) => {
                  const index = ordered.findIndex((o) => String(o) === String(value));
                  const color = (hasMap && map?.[String(value)]) || base[index % base.length];
                  const label = displayValue(value);
                  return (
                    <li
                      draggable={!readOnly && slot === 'color'}
                      onDragStart={(event) => { event.dataTransfer.setData('text/x-legend-member', String(value)); event.dataTransfer.effectAllowed = 'move'; }}
                      onDragOver={(event) => { if (!readOnly && slot === 'color') event.preventDefault(); }}
                      onDrop={(event) => {
                        if (readOnly || slot !== 'color') return;
                        const from = event.dataTransfer.getData('text/x-legend-member');
                        const to = String(value);
                        if (!from || from === to) return;
                        event.preventDefault();
                        const current = shownOrder.map(String);
                        const next = current.filter((m) => m !== from);
                        next.splice(next.indexOf(to), 0, from);
                        useStore.getState().setSort({ field: pill.field, by: 'manual', pill: null, direction: 'asc', order: next });
                      }}
                      className={`legend-item${sheetName ? ' legend-item--click' : ''}${picked.includes(String(value)) ? ' legend-item--on' : ''}${picked.length && !picked.includes(String(value)) ? ' legend-item--dim' : ''}${!sheetName && slot === 'color' && legendSelection.includes(String(value)) ? ' is-selected' : ''}`}
                      key={index}
                      data-testid={slot === 'color' || sheetName ? `legend-item-${String(value)}` : undefined}
                      role={sheetName && slot === 'color' ? 'button' : undefined}
                      aria-pressed={sheetName && slot === 'color' ? picked.includes(String(value)) : undefined}
                      tabIndex={sheetName && slot === 'color' ? 0 : undefined}
                      style={!sheetName && slot === 'color' ? { cursor: 'pointer', outline: legendSelection.includes(String(value)) ? '1px solid #4e79a7' : undefined } : undefined}
                      onClick={slot === 'color' && value !== null ? (event) => {
                        if (sheetName) {
                          pickEntry(String(value), event.ctrlKey || event.metaKey, match.column.field);
                          return;
                        }
                        // The editor's own legend: highlight members through the UI store (Ctrl-click adds).
                        const v = String(value);
                        const now = legendSelection;
                        if (event.ctrlKey || event.metaKey) {
                          setLegendSelection(now.includes(v) ? now.filter((x) => x !== v) : [...now, v]);
                        } else {
                          setLegendSelection(now.length === 1 && now[0] === v ? [] : [v]);
                        }
                      } : undefined}
                      onKeyDown={sheetName && slot === 'color' && value !== null ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          pickEntry(String(value), event.ctrlKey || event.metaKey, match.column.field);
                        }
                      } : undefined}
                    >
                      {slot === 'shape' ? (
                        // The legend draws the member's shape, not a square.
                        <span className="legend-swatch legend-swatch--shape" data-shape={sheet.marks.shapePalette?.[String(value)] ?? DEFAULT_SHAPES[index % DEFAULT_SHAPES.length]} aria-hidden="true" style={{ fontSize: 11, lineHeight: '10px', width: 12, textAlign: 'center' }}>
                          {glyphFor(sheet.marks.shapePalette?.[String(value)] ?? DEFAULT_SHAPES[index % DEFAULT_SHAPES.length]!)}
                        </span>
                      ) : slot === 'size' ? (
                        // A discrete Size: sized squares, graduated by member order.
                        <span
                          className="legend-swatch legend-swatch--size"
                          data-size-px={sizeStep(index, ordered.length)}
                          aria-hidden="true"
                          style={{ backgroundColor: '#8a9bb0', width: sizeStep(index, ordered.length), height: sizeStep(index, ordered.length) }}
                        />
                      ) : (
                      <span
                        className="legend-swatch"
                        data-color={color}
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                      )}
                      <span className="legend-value" title={label}>
                        {truncateLabel(label)}
                      </span>
                    </li>
                  );
                  });
                })()}
              </ul>
            </section>
          );
        })}

      {colorPill && !readOnly && (
        <button
          type="button"
          className="legend-edit-colors"
          data-testid="legend-edit-colors"
          aria-haspopup="dialog"
          aria-expanded={paletteOpen}
          onClick={() => {
            setPaletteOpen(true);
            if (colorPill && !colorIsMeasure) {
              void fetchDistinct(colorPill).then(setColorMembers, () => setColorMembers([]));
            }
          }}
        >
          Edit Colors…
        </button>
      )}

      {shapePill && !readOnly && (
        <button
          type="button"
          className="legend-edit-shapes"
          data-testid="legend-edit-shapes"
          aria-haspopup="dialog"
          aria-expanded={shapePaletteOpen}
          onClick={() => setShapePaletteOpen(true)}
        >
          Edit Shapes…
        </button>
      )}

      {paletteOpen && colorPill && (
        <ColorPaletteDialog
          kind={colorIsMeasure ? 'continuous' : 'categorical'}
          value={sheet.marks.colorPalette}
          members={colorMembers}
          colorMap={sheet.marks.colorMap}
          onSave={(value, map) => {
            patchMarks({
              colorPalette: value,
              ...(map !== undefined ? { colorMap: Object.keys(map).length ? map : undefined } : {}),
            });
            setPaletteOpen(false);
          }}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      {shapePaletteOpen && shapePill && (
        <ShapePaletteDialog
          members={shapeMembers}
          value={sheet.marks.shapePalette}
          onSave={(value) => {
            patchMarks({ shapePalette: value });
            setShapePaletteOpen(false);
          }}
          onClose={() => setShapePaletteOpen(false)}
        />
      )}
    </aside>
  );
}

export default MarksCard;

/** Automatic resolves to a line: a date is the innermost dimension on the axis shelf opposite the measure. */
function drawsLine(sheet: SheetSpec): boolean {
  const isMeasure = (pill: Pill) => pill.agg !== 'NONE' && !pill.discrete && pill.date == null;
  const measureShelf = sheet.rows.some(isMeasure) ? 'rows' : sheet.columns.some(isMeasure) ? 'columns' : null;
  if (!measureShelf) return false;
  const axis = measureShelf === 'rows' ? sheet.columns : sheet.rows;
  const innermost = [...axis].reverse().find((pill) => !isMeasure(pill));
  return innermost?.date != null;
}

/** Edge of a Size legend square for the member at `index` of `count`: 6px up to 16px. */
function sizeStep(index: number, count: number): number {
  return count <= 1 ? 12 : Math.round(6 + (10 * index) / (count - 1));
}
