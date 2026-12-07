// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import {
  Database,
  EyeOff,
  FileText,
  LayoutDashboard,
  Plus,
} from 'lucide-react';
import { serverWorkbookId } from '../api';
import { serverApi } from '../server/serverApi';
import { useStore } from '../store';
import { emptySheet } from '../types';
import type { SheetSpec, Workbook } from '../types';
import './Toolbar.css';

interface SheetTabsProps {
  onDataSource?: () => void;
}

interface TabMenu {
  name: string;
  x: number;
  y: number;
}

interface TabRename {
  name: string;
  draft: string;
}

const TAB_COLORS = [
  '#4e79a7',
  '#f28e2b',
  '#e15759',
  '#76b7b2',
  '#59a14f',
  '#edc948',
] as const;

/** Copy Formatting / Paste Formatting: what a sheet's look is made of. */
type CopiedFormat = Pick<SheetSpec, 'format' | 'formatPanes' | 'legendFormat' | 'parameterFormat'> & { marks: Partial<SheetSpec['marks']> };
let copiedFormat: CopiedFormat | null = null;

function copyOf<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function availableCopyName(workbook: Workbook, name: string): string {
  const used = new Set([
    ...workbook.order,
    ...Object.keys(workbook.sheets),
    ...Object.keys(workbook.dashboards),
  ]);
  // Tableau names a duplicate "Dashboard 1 (2)", then "(3)" ...
  let index = 2;
  let candidate = `${name} (${index})`;
  while (used.has(candidate)) {
    index += 1;
    candidate = `${name} (${index})`;
  }
  return candidate;
}

function isTabHidden(workbook: Workbook, name: string): boolean {
  return Boolean(
    workbook.sheets[name]?.hidden ||
      (workbook.dashboards[name] as { hidden?: boolean } | undefined)?.hidden,
  );
}

function visibleTabNames(workbook: Workbook): string[] {
  return workbook.order.filter(
    (name) => !isTabHidden(workbook, name),
  );
}

