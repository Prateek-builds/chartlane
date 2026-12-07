// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import {
  getFields,
  getWorkbook,
  listDatasources,
  listWorkbooks,
  saveWorkbook,
  takeSavedLocation,
  serverWorkbookId,
} from './api';
import { SheetTabs } from './components/SheetTabs';
import { Toolbar } from './components/Toolbar';
import { CredentialsHost } from './datasource/CredentialsHost';
import type { WorkbookDatasource } from './datasource/types';
import { useStore } from './store';
import { useUi } from './uiStore';
import type { PillShelf } from './store/sheetSlice';
import { pillLabel } from './types';
import type { Calc, Datasource, Filter, Parameter, Pill } from './types';
import { Workspace } from './Workspace';

import { withNewSource } from './sheetSource';
const DashboardEditor = lazy(() =>
  import('./dashboard/DashboardEditor').then((module) => ({
    default: module.DashboardEditor,
  })),
);
const CalcEditor = lazy(() =>
  import('./calc/CalcEditor').then((module) => ({
    default: module.CalcEditor,
  })),
);
const ParameterDialog = lazy(() =>
  import('./calc/ParameterDialog').then((module) => ({
    default: module.ParameterDialog,
  })),
);
import { TuplesFilterDialog } from './filters/TuplesFilterDialog';

const FilterDialog = lazy(() =>
  import('./filters/FilterDialog').then((module) => ({
    default: module.FilterDialog,
  })),
);
const ShowMePanel = lazy(() =>
  import('./components/ShowMePanel').then((module) => ({
    default: module.ShowMePanel,
  })),
);
const DataSourcePage = lazy(() => import('./datasource/DataSourcePage'));
const CurrentDataSourcePage = lazy(() => import('./datasource/CurrentDataSourcePage'));
const EditPublishedPage = lazy(() =>
  import('./datasource/EditPublishedPage').then((module) => ({
    default: module.EditPublishedPage,
  })),
);

interface PillTarget {
  shelf: PillShelf;
  index: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'The operation could not be completed.';
}

function formulaForPill(pill: Pill): string {
  const label = pillLabel({ ...pill, alias: null });
  const field = `[${pill.field}]`;
  return label.includes(pill.field)
    ? label.replace(pill.field, field)
    : field;
}

function safeServerWorkbookId(): number | null {
  try {
    return serverWorkbookId() ?? null;
  } catch {
    return null;
  }
}

