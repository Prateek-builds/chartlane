// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Calculator,
  ChevronDown,
  Columns2,
  DatabaseZap,
  Eye,
  FilePlus2,
  FolderOpen,
  LayoutDashboard,
  Paintbrush,
  Redo2,
  Ruler,
  Save,
  SaveAll,
  Sigma,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import { useStore } from '../store';
import type { Workbook } from '../types';
import { activeSort, sortTarget, toggleSort } from '../sortBy';
import { PaneFormatDialog } from '../dialogs/PaneFormatDialog';
import { AxesMenu } from './AxesMenu';
import { Logo } from './Logo';
import { ToolbarExtras } from './ToolbarExtras';
import { currentPercentOf, setPercentOf } from '../percentOf';
import { TotalsMenu } from './TotalsMenu';
import './Toolbar.css';

export interface ToolbarProps {
  onSave: () => void;
  onSaveAs?: () => void;
  onOpen: () => void;
  onShowMe: () => void;
  onNewCalc: () => void;
  onNewParameter: () => void;
  onNewDatasource?: () => void;
}

interface ToolButtonProps {
  testId: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}

type FormatArea = 'worksheet' | 'rows' | 'columns' | 'grid';
type Fit = 'standard' | 'width' | 'height' | 'entire';
type MissingValues = 'gaps' | 'zero';

const FORMAT_AREAS: ReadonlyArray<{
  area: FormatArea;
  label: string;
}> = [
  { area: 'worksheet', label: 'Worksheet' },
  { area: 'rows', label: 'Rows' },
  { area: 'columns', label: 'Columns' },
  { area: 'grid', label: 'Grid' },
];

const FIT_OPTIONS: ReadonlyArray<{
  value: Fit;
  label: string;
}> = [
  { value: 'standard', label: 'Standard' },
  { value: 'width', label: 'Fit Width' },
  { value: 'height', label: 'Fit Height' },
  { value: 'entire', label: 'Entire View' },
];

const MISSING_VALUE_OPTIONS: ReadonlyArray<{
  value: MissingValues;
  label: string;
}> = [
  { value: 'gaps', label: 'Show as gaps' },
  { value: 'zero', label: 'Show as zero' },
];

