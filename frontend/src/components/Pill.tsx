// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/// <reference types="vite/client" />

import { defaultComputeUsing } from '../tableCalcDefault';
import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  Check,
  ChevronRight,
  Hash,
  Type as TypeIcon,
} from 'lucide-react';
import { fetchFilterValues, memberStrings } from '../authoringApi';
import { endDrag, startDrag } from '../dnd';
import { SortDialog } from '../dialogs/SortDialog';
import { TableCalcDialog } from '../dialogs/TableCalcDialog';
import { useStore } from '../store';
import { isMissingField } from '../pillMissing';
import { PillInlineEditor } from './PillInlineEditor';
import { useUi } from '../uiStore';
import { pillLabel } from '../types';
import { isRecordCountField, recordCountLabel } from '../recordCount';
import type {
  Agg,
  DatePart,
  FormatSpec,
  Pill as PillModel,
  SheetSpec,
  TableCalcType,
  ComputeUsing,
} from '../types';
import './Pill.css';

export interface PillProps {
  pill: PillModel;
  shelf: string;
  index: number;
  onChange: (patch: Partial<PillModel>) => void;
  onRemove: () => void;
  onEdit: () => void;
}

interface FormatDialogProps {
  field: string;
  isDate: boolean;
  sample: string | number;
  value: FormatSpec;
  onSave: (value: FormatSpec) => void;
  onClose: () => void;
}

type FormatDialogComponent = React.ComponentType<FormatDialogProps>;

interface FormatDialogModule {
  FormatDialog?: FormatDialogComponent;
  default?: FormatDialogComponent;
}

const bundledFormatDialogs = import.meta.glob(
  '../dialogs/FormatDialog.tsx',
  { eager: true },
) as Record<string, FormatDialogModule>;

const bundledFormatDialog = Object.values(bundledFormatDialogs)[0];
let resolvedFormatDialog: FormatDialogComponent | null =
  bundledFormatDialog?.FormatDialog ?? bundledFormatDialog?.default ?? null;

const formatDialogSpecifier = '../dialogs/FormatDialog';

async function loadFormatDialog(): Promise<FormatDialogComponent | null> {
  if (resolvedFormatDialog) return resolvedFormatDialog;

  try {
    const module = (await import(
      /* @vite-ignore */ formatDialogSpecifier
    )) as FormatDialogModule;
    return module.FormatDialog ?? module.default ?? null;
  } catch {
    return null;
  }
}

const formatDialogPromise = loadFormatDialog();
void formatDialogPromise.then((component) => {
  if (component) resolvedFormatDialog = component;
});