export function SheetTabs({ onDataSource }: SheetTabsProps = {}) {
  const store = useStore();
  const [menu, setMenu] = useState<TabMenu | null>(null);
  const [rename, setRename] = useState<TabRename | null>(null);
  const [hiddenMenuOpen, setHiddenMenuOpen] = useState(false);

  useEffect(() => {
    if (!menu && !hiddenMenuOpen) return;

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        setMenu(null);
        setHiddenMenuOpen(false);
        return;
      }

      if (menu && !target.closest('.chartlane-tab-context')) {
        setMenu(null);
      }
      if (hiddenMenuOpen && !target.closest('.chartlane-tab-hidden')) {
        setHiddenMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(null);
        setHiddenMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menu, hiddenMenuOpen]);

  const beginRename = (name: string) => {
    setMenu(null);
    setHiddenMenuOpen(false);
    setRename({ name, draft: name });
  };

  const commitRename = () => {
    if (!rename) return;
    const next = rename.draft.trim();
    const previous = rename.name;
    setRename(null);
    if (next && next !== previous) {
      store.renameTab(previous, next);
    }
  };

  const duplicateTab = (name: string, asCrosstab = false) => {
    setMenu(null);
    useStore.setState((state) => {
      const workbook = state.workbook;
      const sourceSheet = workbook.sheets[name];
      const sourceDashboard = workbook.dashboards[name];
      if (!sourceSheet && !sourceDashboard) return {};

      const nextName = availableCopyName(workbook, name);
      const sheets = { ...workbook.sheets };
      const dashboards = { ...workbook.dashboards };

      if (sourceSheet) {
        const sheetCopy = copyOf(sourceSheet);
        if (asCrosstab) {
          // Duplicate as Crosstab: the same dimensions as a text table, the measures as its cell text.
          const isMeasure = (pill: SheetSpec['rows'][number]) => pill.agg !== 'NONE' && pill.agg !== 'AGG' && !pill.date;
          const measures = [...sheetCopy.rows, ...sheetCopy.columns].filter(isMeasure);
          sheetCopy.rows = sheetCopy.rows.filter((pill) => !isMeasure(pill));
          sheetCopy.columns = sheetCopy.columns.filter((pill) => !isMeasure(pill));
          sheetCopy.marks = { ...sheetCopy.marks, type: 'text', label: [...sheetCopy.marks.label, ...measures] };
        }
        if (sheetCopy.title === name) sheetCopy.title = nextName;
        sheets[nextName] = sheetCopy;
      } else if (sourceDashboard) {
        dashboards[nextName] = copyOf(sourceDashboard);
      }

      const order = [...workbook.order];
      const sourceIndex = order.indexOf(name);
      order.splice(
        sourceIndex < 0 ? order.length : sourceIndex + 1,
        0,
        nextName,
      );

      return {
        activeTab: nextName,
        saved: false,
        workbook: { ...workbook, sheets, dashboards, order },
      };
    });
  };

  const updateSheet = (name: string, patch: Partial<SheetSpec>) => {
    const sheet = useStore.getState().workbook.sheets[name];
    if (!sheet) return;

    useStore.getState().setActiveTab(name);
    useStore.getState().replaceSheet({ ...sheet, ...patch });
  };

  const clearSheet = (name: string) => {
    const sheet = useStore.getState().workbook.sheets[name];
    setMenu(null);
    if (!sheet) return;

    useStore.getState().setActiveTab(name);
    useStore.getState().replaceSheet({
      ...emptySheet(sheet.datasource),
      title: sheet.title,
    });
  };

  const setTabHidden = (name: string, hidden: boolean) => {
    if (useStore.getState().workbook.sheets[name]) {
      updateSheet(name, { hidden });
      return;
    }
    useStore.setState((state) => {
      const dashboard = state.workbook.dashboards[name];
      if (!dashboard) return {};
      return {
        saved: false,
        past: [...state.past, state.workbook].slice(-100),
        future: [],
        workbook: {
          ...state.workbook,
          dashboards: { ...state.workbook.dashboards, [name]: { ...dashboard, hidden } as typeof dashboard },
        },
      };
    });
  };

  const exportTabImage = (name: string) => {
    setMenu(null);
    useStore.getState().setActiveTab(name);
    const serverId = serverWorkbookId();
    if (serverId !== null) {
      window.location.assign(serverApi.exportUrl(serverId, name, 'png'));
    } else {
      // Give the view a moment to draw, then let the browser capture it as an image/PDF.
      window.setTimeout(() => window.print(), 300);
    }
  };

  const hideSheet = (name: string) => {
    setMenu(null);

    const state = useStore.getState();
    const workbook = state.workbook;
    if (!workbook.sheets[name] && !workbook.dashboards[name]) return;

    const visible = visibleTabNames(workbook);
    const index = visible.indexOf(name);
    if (index < 0 || visible.length <= 1) return;

    const nextActive =
      state.activeTab !== name && visible.includes(state.activeTab)
        ? state.activeTab
        : visible[index + 1] ?? visible[index - 1];
    if (!nextActive) return;

    setTabHidden(name, true);
    useStore.getState().setActiveTab(nextActive);
  };

  const unhideSheet = (name: string) => {
    setHiddenMenuOpen(false);
    setMenu(null);
    setTabHidden(name, false);
  };

  const setTabColor = (name: string, color: string | undefined) => {
    setMenu(null);
    updateSheet(name, { tabColor: color });
  };

  const visibleTabs = visibleTabNames(store.workbook);
  const hiddenSheets = store.workbook.order.filter(
    (name) => isTabHidden(store.workbook, name),
  );
  const menuSheet = menu
    ? store.workbook.sheets[menu.name]
    : undefined;

  return (
    <footer className="chartlane-sheet-tabs">
      {onDataSource && (
        <button
          type="button"
          className="chartlane-sheet-tab chartlane-tab-datasource"
          data-testid="tab-datasource"
          title="Data Source"
          onClick={onDataSource}
        >
          <Database size={14} aria-hidden="true" />
          <span className="chartlane-tab-label">Data Source</span>
        </button>
      )}

      <div className="chartlane-tab-list" role="tablist" aria-label="Workbook tabs">
        {visibleTabs.map((name) => {
          const active = name === store.activeTab;
          const dashboard = Boolean(store.workbook.dashboards[name]);
          const editing = rename?.name === name;
          const tabColor = store.workbook.sheets[name]?.tabColor;

          return (
            <div
              key={name}
              className={`chartlane-sheet-tab${active ? ' is-active' : ''}`}
              data-testid={`tab-${name}`}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              title={name}
              style={
                tabColor
                  ? { borderTop: `3px solid ${tabColor}` }
                  : undefined
              }
              onClick={() => store.setActiveTab(name)}
              onDoubleClick={(event) => {
                event.preventDefault();
                beginRename(name);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setHiddenMenuOpen(false);
                setMenu({ name, x: event.clientX, y: event.clientY });
              }}
              onKeyDown={(event) => {
                if (editing) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  store.setActiveTab(name);
                }
              }}
            >
              {dashboard ? (
                <LayoutDashboard size={14} aria-hidden="true" />
              ) : (
                <FileText size={14} aria-hidden="true" />
              )}
              {editing ? (
                <input
                  className="chartlane-tab-rename"
                  data-testid="tab-rename-input"
                  aria-label={`Rename ${name}`}
                  value={rename.draft}
                  autoFocus
                  onFocus={(event) => event.currentTarget.select()}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onChange={(event) =>
                    setRename({ name, draft: event.target.value })
                  }
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitRename();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      setRename(null);
                    }
                  }}
                />
              ) : (
                <span className="chartlane-tab-label">{name}</span>
              )}
            </div>
          );
        })}
      </div>

      {hiddenSheets.length > 0 && (
        <div
          className="chartlane-tab-hidden"
          style={{ position: 'relative', display: 'inline-flex' }}
        >
          <button
            type="button"
            className="chartlane-sheet-tab chartlane-tab-hidden-toggle"
            data-testid="tab-hidden-menu"
            title="Hidden sheets"
            aria-label="Hidden sheets"
            aria-haspopup="menu"
            aria-expanded={hiddenMenuOpen}
            onClick={() => {
              setMenu(null);
              setHiddenMenuOpen((open) => !open);
            }}
          >
            <EyeOff size={13} aria-hidden="true" />
            <span className="chartlane-tab-label">Hidden sheets</span>
          </button>

          {hiddenMenuOpen && (
            <div
              className="chartlane-tab-context chartlane-tab-hidden-context"
              data-testid="tab-hidden-list"
              role="menu"
              style={{
                position: 'absolute',
                left: 0,
                bottom: 'calc(100% + 4px)',
                minWidth: 160,
              }}
            >
              {hiddenSheets.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="menuitem"
                  data-testid={`tab-unhide-${name}`}
                  onClick={() => unhideSheet(name)}
                >
                  <FileText size={13} aria-hidden="true" />
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="chartlane-tab-add"
        data-testid="tab-new-sheet"
        title="New sheet"
        aria-label="New sheet"
        onClick={() => store.newSheet()}
      >
        <Plus size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="chartlane-tab-add"
        data-testid="tab-new-dashboard"
        title="New dashboard"
        aria-label="New dashboard"
        onClick={() => store.newDashboard()}
      >
        <LayoutDashboard size={14} aria-hidden="true" />
        <Plus size={10} aria-hidden="true" />
      </button>

      {menu && (
        <div
          className="chartlane-tab-context"
          data-testid="tab-context-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => duplicateTab(menu.name)}
          >
            Duplicate
          </button>
          {menuSheet && (
            <>
              <button type="button" role="menuitem" data-testid="tab-menu-dup-crosstab" onClick={() => duplicateTab(menu.name, true)}>
                Duplicate as Crosstab
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="tab-menu-copy-format"
                onClick={() => {
                  copiedFormat = copyOf({ format: menuSheet.format, formatPanes: menuSheet.formatPanes, legendFormat: menuSheet.legendFormat, parameterFormat: menuSheet.parameterFormat, marks: { colorPalette: menuSheet.marks.colorPalette, labelOptions: menuSheet.marks.labelOptions, opacity: menuSheet.marks.opacity, border: menuSheet.marks.border } });
                  setMenu(null);
                }}
              >
                Copy Formatting
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="tab-menu-paste-format"
                disabled={copiedFormat === null}
                onClick={() => {
                  const sheet = useStore.getState().workbook.sheets[menu.name];
                  const copied = copiedFormat;
                  setMenu(null);
                  if (!sheet || !copied) return;
                  useStore.getState().setActiveTab(menu.name);
                  useStore.getState().replaceSheet({ ...sheet, ...copyOf({ format: copied.format, formatPanes: copied.formatPanes, legendFormat: copied.legendFormat, parameterFormat: copied.parameterFormat }), marks: { ...sheet.marks, ...copyOf(copied.marks) } });
                }}
              >
                Paste Formatting
              </button>
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => beginRename(menu.name)}
          >
            Rename
          </button>
          {menuSheet && (
            <button
              type="button"
              role="menuitem"
              data-testid="tab-menu-clear"
              onClick={() => clearSheet(menu.name)}
            >
              Clear Sheet
            </button>
          )}
          {(menuSheet || store.workbook.dashboards[menu.name]) && (
            <button
              type="button"
              role="menuitem"
              data-testid="tab-menu-hide"
              disabled={visibleTabs.length <= 1}
              title={
                visibleTabs.length <= 1
                  ? 'At least one tab must remain visible'
                  : 'Hide Sheet'
              }
              onClick={() => hideSheet(menu.name)}
            >
              Hide Sheet
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-export-image"
            onClick={() => exportTabImage(menu.name)}
          >
            Export as Image
          </button>
          {menuSheet && (
            <div
              className="chartlane-tab-color-row"
              data-testid="tab-color-row"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 10px',
              }}
            >
              <span className="chartlane-tab-color-label">Color</span>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 4,
                }}
              >
                {TAB_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="menuitem"
                    className="chartlane-tab-color-swatch"
                    data-testid={`tab-color-${color.slice(1)}`}
                    aria-label={`Tab color ${color}`}
                    title={color}
                    style={{
                      width: 16,
                      height: 16,
                      minWidth: 16,
                      padding: 0,
                      backgroundColor: color,
                      border: '1px solid rgba(0, 0, 0, 0.3)',
                      borderRadius: 2,
                    }}
                    onClick={() => setTabColor(menu.name, color)}
                  />
                ))}
                <button
                  type="button"
                  role="menuitem"
                  className="chartlane-tab-color-none"
                  data-testid="tab-color-none"
                  style={{ width: 'auto', padding: '2px 4px' }}
                  onClick={() => setTabColor(menu.name, undefined)}
                >
                  None
                </button>
              </div>
            </div>
          )}
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              store.deleteTab(menu.name);
              setMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      )}
    </footer>
  );
}

export default SheetTabs;