function ToolButton({
  testId,
  title,
  onClick,
  disabled,
  pressed,
  children,
}: ToolButtonProps) {
  return (
    <button
      type="button"
      className={`chartlane-tool-button${pressed ? ' is-active' : ''}`}
      data-testid={testId}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function patchWorkbook(recipe: (workbook: Workbook) => Workbook) {
  useStore.setState((state) => ({
    workbook: recipe(state.workbook),
    saved: false,
  }));
}

export function Toolbar({
  onSave,
  onSaveAs,
  onOpen,
  onShowMe,
  onNewCalc,
  onNewParameter,
  onNewDatasource,
}: ToolbarProps) {
  const store = useStore();
  const sheet = store.workbook.sheets[store.activeTab];
  const dimension = sheet ? sortTarget(sheet) : undefined;
  const totalsOn = Boolean(
    sheet && (sheet.totals.grandRow || sheet.totals.grandColumn),
  );
  const totalDimensions = sheet
    ? Array.from(
        new Set(
          [...sheet.rows, ...sheet.columns]
            .filter((pill) => pill.agg === 'NONE')
            .map((pill) => pill.field),
        ),
      )
    : [];
  const canCombineAxes = Boolean(
    sheet &&
      [sheet.rows, sheet.columns].some(
        (shelf) =>
          shelf.filter((pill) => pill.agg !== 'NONE').length >= 2,
      ),
  );

  const [totalsMenuOpen, setTotalsMenuOpen] = useState(false);
  const totalsControlRef = useRef<HTMLDivElement>(null);
  const totalsMenuVisible = totalsMenuOpen && Boolean(sheet);

  const [formatMenuOpen, setFormatMenuOpen] = useState(false);
  const [formatArea, setFormatArea] = useState<FormatArea | null>(null);
  const formatControlRef = useRef<HTMLDivElement>(null);
  const formatMenuVisible = formatMenuOpen && Boolean(sheet);

  const [axesMenuOpen, setAxesMenuOpen] = useState(false);
  const axesControlRef = useRef<HTMLDivElement>(null);
  const axesMenuVisible = axesMenuOpen && Boolean(sheet);

  const [showEmptyMenuOpen, setShowEmptyMenuOpen] = useState(false);
  const showEmptyControlRef = useRef<HTMLDivElement>(null);
  const showEmptyMenuVisible = showEmptyMenuOpen && Boolean(sheet);

  const closeTotalsMenu = useCallback(() => {
    setTotalsMenuOpen(false);
  }, []);

  const closeFormatMenu = useCallback(() => {
    setFormatMenuOpen(false);
  }, []);

  const closeAxesMenu = useCallback(() => {
    setAxesMenuOpen(false);
  }, []);

  const closeShowEmptyMenu = useCallback(() => {
    setShowEmptyMenuOpen(false);
  }, []);

  const closeFormatDialog = useCallback(() => {
    setFormatArea(null);
    setFormatMenuOpen(false);
  }, []);

  useEffect(() => {
    setTotalsMenuOpen(false);
    setFormatMenuOpen(false);
    setFormatArea(null);
    setAxesMenuOpen(false);
    setShowEmptyMenuOpen(false);
  }, [store.activeTab]);

  useEffect(() => {
    if (!totalsMenuVisible) return undefined;

    const handleOutsideClick = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        totalsControlRef.current &&
        !totalsControlRef.current.contains(target)
      ) {
        closeTotalsMenu();
      }
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [closeTotalsMenu, totalsMenuVisible]);

  useEffect(() => {
    if (!formatMenuVisible) return undefined;

    const handleOutsideClick = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        formatControlRef.current &&
        !formatControlRef.current.contains(target)
      ) {
        closeFormatMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFormatMenu();
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeFormatMenu, formatMenuVisible]);

  useEffect(() => {
    if (!axesMenuVisible) return undefined;

    const handleOutsideClick = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        axesControlRef.current &&
        !axesControlRef.current.contains(target)
      ) {
        closeAxesMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeAxesMenu();
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [axesMenuVisible, closeAxesMenu]);

  useEffect(() => {
    if (!showEmptyMenuVisible) return undefined;

    const handleOutsideClick = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        showEmptyControlRef.current &&
        !showEmptyControlRef.current.contains(target)
      ) {
        closeShowEmptyMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeShowEmptyMenu();
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeShowEmptyMenu, showEmptyMenuVisible]);

  const sort = (direction: 'asc' | 'desc') => {
    if (!sheet) return;
    store.replaceSheet(toggleSort(sheet, direction));
  };
  const activeDirection = sheet ? activeSort(sheet)?.direction : undefined;

  const toggleTotals = () => {
    if (!sheet) return;
    const enabled = !totalsOn;
    patchWorkbook((workbook) => {
      const current = workbook.sheets[store.activeTab];
      if (!current) return workbook;
      return {
        ...workbook,
        sheets: {
          ...workbook.sheets,
          [store.activeTab]: {
            ...current,
            totals: {
              ...current.totals,
              grandRow: enabled,
              grandColumn: enabled,
            },
          },
        },
      };
    });
  };

  const toggleDualAxis = () => {
    if (!sheet) return;

    const dualAxis = !sheet.dualAxis;
    store.setDualAxis(dualAxis);

    if (dualAxis && sheet.combinedAxis) {
      store.replaceSheet({
        ...sheet,
        dualAxis,
        combinedAxis: false,
      });
    }
  };

  const toggleCombinedAxis = () => {
    if (!sheet || !canCombineAxes) return;

    if (sheet.combinedAxis) {
      store.replaceSheet({
        ...sheet,
        combinedAxis: false,
      });
      return;
    }

    store.replaceSheet({
      ...sheet,
      combinedAxis: true,
      dualAxis: false,
    });
  };

  return (
    <header className="chartlane-toolbar">
      <Logo />

      <div className="chartlane-tool-group" aria-label="Workbook tools">
        <ToolButton
          testId="tb-undo"
          title="Undo"
          disabled={store.past.length === 0}
          onClick={() => store.undo()}
        >
          <Undo2 size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-redo"
          title="Redo"
          disabled={store.future.length === 0}
          onClick={() => store.redo()}
        >
          <Redo2 size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton testId="tb-save" title="Save" onClick={onSave}>
          <Save size={16} aria-hidden="true" />
          {!store.saved && (
            <span
              className="chartlane-save-dot"
              data-testid="tb-save-dot"
              aria-hidden="true"
            />
          )}
        </ToolButton>
        {onSaveAs && (
          <ToolButton
            testId="tb-save-as"
            title="Save as…"
            onClick={onSaveAs}
          >
            <SaveAll size={16} aria-hidden="true" />
          </ToolButton>
        )}
        <ToolButton testId="tb-open" title="Open" onClick={onOpen}>
          <FolderOpen size={16} aria-hidden="true" />
        </ToolButton>
      </div>

      <span className="chartlane-tool-separator" aria-hidden="true" />

      <div className="chartlane-tool-group" aria-label="Create tools">
        <ToolButton
          testId="tb-new-sheet"
          title="New sheet"
          onClick={() => store.newSheet()}
        >
          <FilePlus2 size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-new-dashboard"
          title="New dashboard"
          onClick={() => store.newDashboard()}
        >
          <LayoutDashboard size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-new-calc"
          title="New calculated field"
          onClick={onNewCalc}
        >
          <Calculator size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-new-parameter"
          title="New parameter"
          onClick={onNewParameter}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
        </ToolButton>
        {onNewDatasource && (
          <ToolButton
            testId="tb-new-datasource"
            title="New Data Source"
            onClick={onNewDatasource}
          >
            <DatabaseZap size={16} aria-hidden="true" />
          </ToolButton>
        )}
      </div>

      <span className="chartlane-tool-separator" aria-hidden="true" />

      <ToolbarExtras />

      <div className="chartlane-tool-group" aria-label="View tools">
        <ToolButton
          testId="tb-swap"
          title="Swap rows and columns"
          disabled={!sheet}
          onClick={() => store.swapRowsColumns()}
        >
          <ArrowLeftRight size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-sort-asc"
          title="Sort ascending"
          pressed={activeDirection === 'asc'}
          disabled={!dimension}
          onClick={() => sort('asc')}
        >
          <ArrowUp size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-sort-desc"
          title="Sort descending"
          pressed={activeDirection === 'desc'}
          disabled={!dimension}
          onClick={() => sort('desc')}
        >
          <ArrowDown size={16} aria-hidden="true" />
        </ToolButton>
        <div
          ref={totalsControlRef}
          className="chartlane-totals-control"
          style={{
            position: 'relative',
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          <ToolButton
            testId="tb-totals"
            title="Toggle grand totals"
            disabled={!sheet}
            pressed={totalsOn}
            onClick={toggleTotals}
          >
            <Sigma size={16} aria-hidden="true" />
          </ToolButton>
          <button
            type="button"
            className="chartlane-tool-button chartlane-totals-menu-button"
            data-testid="tb-totals-menu"
            title="Totals options"
            aria-label="Totals options"
            aria-haspopup="menu"
            aria-expanded={totalsMenuVisible}
            disabled={!sheet}
            style={{ minWidth: 22, padding: '0 4px' }}
            onClick={() => setTotalsMenuOpen((open) => !open)}
          >
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          {totalsMenuVisible && sheet && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: 0,
                zIndex: 1000,
              }}
            >
              <TotalsMenu
                totals={sheet.totals}
                dimensions={totalDimensions}
                onPatch={store.patchTotals}
                onClose={closeTotalsMenu}
                percentOf={currentPercentOf(sheet)}
                onPercentOf={(mode) => store.replaceSheet(setPercentOf(sheet, mode))}
              />
            </div>
          )}
        </div>
        <ToolButton testId="tb-showme" title="Chart Picker" onClick={onShowMe}>
          <Eye size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-dual"
          title="Toggle dual axis"
          disabled={!sheet}
          pressed={Boolean(sheet?.dualAxis)}
          onClick={toggleDualAxis}
        >
          <Columns2 size={16} aria-hidden="true" />
        </ToolButton>
        <ToolButton
          testId="tb-combined-axis"
          title="Combined axis"
          disabled={!canCombineAxes}
          pressed={Boolean(sheet?.combinedAxis)}
          onClick={toggleCombinedAxis}
        >
          <Columns2 size={16} aria-hidden="true" />
        </ToolButton>
        <div
          ref={axesControlRef}
          className="chartlane-axes-control"
          style={{
            position: 'relative',
            display: 'inline-flex',
            alignItems: 'center',
          }}
          onMouseDown={(event) => {
            if (axesMenuVisible) event.stopPropagation();
          }}
        >
          <ToolButton
            testId="tb-axes"
            title="Edit axes"
            disabled={!sheet}
            pressed={axesMenuVisible}
            onClick={() => {
              setTotalsMenuOpen(false);
              setFormatMenuOpen(false);
              setAxesMenuOpen((open) => !open);
            }}
          >
            <Ruler size={16} aria-hidden="true" />
          </ToolButton>
          {axesMenuVisible && sheet && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: 0,
                zIndex: 1000,
              }}
            >
              <AxesMenu onClose={closeAxesMenu} />
            </div>
          )}
        </div>
        <div
          ref={formatControlRef}
          className="chartlane-format-control"
          style={{
            position: 'relative',
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          <ToolButton
            testId="tb-format"
            title="Format…"
            disabled={!sheet}
            pressed={formatMenuVisible || Boolean(formatArea)}
            onClick={() => {
              setTotalsMenuOpen(false);
              setAxesMenuOpen(false);
              setFormatMenuOpen((open) => !open);
            }}
          >
            <Paintbrush size={16} aria-hidden="true" />
          </ToolButton>
          {formatMenuVisible && (
            <div
              className="chartlane-format-menu"
              data-testid="format-menu"
              role="menu"
              aria-label="Format area"
              style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: 0,
                zIndex: 1000,
                minWidth: 140,
                padding: 4,
                background: '#ffffff',
                border: '1px solid #d7dce2',
                borderRadius: 4,
                boxShadow: '0 4px 14px rgba(0, 0, 0, 0.16)',
              }}
            >
              {FORMAT_AREAS.map(({ area, label }) => (
                <button
                  key={area}
                  type="button"
                  role="menuitem"
                  className="chartlane-format-menu-item"
                  data-testid={`format-area-${area}`}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 10px',
                    border: 0,
                    borderRadius: 3,
                    background: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                  onClick={() => {
                    setFormatArea(area);
                    setFormatMenuOpen(false);
                    setTotalsMenuOpen(false);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <select
          className="chartlane-fit-select"
          data-testid="tb-fit"
          aria-label="Fit"
          title="Fit"
          value={sheet?.fit ?? 'entire'}
          disabled={!sheet}
          onChange={(event) => {
            if (sheet) store.setFit(event.target.value as Fit);
          }}
          style={{
            minWidth: 92,
            height: 28,
            padding: '0 4px',
            font: 'inherit',
            fontSize: 12,
          }}
        >
          {FIT_OPTIONS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <div
          ref={showEmptyControlRef}
          className="chartlane-show-empty-control"
          style={{
            position: 'relative',
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          <button
            type="button"
            className="chartlane-tool-button chartlane-show-empty-button"
            data-testid="tb-show-empty"
            title="Show empty"
            aria-label="Show empty"
            aria-haspopup="menu"
            aria-expanded={showEmptyMenuVisible}
            disabled={!sheet}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              minWidth: 0,
              padding: '0 6px',
              fontSize: 12,
            }}
            onClick={() => {
              setTotalsMenuOpen(false);
              setFormatMenuOpen(false);
              setAxesMenuOpen(false);
              setShowEmptyMenuOpen((open) => !open);
            }}
          >
            <span>Show empty</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          {showEmptyMenuVisible && sheet && (
            <div
              className="chartlane-show-empty-menu"
              data-testid="show-empty-menu"
              role="menu"
              aria-label="Show empty"
              style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: 0,
                zIndex: 1000,
                minWidth: 180,
                padding: 8,
                display: 'grid',
                gap: 8,
                background: '#ffffff',
                border: '1px solid #d7dce2',
                borderRadius: 4,
                boxShadow: '0 4px 14px rgba(0, 0, 0, 0.16)',
                fontSize: 12,
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="se-rows"
                  aria-label="Show empty rows"
                  checked={Boolean(sheet.showEmpty?.rows)}
                  onChange={(event) => {
                    store.setShowEmpty({ rows: event.target.checked });
                  }}
                />
                <span>Show empty rows</span>
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="se-columns"
                  aria-label="Show empty columns"
                  checked={Boolean(sheet.showEmpty?.columns)}
                  onChange={(event) => {
                    store.setShowEmpty({ columns: event.target.checked });
                  }}
                />
                <span>Show empty columns</span>
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>Missing values</span>
                <select
                  data-testid="se-missing"
                  aria-label="Missing values"
                  value={sheet.showEmpty?.missingValues ?? 'gaps'}
                  onChange={(event) => {
                    store.setShowEmpty({
                      missingValues: event.target.value as MissingValues,
                    });
                  }}
                  style={{
                    maxWidth: 112,
                    padding: '2px 4px',
                    font: 'inherit',
                  }}
                >
                  {MISSING_VALUE_OPTIONS.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      </div>

      <input
        className="chartlane-workbook-name"
        data-testid="tb-workbook-name"
        aria-label="Workbook name"
        title="Workbook name"
        value={store.workbook.name}
        onChange={(event) => {
          const name = event.target.value;
          patchWorkbook((workbook) => ({ ...workbook, name }));
        }}
      />

      {sheet && formatArea && (
        <PaneFormatDialog
          area={formatArea}
          value={sheet.formatPanes?.[formatArea] ?? {}}
          onSave={(value) => store.setFormatPane(formatArea, value)}
          onClose={closeFormatDialog}
        />
      )}
    </header>
  );
}

export default Toolbar;