export function App() {
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);

  const [calcOpen, setCalcOpen] = useState(false);
  const [calcInitial, setCalcInitial] = useState<Calc | null>(null);
  const [calcTarget, setCalcTarget] = useState<PillTarget | null>(null);
  const [parameterOpen, setParameterOpen] = useState(false);
  const [parameterInitial, setParameterInitial] = useState<Parameter | undefined>(undefined);
  useEffect(() => {
    const on = (event: Event) => {
      const name = (event as CustomEvent<{ name?: string }>).detail?.name;
      const found = useStore.getState().workbook.parameters.find((p) => p.name === name);
      if (found) {
        setParameterInitial(found);
        setParameterOpen(true);
      }
    };
    window.addEventListener('chartlane:edit-parameter', on);
    return () => window.removeEventListener('chartlane:edit-parameter', on);
  }, []);
  const presentation = useUi((state) => state.presentation);
  const [filterIndex, setFilterIndex] = useState<number | null>(null);
  const newFilterIndex = useRef<number | null>(null);
  const isTuplesFilter = (index: number) => workbook.sheets[activeTab]?.filters[index]?.kind === 'tuples';
  const [signedOut, setSignedOut] = useState(false);
  // Signing in on another tab: when this one regains focus, ask the server and drop the banner.
  useEffect(() => {
    if (!signedOut) return;
    let live = true;
    const recheck = () => {
      if (document.visibilityState === 'hidden') return;
      void fetch('/api/server/auth/me', { credentials: 'include', headers: { 'X-ChartLane-Client': 'web' } })
        .then((response) => {
          if (live && response.ok) setSignedOut(false);
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      live = false;
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [signedOut]);
  useEffect(() => {
    const on = () => setSignedOut(true);
    window.addEventListener('chartlane:unauthorized', on);
    return () => window.removeEventListener('chartlane:unauthorized', on);
  }, []);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ index: number; created?: boolean }>).detail;
      if (!detail || !Number.isInteger(detail.index)) return;
      newFilterIndex.current = detail.created ? detail.index : null;
      setFilterIndex(detail.index);
    };
    window.addEventListener('chartlane:edit-filter', open);
    return () => window.removeEventListener('chartlane:edit-filter', open);
  }, []);
  const [showMeOpen, setShowMeOpen] = useState(false);
  const [dataSourceOpen, setDataSourceOpen] = useState(false);
  const [currentSourceOpen, setCurrentSourceOpen] = useState(false);
  const [currentSourceId, setCurrentSourceId] = useState<string | null>(null);
  const [editPublishedId, setEditPublishedId] = useState<string | null>(null);
  const [dataReady, setDataReady] = useState(false);

  const [openDialog, setOpenDialog] = useState(false);
  const [workbookNames, setWorkbookNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsBusy, setSaveAsBusy] = useState(false);

  const datasource =
    workbook.sheets[activeTab]?.datasource ||
    workbook.datasources[0]?.id ||
    '';

  const save = useCallback(async () => {
    try {
      const current = useStore.getState().workbook;
      await saveWorkbook(current.name, current);
      useStore.setState({ saved: true });
      const where = takeSavedLocation();
      setNotice(where ? `Saved to ${where}` : null);
      if (where) setTimeout(() => setNotice((n) => (n === `Saved to ${where}` ? null : n)), 4000);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  const saveAs = async () => {
    const name = saveAsName.trim();
    if (!name || saveAsBusy) return;

    setSaveAsBusy(true);
    try {
      const current = useStore.getState().workbook;
      const renamed = { ...current, name };
      useStore.setState({ workbook: renamed, saved: false });
      await saveWorkbook(name, renamed);
      useStore.setState({ saved: true });
      setSaveAsOpen(false);
      const where = takeSavedLocation();
      setNotice(where ? `Saved to ${where}` : null);
      if (where) setTimeout(() => setNotice((n) => (n === `Saved to ${where}` ? null : n)), 4000);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setSaveAsBusy(false);
    }
  };

  useEffect(() => {
    let live = true;

    async function autoload() {
      try {
        const serverId = safeServerWorkbookId();
        if (serverId === null) return;

        const loaded = await getWorkbook('');
        if (!live) return;

        useStore.getState().setWorkbook(loaded);
        const view = new URLSearchParams(window.location.search).get('view');
        if (view) {
          const isSheet = Object.prototype.hasOwnProperty.call(
            loaded.sheets,
            view,
          );
          const isDashboard = Object.prototype.hasOwnProperty.call(
            loaded.dashboards,
            view,
          );
          if (isSheet || isDashboard) {
            useStore.getState().setActiveTab(view);
          }
        }

        const state = useStore.getState();
        const sheet = state.workbook.sheets[state.activeTab];
        const datasourceId = sheet?.datasource ?? '';

        if (
          sheet &&
          !loaded.datasources.some((source) => source.id === datasourceId)
        ) {
          const legacySources = await listDatasources().catch(
            () => [] as Datasource[],
          );
          if (!live) return;

          if (!legacySources.some((source) => source.id === datasourceId)) {
            setNotice(`Data source not found: ${datasourceId}`);
          }
        }
      } catch (error) {
        if (live) setOpenError(errorMessage(error));
      }
    }

    void autoload();
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;

    async function initialise() {
      try {
        if (safeServerWorkbookId() !== null) return;

        const sources = await listDatasources();
        if (!live) return;

        const first = sources[0];
        const state = useStore.getState();
        if (state.workbook.datasources.length > 0) return;
        const sheet = state.workbook.sheets[state.activeTab];

        if (sheet && !sources.some((source) => source.id === sheet.datasource)) {
          useStore.setState({
            workbook: {
              ...state.workbook,
              datasources: first
                ? [{ id: first.id, name: first.name }]
                : [],
              sheets: {
                ...state.workbook.sheets,
                [state.activeTab]: {
                  ...sheet,
                  datasource: first?.id ?? '',
                },
              },
            },
          });
        }

        if (first) {
          const fields = await getFields(first.id);
          if (!live) return;
          useStore.getState().setFields(first.id, fields);
        }
      } catch (error) {
        if (live) setNotice(errorMessage(error));
      } finally {
        if (live) setDataReady(true);
      }
    }

    void initialise();
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();

      if (key === 's') {
        event.preventDefault();
        void save();
      } else if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) useStore.getState().redo();
        else useStore.getState().undo();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [save]);

  useEffect(() => {
    if (!openDialog) return;
    let live = true;
    setBusy(true);
    setOpenError(null);

    listWorkbooks()
      .then((listed: unknown) => {
        if (!live) return;
        const values = Array.isArray(listed) ? listed : [];
        const names = values
          .map((item) => {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object' && 'name' in item) {
              return String((item as { name: unknown }).name);
            }
            return '';
          })
          .filter(Boolean);
        setWorkbookNames(names);
      })
      .catch((error: unknown) => {
        if (live) setOpenError(errorMessage(error));
      })
      .finally(() => {
        if (live) setBusy(false);
      });

    return () => {
      live = false;
    };
  }, [openDialog]);

  const openCalc = (initial: Calc, target: PillTarget | null = null) => {
    setCalcInitial(initial);
    setCalcTarget(target);
    setCalcOpen(true);
  };

  const closeCalc = (next?: Calc | null) => {
    const initial = calcInitial;
    const target = calcTarget;
    setCalcOpen(false);
    setCalcInitial(null);
    setCalcTarget(null);
    // A click handler may pass its event here: only a real calculation counts.
    if (!next || typeof (next as Calc).formula !== 'string' || typeof (next as Calc).name !== 'string') return;

    const state = useStore.getState();
    const original = target ? null : initial;
    const calcs = state.workbook.calcs.filter((calc) => {
      if (
        original &&
        calc.datasource === original.datasource &&
        calc.name === original.name
      ) {
        return false;
      }
      return calc.datasource !== next.datasource || calc.name !== next.name;
    });
    calcs.push(next);

    useStore.setState({
      workbook: { ...state.workbook, calcs },
      saved: false,
    });

    if (target) {
      useStore.getState().updatePill(target.shelf, target.index, {
        field: next.name,
      });
    }
  };

  const closeParameter = (next?: Parameter | null) => {
    setParameterOpen(false);
    if (!next || typeof (next as Parameter).name !== 'string') return;

    const state = useStore.getState();
    const parameters = state.workbook.parameters.filter(
      (parameter) => parameter.name !== next.name,
    );
    parameters.push(next);
    useStore.setState({
      workbook: { ...state.workbook, parameters },
      saved: false,
    });
  };

  const closeFilter = (next?: Filter | null) => {
    const index = filterIndex;
    newFilterIndex.current = null;
    setFilterIndex(null);
    if (!next || typeof (next as Filter).kind !== 'string' || index === null) return;

    const state = useStore.getState();
    const sheet = state.workbook.sheets[state.activeTab];
    if (!sheet || index < 0 || index >= sheet.filters.length) return;

    const filters = [...sheet.filters];
    filters[index] = next;
    useStore.setState({
      workbook: {
        ...state.workbook,
        sheets: {
          ...state.workbook.sheets,
          [state.activeTab]: { ...sheet, filters },
        },
      },
      saved: false,
    });
  };

  const finishDataSource = (ds: WorkbookDatasource) => {
    const state = useStore.getState();
    const current = state.workbook;
    const datasources = current.datasources.some(
      (source) => source.id === ds.id,
    )
      ? current.datasources
      : [...current.datasources, ds as Datasource];
    const sheet = current.sheets[state.activeTab];
    const sheets = sheet
      ? {
          ...current.sheets,
          [state.activeTab]: withNewSource(sheet, ds.id),
        }
      : current.sheets;
    useUi.getState().setPaneSource(ds.id);

    useStore.setState({
      workbook: { ...current, datasources, sheets },
      saved: false,
    });
    setDataSourceOpen(false);
  };

  const chooseWorkbook = async (name: string) => {
    setBusy(true);
    setOpenError(null);
    try {
      const loaded = await getWorkbook(name);
      useStore.getState().setWorkbook(loaded);
      setOpenDialog(false);
    } catch (error) {
      setOpenError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`app-shell${presentation ? ' presentation-mode' : ''}`}>
      {signedOut && (
        <div role="alert" data-testid="signin-banner" className="signin-banner">
          You are signed out.{' '}
          <a
            data-testid="signin-link"
            href={`/server#/signin?return=${encodeURIComponent(
              window.location.pathname + window.location.search + window.location.hash,
            )}`}
          >
            Sign in
          </a>{' '}
          to keep working.
        </div>
      )}
      <CredentialsHost />
      <Toolbar
        onSave={save}
        onSaveAs={() => {
          setSaveAsName(useStore.getState().workbook.name);
          setSaveAsOpen(true);
        }}
        onOpen={() => setOpenDialog(true)}
        onShowMe={() => setShowMeOpen(true)}
        onNewCalc={() =>
          openCalc({ datasource, name: 'Calculation', formula: '' })
        }
        onNewParameter={() => { setParameterInitial(undefined); setParameterOpen(true); }}
        onNewDatasource={() => setDataSourceOpen(true)}
      />

      <main className="app-main">
        <Suspense fallback={<div className="app-loading">Loading…</div>}>
          {workbook.dashboards[activeTab] ? (
            <DashboardEditor name={activeTab} />
          ) : dataReady ? (
            <Workspace
              onEditCalc={(calc) => openCalc(calc)}
              onNewCalc={() =>
                openCalc({ datasource, name: 'Calculation', formula: '' })
              }
              onNewParameter={() => { setParameterInitial(undefined); setParameterOpen(true); }}
              onEditFilter={(index) => setFilterIndex(index)}
              onEditPill={(shelf, pill, index) =>
                openCalc(
                  {
                    datasource,
                    name: 'Calculation',
                    formula: formulaForPill(pill),
                  },
                  { shelf, index },
                )
              }
              onEditPublished={(id) => setEditPublishedId(id)}
              onEditSource={(id) => {
                setCurrentSourceId(id);
                setCurrentSourceOpen(true);
              }}
            />
          ) : (
            <div
              className="app-loading"
              role="status"
              data-testid="workspace"
            >
              Loading…
            </div>
          )}
        </Suspense>
      </main>

      <SheetTabs
        onDataSource={() => {
          setCurrentSourceId(null);
          setCurrentSourceOpen(true);
        }}
      />

      {currentSourceOpen && (() => {
        // The Data Source tab shows the CURRENT connection's data source page (the Connect chooser is New Data Source)
        const sheet = workbook.sheets[activeTab];
        const current =
          workbook.datasources.find((source) => source.id === (currentSourceId ?? sheet?.datasource)) ?? workbook.datasources[0];
        return (
          <div
            data-testid="current-datasource-overlay"
            style={{ position: 'fixed', inset: 0, background: 'white', zIndex: 900 }}
          >
            <div className="overlay-bar">
              <button
                type="button"
                className="overlay-back"
                data-testid="datasource-back"
                onClick={() => setCurrentSourceOpen(false)}
              >
                Back to sheet
              </button>
            </div>
            <Suspense fallback={<div className="app-loading">Loading…</div>}>
              {current ? (
                <CurrentDataSourcePage
                  workbook={workbook}
                  id={current.id}
                  name={current.name || current.id}
                  onChange={(patch) => {
                    const state = useStore.getState();
                    useStore.setState({
                      workbook: {
                        ...state.workbook,
                        datasources: state.workbook.datasources.map((source) => (source.id === current.id ? { ...source, ...patch } : source)),
                      },
                      saved: false,
                    });
                  }}
                  onAddSource={(made) => {
                    const state = useStore.getState();
                    const sheetNow = state.workbook.sheets[state.activeTab];
                    useStore.setState({
                      workbook: {
                        ...state.workbook,
                        datasources: [...state.workbook.datasources, made],
                        sheets: sheetNow ? { ...state.workbook.sheets, [state.activeTab]: withNewSource(sheetNow, made.id) } : state.workbook.sheets,
                      },
                      saved: false,
                    });
                    setCurrentSourceId(made.id);
                    useUi.getState().setPaneSource(made.id);
                  }}
                  onAddCalc={(calc) => {
                    const state = useStore.getState();
                    if (state.workbook.calcs.some((c) => c.datasource === calc.datasource && c.name === calc.name)) return;
                    useStore.setState({ workbook: { ...state.workbook, calcs: [...state.workbook.calcs, calc] }, saved: false });
                  }}
                  onDone={() => setCurrentSourceOpen(false)}
                />
              ) : (
                <DataSourcePage
                  parameters={workbook.parameters.map((p) => ({ name: p.name, value: p.value }))}
                  onDone={(ds) => {
                    finishDataSource(ds);
                    setCurrentSourceOpen(false);
                  }}
                />
              )}
            </Suspense>
          </div>
        );
      })()}

      {dataSourceOpen && (
        <div
          data-testid="datasource-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'white',
            zIndex: 900,
          }}
        >
          <div className="overlay-bar">
            <button
              type="button"
              className="overlay-back"
              data-testid="datasource-back"
              onClick={() => setDataSourceOpen(false)}
            >
              Back to sheet
            </button>
          </div>
          <Suspense fallback={<div className="app-loading">Loading…</div>}>
            <DataSourcePage
              parameters={workbook.parameters.map((parameter) => ({
                name: parameter.name,
                value: parameter.value,
              }))}
              onDone={finishDataSource}
            />
          </Suspense>
        </div>
      )}

      {editPublishedId !== null && (
        <div
          data-testid="editpublished-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'white',
            zIndex: 900,
          }}
        >
          <div className="overlay-bar">
            <button
              type="button"
              className="overlay-back"
              data-testid="editpublished-back"
              onClick={() => setEditPublishedId(null)}
            >
              Back to sheet
            </button>
          </div>
          <Suspense fallback={<div className="app-loading">Loading…</div>}>
            <EditPublishedPage
              id={editPublishedId}
              parameters={workbook.parameters.map((parameter) => ({
                name: parameter.name,
              }))}
              onDone={() => setEditPublishedId(null)}
              onCancel={() => setEditPublishedId(null)}
            />
          </Suspense>
        </div>
      )}

      {notice && (
        <div className="app-notice" role="alert">
          {notice}
        </div>
      )}

      <Suspense fallback={null}>
        {calcOpen && (
          <CalcEditor
            open
            datasource={calcInitial?.datasource || datasource}
            initial={calcInitial ?? undefined}
            onClose={closeCalc}
          />
        )}
        {parameterOpen && (
          <ParameterDialog
            open
            initial={parameterInitial}
            onClose={() => { setParameterInitial(undefined); closeParameter(); }}
          />
        )}
        {filterIndex !== null && isTuplesFilter(filterIndex) && (
          <TuplesFilterDialog filterIndex={filterIndex} onClose={closeFilter} />
        )}
        {filterIndex !== null && !isTuplesFilter(filterIndex) && (
          <FilterDialog
            open
            filterIndex={filterIndex}
            onClose={closeFilter}
            onCancel={() => {
              if (newFilterIndex.current === filterIndex) {
                useStore.getState().removeFilter(filterIndex);
              }
            }}
          />
        )}
        {showMeOpen && (
          <ShowMePanel open onClose={() => setShowMeOpen(false)} />
        )}
      </Suspense>

      {saveAsOpen && (
        <div
          className="open-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSaveAsOpen(false);
          }}
        >
          <form
            className="open-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Save workbook as"
            aria-busy={saveAsBusy}
            onSubmit={(event) => {
              event.preventDefault();
              void saveAs();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSaveAsOpen(false);
            }}
          >
            <header className="open-dialog-header">
              <h2>Save as…</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                onClick={() => setSaveAsOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            <div className="open-dialog-body">
              <label htmlFor="saveas-name">New workbook name</label>
              <input
                id="saveas-name"
                data-testid="saveas-name"
                value={saveAsName}
                disabled={saveAsBusy}
                autoFocus
                onChange={(event) => setSaveAsName(event.target.value)}
              />
              {saveAsBusy && (
                <div className="open-dialog-status">Saving…</div>
              )}
            </div>

            <div className="open-dialog-body">
              <button
                type="submit"
                data-testid="saveas-ok"
                disabled={saveAsBusy || !saveAsName.trim()}
              >
                OK
              </button>
            </div>
          </form>
        </div>
      )}

      {openDialog && (
        <div
          className="open-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpenDialog(false);
          }}
        >
          <section
            className="open-dialog"
            data-testid="open-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Open workbook"
            aria-busy={busy}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpenDialog(false);
            }}
          >
            <header className="open-dialog-header">
              <h2>Open workbook</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                onClick={() => setOpenDialog(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            <div className="open-dialog-body">
              {busy && <div className="open-dialog-status">Loading…</div>}
              {openError && <div role="alert">{openError}</div>}
              {!busy && !openError && workbookNames.length === 0 && (
                <div className="open-dialog-status">No saved workbooks.</div>
              )}
              <ul className="workbook-list">
                {workbookNames.map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void chooseWorkbook(name)}
                    >
                      <FolderOpen size={15} aria-hidden="true" />
                      <span>{name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