function StandaloneFormatDialog({
  field,
  isDate,
  sample,
  value,
  onSave,
  onClose,
}: FormatDialogProps) {
  const [draft, setDraft] = React.useState<FormatSpec>(() => ({ ...value }));

  const numericSample =
    typeof sample === 'number' && typeof draft.decimals === 'number'
      ? sample.toFixed(draft.decimals)
      : String(sample);
  const preview = isDate
    ? String(sample)
    : `${draft.prefix ?? ''}${numericSample}${draft.suffix ?? ''}`;

  return (
    <div className="dialog-backdrop">
      <div
        className="dialog format-dialog"
        data-testid="format-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Format ${field}`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <div className="dialog-header">
          <h2>Format {field}</h2>
          <button
            type="button"
            className="dialog-close"
            data-testid="format-close"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="dialog-body">
          <div className="format-sample">
            <span>Sample</span>
            <output data-testid="format-sample">{preview}</output>
          </div>

          {isDate ? (
            <label>
              <span>Date format</span>
              <input
                type="text"
                data-testid="format-date"
                value={draft.date ?? ''}
                onChange={(event) => {
                  const date = event.currentTarget.value;
                  setDraft((current) => ({ ...current, date }));
                }}
              />
            </label>
          ) : (
            <>
              <label>
                <span>Decimals</span>
                <input
                  type="number"
                  data-testid="format-decimals"
                  min={0}
                  max={12}
                  step={1}
                  value={draft.decimals ?? ''}
                  onChange={(event) => {
                    const text = event.currentTarget.value;
                    setDraft((current) => ({
                      ...current,
                      decimals: text === '' ? null : Number(text),
                    }));
                  }}
                />
              </label>
              <label>
                <span>Prefix</span>
                <input
                  type="text"
                  data-testid="format-prefix"
                  value={draft.prefix ?? ''}
                  onChange={(event) => {
                    const prefix = event.currentTarget.value;
                    setDraft((current) => ({ ...current, prefix }));
                  }}
                />
              </label>
              <label>
                <span>Suffix</span>
                <input
                  type="text"
                  data-testid="format-suffix"
                  value={draft.suffix ?? ''}
                  onChange={(event) => {
                    const suffix = event.currentTarget.value;
                    setDraft((current) => ({ ...current, suffix }));
                  }}
                />
              </label>
            </>
          )}
        </div>

        <div className="dialog-actions">
          <button
            type="button"
            data-testid="format-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            data-testid="format-save"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function FormatDialog(props: FormatDialogProps) {
  const [Dialog, setDialog] = React.useState<FormatDialogComponent | null>(
    () => resolvedFormatDialog,
  );

  React.useEffect(() => {
    if (Dialog) return;

    let active = true;
    void formatDialogPromise.then((component) => {
      if (active && component) setDialog(() => component);
    });

    return () => {
      active = false;
    };
  }, [Dialog]);

  const Component = Dialog ?? StandaloneFormatDialog;
  return <Component {...props} />;
}

const AGGREGATIONS: Array<{ label: string; slug: string; agg: Agg }> = [
  { label: 'Sum', slug: 'sum', agg: 'SUM' },
  { label: 'Average', slug: 'average', agg: 'AVG' },
  { label: 'Min', slug: 'min', agg: 'MIN' },
  { label: 'Max', slug: 'max', agg: 'MAX' },
  { label: 'Count', slug: 'count', agg: 'COUNT' },
  { label: 'Count (Distinct)', slug: 'count-distinct', agg: 'COUNTD' },
  { label: 'Median', slug: 'median', agg: 'MEDIAN' },
  { label: 'Std. Dev', slug: 'stdev', agg: 'STDEV' },
  { label: 'Std. Dev (Pop.)', slug: 'stdevp', agg: 'STDEVP' },
  { label: 'Variance', slug: 'var', agg: 'VAR' },
  { label: 'Variance (Pop.)', slug: 'varp', agg: 'VARP' },
  { label: 'Attribute', slug: 'attr', agg: 'ATTR' },
];

const DATE_PARTS: Array<{ label: string; part: DatePart }> = [
  { label: 'Year', part: 'year' },
  { label: 'Quarter', part: 'quarter' },
  { label: 'Month', part: 'month' },
  { label: 'Day', part: 'day' },
  { label: 'Week', part: 'week' },
  { label: 'Weekday', part: 'weekday' },
  { label: 'Day of Year', part: 'dayofyear' },
  { label: 'ISO Week', part: 'isoweek' },
  { label: 'ISO Year', part: 'isoyear' },
  { label: 'ISO Quarter', part: 'isoquarter' },
  { label: 'Month / Year', part: 'monthyear' },
];

const TABLE_CALCS: Array<{ label: string; slug: string; type: TableCalcType }> = [
  { label: 'Running Total', slug: 'running-total', type: 'running_total' },
  { label: 'Difference', slug: 'difference', type: 'difference' },
  {
    label: 'Percent Difference',
    slug: 'percent-difference',
    type: 'percent_difference',
  },
  {
    label: 'Percent of Total',
    slug: 'percent-of-total',
    type: 'percent_of_total',
  },
  { label: 'Rank', slug: 'rank', type: 'rank' },
  { label: 'Moving Average', slug: 'moving-average', type: 'moving_average' },
  { label: 'Percentile', slug: 'percentile-calc', type: 'percentile' },
];

/** Quick calculations that need a date on the view. */
const DATE_TABLE_CALCS: Array<{ label: string; slug: string; type: TableCalcType }> = [
  { label: 'Year over Year Growth', slug: 'yoy-growth', type: 'yoy_growth' },
  { label: 'YTD Total', slug: 'ytd-total', type: 'ytd_total' },
  { label: 'Compound Growth Rate', slug: 'compound-growth', type: 'compound_growth' },
];

const COMPUTE_USING: Array<{ label: string; value: ComputeUsing }> = [
  { label: 'Table (Across)', value: 'table_across' },
  { label: 'Table (Down)', value: 'table_down' },
  { label: 'Table (Across then Down)', value: 'table_across_then_down' },
  { label: 'Pane (Across)', value: 'pane_across' },
  { label: 'Pane (Down)', value: 'pane_down' },
  { label: 'Cell', value: 'cell' },
];

const MENU_FALLBACK_WIDTH = 224;
const MENU_FALLBACK_HEIGHT = 400;
const MENU_MIN_TOP = 8;

interface MenuItemProps {
  slug: string;
  label: string;
  onSelect: () => void;
  checked?: boolean;
  testId?: string;
  disabled?: boolean;
  title?: string;
}

function MenuItem({ slug, label, onSelect, checked, testId, disabled, title }: MenuItemProps) {
  return (
    <button
      type="button"
      className="pill-menu-item"
      data-testid={testId ?? `menu-${slug}`}
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={onSelect}
    >
      <span className="pill-menu-check" aria-hidden="true">
        {checked ? <Check size={13} strokeWidth={2.5} /> : null}
      </span>
      <span>{label}</span>
    </button>
  );
}

function displayPillLabel(pill: PillModel): string {
  const label = pillLabel(pill);

  // Tableau writes an aggregate calculation on a shelf as AGG(Name).
  if (pill.agg === 'AGG' && !pill.alias) {
    if (pill.field.includes('[')) return pill.field; // an ad hoc calculation is named by its formula
    return isRecordCountField(pill.field) ? recordCountLabel(pill.field) : `AGG(${pill.field})`;
  }

  // Tableau abbreviates the count aggregations on a shelf: CNT(Name), CNTD(Name).
  if (!pill.alias && (pill.agg === 'COUNTD' || pill.agg === 'COUNT') && label === `${pill.agg}(${pill.field})`) {
    return `${pill.agg === 'COUNTD' ? 'CNTD' : 'CNT'}(${pill.field})`;
  }

  if (!pill.agg.startsWith('PERCENTILE:')) return label;

  // pillLabel renders aggregate names verbatim. Present its parameterized
  // percentile form as a function with the quantile as a second argument,
  // while preserving aliases, dates, and the special measure pills.
  if (label !== `${pill.agg}(${pill.field})`) return label;

  const quantile = pill.agg.slice('PERCENTILE:'.length);
  return `PERCENTILE(${pill.field}, ${quantile})`;
}

export function Pill({
  pill,
  shelf,
  index,
  onChange,
  onRemove,
  onEdit,
}: PillProps) {
  const [open, setOpen] = React.useState(false);
  const [tableCalcOpen, setTableCalcOpen] = React.useState(false);
  const [computeUsingOpen, setComputeUsingOpen] = React.useState(false);
  const [percentileOpen, setPercentileOpen] = React.useState(false);
  const [inlineEdit, setInlineEdit] = React.useState(false);
  const [percentileDraft, setPercentileDraft] = React.useState('50');
  const [formatOpen, setFormatOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [sortMembers, setSortMembers] = React.useState<string[] | null>(null);
  const [tableCalcEditorOpen, setTableCalcEditorOpen] = React.useState(false);
  const [menuPosition, setMenuPosition] = React.useState({
    top: MENU_MIN_TOP,
    left: MENU_MIN_TOP,
  });
  const hostRef = React.useRef<HTMLDivElement>(null);
  const pillRef = React.useRef<HTMLDivElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const sortRequestRef = React.useRef(0);

  const workbook = useStore((state) => state.workbook);
  const sheet = useStore(
    (state) => state.workbook.sheets[state.activeTab],
  );
  const setFormat = useStore((state) => state.setFormat);

  const tableCalcDimensions = React.useMemo(() => {
    const dimensions: string[] = [];
    const shelfPills = [
      ...(sheet?.rows ?? []),
      ...(sheet?.columns ?? []),
    ];

    for (const shelfPill of shelfPills) {
      const shelfPillIsMeasure =
        shelfPill.date == null && shelfPill.agg !== 'NONE';
      if (!shelfPill.discrete || shelfPillIsMeasure) continue;

      const name = pillLabel(shelfPill);
      if (!dimensions.includes(name)) dimensions.push(name);
    }

    return dimensions;
  }, [sheet]);

  const dateOnView = [...(sheet?.rows ?? []), ...(sheet?.columns ?? [])].some(
    (shelfPill) => shelfPill.date != null,
  );

  const sortMeasures = React.useMemo(() => {
    const measures: Array<{ label: string; pill: PillModel }> = [];
    const shelfPills = [
      ...(sheet?.rows ?? []),
      ...(sheet?.columns ?? []),
    ];

    for (const shelfPill of shelfPills) {
      if (shelfPill.agg === 'NONE') continue;
      measures.push({ label: pillLabel(shelfPill), pill: shelfPill });
    }

    return measures;
  }, [sheet]);

  const label = displayPillLabel(pill);
  const isDate = pill.date != null;
  const isMeasure = !isDate && pill.agg !== 'NONE';
  // A group field on a shelf: its pill menu reopens the group dialog (Edit Group…).
  const editableGroup = useStore((state) => {
    const source = state.workbook.datasources.find((item) => item.id === state.workbook.sheets[state.activeTab]?.datasource);
    return source?.groups?.find((group) => group.name === pill.field) ?? null;
  });
  const Icon = isDate ? CalendarDays : isMeasure ? Hash : TypeIcon;
  const formatKey = isMeasure ? label : pill.field;
  const canSort =
    pill.discrete && (shelf === 'rows' || shelf === 'columns');

  const percentileValue = Number(percentileDraft);
  const percentileValid =
    percentileDraft.trim() !== '' &&
    Number.isFinite(percentileValue) &&
    percentileValue >= 0 &&
    percentileValue <= 100;

  const isFilter = shelf === 'filters';
  const missing = useStore((state) => isMissingField(pill, state.workbook, state.workbook.sheets[state.activeTab]?.datasource, state.fields));
  const sheetForPill = useStore((state) => state.workbook.sheets[state.activeTab]);
  const replaceSheetFromPill = useStore((state) => state.replaceSheet);
  const addFilterFromPill = useStore((state) => state.addFilter);
  const [selected, setSelected] = React.useState(false);
  const [addCalcOpen, setAddCalcOpen] = React.useState(false);
  const filterEntry = useStore((state) =>
    isFilter ? state.workbook.sheets[state.activeTab]?.filters[index] : undefined,
  );
  const updateFilterAt = useStore((state) => state.updateFilter);

  const closeMenu = React.useCallback(() => {
    setOpen(false);
    setTableCalcOpen(false);
    setPercentileOpen(false);
  }, []);

  const closeSort = React.useCallback(() => {
    sortRequestRef.current += 1;
    setSortOpen(false);
    setSortMembers(null);
  }, []);

  React.useEffect(() => {
    return () => {
      sortRequestRef.current += 1;
    };
  }, []);

  const updateMenuPosition = React.useCallback(() => {
    const anchor = pillRef.current ?? hostRef.current;
    if (!anchor) return;

    const anchorRect = anchor.getBoundingClientRect();
    const menu = menuRef.current;
    const menuRect = menu?.getBoundingClientRect();
    const menuWidth =
      menu?.offsetWidth || menuRect?.width || MENU_FALLBACK_WIDTH;
    const menuHeight =
      menu?.offsetHeight || menuRect?.height || MENU_FALLBACK_HEIGHT;

    let left = anchorRect.left;
    if (left < 0) left = 0;
    if (left + menuWidth > window.innerWidth) {
      left = Math.max(0, window.innerWidth - menuWidth);
    }

    let top = anchorRect.bottom + 4;
    if (top + menuHeight > window.innerHeight) {
      top = Math.max(MENU_MIN_TOP, window.innerHeight - menuHeight);
    }
    if (top < 0) top = 0;

    setMenuPosition((current) =>
      current.top === top && current.left === left
        ? current
        : { top, left },
    );
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return;

    updateMenuPosition();
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);

    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
    };
  }, [open, tableCalcOpen, percentileOpen, updateMenuPosition]);

  React.useEffect(() => {
    if (!open) return;

    const outside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (hostRef.current?.contains(target) ||
          menuRef.current?.contains(target))
      ) {
        return;
      }
      closeMenu();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };

    document.addEventListener('mousedown', outside);
    document.addEventListener('click', outside);
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', keydown);
    };
  }, [open, closeMenu]);

  const select = (patch: Partial<PillModel>) => {
    closeMenu();
    onChange(patch);
  };
  const edit = () => {
    closeMenu();
    onEdit();
  };
  const openFormat = () => {
    closeMenu();
    // A text (discrete dimension) pill has no number format: Format… opens the Format pane on the left.
    if (!isMeasure && !isDate) {
      document.querySelector<HTMLElement>('[data-testid=dp-tab-format]')?.click();
      return;
    }
    setFormatOpen(true);
  };
  const openSort = () => {
    closeMenu();
    if (!sheet) return;

    const request = ++sortRequestRef.current;
    setSortOpen(true);
    setSortMembers(null);

    void fetchFilterValues(
      workbook,
      sheet,
      { ...pill, agg: 'NONE', discrete: true },
      'database',
    )
      .then((result) => {
        if (sortRequestRef.current !== request) return;
        setSortMembers(memberStrings(result.values, result.hasNull));
      })
      .catch(() => {
        if (sortRequestRef.current !== request) return;
        setSortOpen(false);
        setSortMembers(null);
      });
  };
  const openTableCalcEditor = () => {
    closeMenu();
    setTableCalcEditorOpen(true);
  };
  const applyPercentile = () => {
    if (!percentileValid) return;
    select({ agg: `PERCENTILE:${percentileValue / 100}` as Agg });
  };

  return (
    <>
      <div className="pill-host" ref={hostRef}>
        <div
          ref={pillRef}
          className={`pill ${pill.discrete ? 'pill-discrete' : 'pill-continuous'}${missing ? ' pill-invalid' : ''}`}
          data-testid="pill"
          data-invalid={missing ? 'true' : undefined}
          title={missing ? `${label}: the field no longer exists` : label}
          draggable={!inlineEdit}
          onDragStart={(event) => {
            closeMenu();
            startDrag(event, { kind: 'pill', shelf, index, pill });
          }}
          tabIndex={0}
          aria-selected={selected}
          data-selected={selected ? 'true' : undefined}
          onClick={() => setSelected(true)}
          onBlur={() => setSelected(false)}
          onKeyDown={(event) => {
            if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              onRemove();
            }
          }}
          onDragEnd={(event) => {
            endDrag();
            // Dropped on nothing (outside every drop target): Tableau removes it.
            if (event.dataTransfer?.dropEffect === 'none' && !event.ctrlKey && !event.metaKey) {
              onRemove();
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            setTableCalcOpen(false);
            setPercentileOpen(false);
            setOpen(true);
          }}
          onDoubleClick={() => {
            closeMenu();
            setInlineEdit(true);
          }}
        >
          {missing ? (
            <span className="pill-icon pill-invalid-mark" data-testid="pill-invalid" aria-label="Invalid field">!</span>
          ) : (
            <Icon className="pill-icon" size={13} aria-hidden="true" />
          )}
          {inlineEdit && sheet ? (
            <PillInlineEditor
              pill={pill}
              datasource={sheet.datasource}
              onCommit={(patch) => {
                setInlineEdit(false);
                onChange(patch);
              }}
              onCancel={() => setInlineEdit(false)}
            />
          ) : (
            <span className="pill-label">{label}</span>
          )}
          {pill.tableCalc && (
            <span className="pill-delta" data-testid="pill-delta" title="Table calculation" aria-label="Table calculation">
              Δ
            </span>
          )}
          <button
            type="button"
            className="pill-caret"
            aria-label="Pill menu"
            title="Menu"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              setTableCalcOpen(false);
              setPercentileOpen(false);
              setOpen((value) => !value);
            }}
          >
            ▾
          </button>
        </div>
      </div>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="pill-menu"
            data-testid="pill-menu"
            role="menu"
            style={{
              position: 'fixed',
              top: menuPosition.top,
              left: menuPosition.left,
              zIndex: 1000,
              maxHeight: 'calc(100vh - 16px)',
              overflowY: 'auto',
            }}
            onContextMenu={(event) => event.preventDefault()}
          >
            {isFilter ? (
              <>
                <MenuItem
                  slug="filter-edit"
                  testId="pill-menu-filter-edit"
                  label="Filter…"
                  onSelect={() => {
                    closeMenu();
                    window.dispatchEvent(
                      new CustomEvent('chartlane:edit-filter', { detail: { index } }),
                    );
                  }}
                />
                <MenuItem
                  slug="show-filter"
                  testId="pill-menu-show-filter"
                  label="Show Filter"
                  checked={filterEntry?.show === true}
                  onSelect={() => {
                    closeMenu();
                    updateFilterAt(index, { show: !(filterEntry?.show === true) });
                  }}
                />
                <MenuItem
                  slug="apply-all"
                  testId="pill-menu-apply-all"
                  label="Apply to Worksheets: All Using This Data Source"
                  checked={filterEntry?.applyTo === 'all'}
                  onSelect={() => {
                    closeMenu();
                    updateFilterAt(index, { applyTo: 'all' });
                  }}
                />
                <MenuItem
                  slug="apply-this"
                  testId="pill-menu-apply-this"
                  label="Apply to Worksheets: This Worksheet Only"
                  checked={!filterEntry?.applyTo || filterEntry.applyTo === 'this'}
                  onSelect={() => {
                    closeMenu();
                    updateFilterAt(index, { applyTo: 'this' });
                  }}
                />
                <MenuItem
                  slug="add-context"
                  testId="pill-menu-context"
                  label="Add to Context"
                  checked={filterEntry?.context === true}
                  onSelect={() => {
                    closeMenu();
                    updateFilterAt(index, { context: !(filterEntry?.context === true) });
                  }}
                />
                <MenuItem
                  slug="filter-clear"
                  testId="pill-menu-filter-clear"
                  label="Clear Filter"
                  onSelect={() => {
                    closeMenu();
                    updateFilterAt(
                      index,
                      filterEntry?.kind === 'range'
                        ? { min: null, max: null }
                        : { values: [], exclude: false },
                    );
                  }}
                />
                <MenuItem
                  slug="remove"
                  label="Remove"
                  onSelect={() => {
                    closeMenu();
                    onRemove();
                  }}
                />
              </>
            ) : (
              <>
            {!isMeasure && !isDate && !pill.tableCalc && pill.agg === 'NONE' && (
              <>
                <div className="pill-menu-heading">Measure</div>
                {AGGREGATIONS.filter((option) => ['COUNT', 'COUNTD', 'MIN', 'MAX', 'ATTR'].includes(option.agg)).map((option) => (
                  <MenuItem
                    key={option.agg}
                    slug={`dim-${option.slug}`}
                    label={option.label}
                    onSelect={() => select({ agg: option.agg, discrete: false })}
                  />
                ))}
                <div className="pill-menu-separator" role="separator" />
              </>
            )}
            {isMeasure && !pill.tableCalc && pill.agg !== 'AGG' && (
              <>
                <MenuItem
                  slug="to-dimension"
                  label="Dimension"
                  onSelect={() => select({ agg: 'NONE', discrete: true })}
                />
                <div className="pill-menu-separator" role="separator" />
              </>
            )}
            {isMeasure && !pill.tableCalc && pill.agg !== 'AGG' && (
              <>
                <div className="pill-menu-heading">Total Using</div>
                {(['auto', 'sum', 'avg', 'min', 'max'] as const).map((mode) => (
                  <MenuItem
                    key={mode}
                    slug={`total-using-${mode}`}
                    label={{ auto: 'Automatic', sum: 'Sum', avg: 'Average', min: 'Minimum', max: 'Maximum' }[mode]}
                    checked={(pill.totalUsing ?? 'auto') === mode}
                    onSelect={() => select({ totalUsing: mode === 'auto' ? undefined : mode })}
                  />
                ))}
                <div className="pill-menu-separator" role="separator" />
              </>
            )}
            {isMeasure && pill.agg !== 'AGG' && (
              <>
                <div className="pill-menu-heading">Measure</div>
                {AGGREGATIONS.map((option) => (
                  <MenuItem
                    key={option.agg}
                    slug={option.slug}
                    label={option.label}
                    checked={pill.agg === option.agg}
                    onSelect={() => select({ agg: option.agg })}
                  />
                ))}
                <MenuItem
                  slug="percentile"
                  testId="pill-agg-percentile"
                  label="Percentile…"
                  checked={pill.agg.startsWith('PERCENTILE:')}
                  onSelect={() => setPercentileOpen((value) => !value)}
                />
                {percentileOpen && (
                  <div
                    className="pill-menu-subitems pill-percentile-editor"
                    role="group"
                    aria-label="Percentile"
                  >
                    <input
                      type="number"
                      className="pill-percentile-input"
                      data-testid="pill-percentile-input"
                      aria-label="Percentile (0-100)"
                      min={0}
                      max={100}
                      step="any"
                      size={4}
                      value={percentileDraft}
                      onChange={(event) => {
                        setPercentileDraft(event.currentTarget.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          applyPercentile();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="pill-percentile-ok"
                      data-testid="pill-percentile-ok"
                      disabled={!percentileValid}
                      onClick={applyPercentile}
                    >
                      OK
                    </button>
                  </div>
                )}
                <div className="pill-menu-separator" role="separator" />
              </>
            )}

            {isDate && (
              <>
                {(['part', 'trunc'] as const).map((mode) => (
                  <React.Fragment key={mode}>
                    <div className="pill-menu-heading">
                      {mode === 'part' ? 'Date part' : 'Exact date'}
                    </div>
                    {DATE_PARTS.map((option) => (
                      <MenuItem
                        key={`${mode}-${option.part}`}
                        slug={`${mode}-${option.part}`}
                        label={option.label}
                        checked={
                          pill.date?.part === option.part &&
                          pill.date.mode === mode
                        }
                        // Date parts are discrete (blue); the exact-date list is a continuous (green) axis.
                        onSelect={() =>
                          select({ date: { part: option.part, mode }, discrete: mode === 'part' })
                        }
                      />
                    ))}
                  </React.Fragment>
                ))}
                <div className="pill-menu-heading">More</div>
                <MenuItem
                  slug="more-week-number"
                  label="Week Number"
                  checked={pill.date?.part === 'week' && pill.date.mode === 'part'}
                  onSelect={() => select({ date: { part: 'week', mode: 'part' }, discrete: true })}
                />
                <MenuItem
                  slug="more-custom"
                  label="Custom…"
                  checked={false}
                  onSelect={() => closeMenu()}
                />
                <MenuItem
                  slug="show-missing"
                  testId="pill-menu-show-missing"
                  label="Show Missing Values"
                  checked={(sheetForPill?.showMissing ?? []).includes(label)}
                  onSelect={() => {
                    closeMenu();
                    if (!sheetForPill) return;
                    const on = sheetForPill.showMissing ?? [];
                    replaceSheetFromPill({
                      ...sheetForPill,
                      showMissing: on.includes(label)
                        ? on.filter((name) => name !== label)
                        : [...on, label],
                    });
                  }}
                />
                <div className="pill-menu-separator" role="separator" />
              </>
            )}

            <MenuItem
              slug="discrete"
              label="Discrete"
              checked={pill.discrete}
              onSelect={() => select({ discrete: true })}
            />
            <MenuItem
              slug="continuous"
              label="Continuous"
              checked={!pill.discrete}
              onSelect={() => select({ discrete: false })}
            />
            {canSort && (
              <MenuItem
                slug="sort"
                testId="pill-menu-sort"
                label="Sort…"
                onSelect={openSort}
              />
            )}

            <div className="pill-menu-separator" role="separator" />
            <button
              type="button"
              className="pill-menu-item"
              data-testid="menu-quick-table-calculation"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={tableCalcOpen}
              onClick={() => setTableCalcOpen((value) => !value)}
            >
              <span className="pill-menu-check" aria-hidden="true" />
              <span>Quick Table Calculation</span>
              <ChevronRight
                className={`pill-menu-chevron ${tableCalcOpen ? 'is-open' : ''}`}
                size={13}
                aria-hidden="true"
              />
            </button>
            {tableCalcOpen && (
              <div className="pill-menu-subitems" role="group">
                {TABLE_CALCS.map((option) => (
                  <MenuItem
                    key={option.type}
                    slug={option.slug}
                    label={option.label}
                    checked={pill.tableCalc?.type === option.type}
                    onSelect={() =>
                      select({
                        tableCalc: {
                          type: option.type,
                          computeUsing: defaultComputeUsing(sheetForPill),
                        },
                      })
                    }
                  />
                ))}
                {DATE_TABLE_CALCS.map((option) => (
                  <MenuItem
                    key={option.type}
                    slug={option.slug}
                    label={option.label}
                    disabled={!dateOnView}
                    title={dateOnView ? undefined : 'Needs a date on the view'}
                    checked={pill.tableCalc?.type === option.type}
                    onSelect={() =>
                      select({
                        tableCalc: { type: option.type, computeUsing: 'table_across' },
                      })
                    }
                  />
                ))}
              </div>
            )}
            {pill.tableCalc && (
              <>
                <button
                  type="button"
                  className="pill-menu-item"
                  data-testid="menu-compute-using"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={computeUsingOpen}
                  onClick={() => setComputeUsingOpen((value) => !value)}
                >
                  <span className="pill-menu-check" aria-hidden="true" />
                  <span>Compute Using</span>
                  <ChevronRight
                    className={`pill-menu-chevron ${computeUsingOpen ? 'is-open' : ''}`}
                    size={13}
                    aria-hidden="true"
                  />
                </button>
                {computeUsingOpen && (
                  <div className="pill-menu-subitems" role="group">
                    {COMPUTE_USING.map((option) => (
                      <MenuItem
                        key={option.value}
                        slug={`compute-${option.value}`}
                        label={option.label}
                        checked={pill.tableCalc?.computeUsing === option.value}
                        onSelect={() =>
                          select({ tableCalc: { ...pill.tableCalc!, computeUsing: option.value, fields: null } })
                        }
                      />
                    ))}
                    {tableCalcDimensions.map((name) => (
                      <MenuItem
                        key={`dim-${name}`}
                        slug={`compute-dim-${name}`}
                        label={`Specific Dimension: ${name}`}
                        checked={pill.tableCalc?.computeUsing === 'fields' && (pill.tableCalc.fields ?? []).includes(name)}
                        onSelect={() =>
                          select({ tableCalc: { ...pill.tableCalc!, computeUsing: 'fields', fields: [name] } })
                        }
                      />
                    ))}
                  </div>
                )}
                <MenuItem
                  slug="edit-table-calculation"
                  testId="pill-menu-edit-tablecalc"
                  label="Edit Table Calculation…"
                  onSelect={openTableCalcEditor}
                />
                <MenuItem
                  slug="clear-table-calculation"
                  testId="pill-menu-clear-tablecalc"
                  label="Clear Table Calculation"
                  onSelect={() => select({ tableCalc: null })}
                />
              </>
            )}

            <div className="pill-menu-separator" role="separator" />
            <MenuItem
              slug="edit-in-shelf"
              label="Edit in Shelf"
              onSelect={() => {
                closeMenu();
                setInlineEdit(true);
              }}
            />
            <MenuItem
              slug="edit-calculation"
              label="Edit calculation…"
              onSelect={edit}
            />
            <MenuItem
              slug="format"
              testId="pill-menu-format"
              label="Format…"
              onSelect={openFormat}
            />
            <div className="pill-menu-separator" role="separator" />
            <MenuItem
              slug="pill-filter"
              testId="pill-menu-filter"
              label="Filter…"
              onSelect={() => {
                closeMenu();
                const filters = sheetForPill?.filters ?? [];
                let at = filters.findIndex((f) => f.field.field === pill.field);
                if (at < 0) {
                  addFilterFromPill(pill);
                  at = (useStore.getState().workbook.sheets[useStore.getState().activeTab]?.filters.length ?? 1) - 1;
                  window.dispatchEvent(new CustomEvent('chartlane:edit-filter', { detail: { index: at, created: true } }));
                } else {
                  window.dispatchEvent(new CustomEvent('chartlane:edit-filter', { detail: { index: at } }));
                }
              }}
            />
            <MenuItem
              slug="pill-show-filter"
              testId="pill-menu-pill-show-filter"
              label="Show Filter"
              checked={(sheetForPill?.filters ?? []).some((f) => f.field.field === pill.field && f.show)}
              onSelect={() => {
                closeMenu();
                const filters = sheetForPill?.filters ?? [];
                const at = filters.findIndex((f) => f.field.field === pill.field);
                if (at < 0) {
                  addFilterFromPill(pill);
                  const state = useStore.getState();
                  const last = (state.workbook.sheets[state.activeTab]?.filters.length ?? 1) - 1;
                  state.updateFilter(last, { show: true });
                } else {
                  useStore.getState().updateFilter(at, { show: !filters[at]?.show });
                }
              }}
            />
            {!isMeasure && (
              <MenuItem
                slug="show-highlighter"
                testId="pill-menu-highlighter"
                label="Show Highlighter"
                checked={useUi.getState().highlighterOpen}
                onSelect={() => {
                  closeMenu();
                  useUi.getState().toggleHighlighter();
                }}
              />
            )}
            {pill.discrete && (
              <MenuItem
                slug="show-header"
                testId="pill-menu-show-header"
                label="Show Header"
                checked={!(sheetForPill?.hideHeaders ?? []).includes(label)}
                onSelect={() => {
                  closeMenu();
                  if (!sheetForPill) return;
                  const hidden = sheetForPill.hideHeaders ?? [];
                  replaceSheetFromPill({
                    ...sheetForPill,
                    hideHeaders: hidden.includes(label)
                      ? hidden.filter((name) => name !== label)
                      : [...hidden, label],
                  });
                }}
              />
            )}
            <MenuItem
              slug="include-tooltip"
              testId="pill-menu-include-tooltip"
              label="Include in Tooltip"
              checked={!(sheetForPill?.tooltipExclude ?? []).includes(label)}
              onSelect={() => {
                closeMenu();
                if (!sheetForPill) return;
                const excluded = sheetForPill.tooltipExclude ?? [];
                replaceSheetFromPill({
                  ...sheetForPill,
                  tooltipExclude: excluded.includes(label)
                    ? excluded.filter((name) => name !== label)
                    : [...excluded, label],
                });
              }}
            />
            {isMeasure && !pill.tableCalc && (
              <MenuItem
                slug="add-table-calc"
                testId="pill-menu-add-tablecalc"
                label="Add Table Calculation…"
                onSelect={() => {
                  closeMenu();
                  setAddCalcOpen(true);
                }}
              />
            )}
            {editableGroup && (
              <MenuItem
                slug="edit-group"
                testId="pill-menu-edit-group"
                label="Edit Group…"
                onSelect={() => {
                  closeMenu();
                  window.dispatchEvent(new CustomEvent('chartlane:open-field-dialog', { detail: { kind: 'group', field: editableGroup.field } }));
                }}
              />
            )}
            <MenuItem
              slug="remove"
              label="Remove"
              onSelect={() => {
                closeMenu();
                onRemove();
              }}
            />
              </>
            )}
          </div>,
          document.body,
        )}

      {formatOpen && (
        <FormatDialog
          field={pill.field}
          isDate={isDate}
          sample={isDate ? '2024-03-15' : 1234.5}
          value={sheet?.format?.[formatKey] ?? {}}
          onSave={(value: FormatSpec) => setFormat(formatKey, value)}
          onClose={() => setFormatOpen(false)}
        />
      )}

      {sortOpen && sortMembers !== null && sheet && (
        <SortDialog
          field={pill.field}
          members={sortMembers}
          measures={sortMeasures}
          parents={dimensionsBefore(sheet, pill)}
          value={
            sheet.sort.find((entry) => entry.field === pill.field) ?? null
          }
          onApply={(value) => {
            useStore.getState().replaceSheet({
              ...sheet,
              sort: sheet.sort
                .filter((entry) => entry.field !== pill.field)
                .concat(value ? [value] : []),
            });
            closeSort();
          }}
          onClose={closeSort}
        />
      )}

      {addCalcOpen && (
        <TableCalcDialog
          pillLabel={label}
          value={{ type: 'running_total', computeUsing: 'table_across' }}
          dimensions={tableCalcDimensions}
          onSave={(tc) => {
            onChange({ tableCalc: tc });
            setAddCalcOpen(false);
          }}
          onClose={() => setAddCalcOpen(false)}
        />
      )}

      {tableCalcEditorOpen && pill.tableCalc && (
        <TableCalcDialog
          pillLabel={label}
          value={pill.tableCalc}
          dimensions={tableCalcDimensions}
          onSave={(tc) => {
            onChange({ tableCalc: tc });
            setTableCalcEditorOpen(false);
          }}
          onClose={() => setTableCalcEditorOpen(false)}
        />
      )}
    </>
  );
}

export default Pill;

/** Discrete dimensions before `pill` on the same shelf (its parents in a nested sort). */
function dimensionsBefore(sheet: SheetSpec, pill: PillModel): string[] {
  for (const shelf of [sheet.rows, sheet.columns]) {
    const index = shelf.findIndex((item) => item.field === pill.field && item.agg === pill.agg);
    if (index > 0) return shelf.slice(0, index).filter((item) => item.discrete && item.agg === 'NONE').map((item) => item.field);
  }
  return [];
}
