// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { AlertDialog } from '../jobs/AlertDialog';
import { SubscribeDialog } from '../jobs/SubscribeDialog';
import type { ExportFormat } from '../jobsTypes';
import { navigate, routeHref, useRoute } from '../router';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type {
  CustomView,
  ViewFilterValue,
  WorkbookDetail,
} from '../types';
import { Comments } from './Comments';
import { CustomViews } from './CustomViews';
import { useToast } from './Toast';
import { ViewFilters } from './ViewFilters';
import { EmbedCodeDialog } from '../embed/EmbedCodeDialog';
import { ShareDialog } from './ShareDialog';
import { ViewToolbar } from './ViewToolbar';
import type { ViewDownloadKind } from './ViewToolbar';
import '../styles/viewpage.css';

const DOWNLOAD_FORMATS: Partial<Record<ViewDownloadKind, ExportFormat>> = {
  image: 'png',
  pdf: 'pdf',
  powerpoint: 'pptx',
  crosstab: 'xlsx',
  data: 'csv',
};

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function httpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function isFilterScalar(
  value: unknown,
): value is string | number | boolean {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function parseFilters(state: unknown): ViewFilterValue[] {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) {
    return [];
  }

  const rawFilters = (state as { filters?: unknown }).filters;
  if (!Array.isArray(rawFilters)) {
    return [];
  }

  const result: ViewFilterValue[] = [];
  for (const rawFilter of rawFilters) {
    if (
      typeof rawFilter !== 'object' ||
      rawFilter === null ||
      Array.isArray(rawFilter)
    ) {
      return [];
    }

    const candidate = rawFilter as Record<string, unknown>;
    const field = candidate.field;
    const rawValues = candidate.values;
    const exclude = candidate.exclude;

    if (
      typeof field !== 'string' ||
      !Array.isArray(rawValues) ||
      typeof exclude !== 'boolean'
    ) {
      return [];
    }

    const values: ViewFilterValue['values'] = [];
    for (const value of rawValues) {
      if (!isFilterScalar(value)) {
        return [];
      }
      values.push(value);
    }

    result.push({ field, values, exclude });
  }

  return result;
}

export function ViewPage({
  workbookId,
  viewName,
}: {
  workbookId: number;
  viewName?: string;
}): ReactElement {
  const { me } = useSession();
  const { show: showToast } = useToast();
  // Tableau URL options on the ordinary view page: :toolbar=no hides the toolbar, :tabs=no hides the view tabs
  const urlQuery = useRoute().query;
  const hideToolbar = urlQuery.get(':toolbar') === 'no';
  const hideTabs = urlQuery.get(':tabs') === 'no';
  const [workbook, setWorkbook] = useState<WorkbookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [presentation, setPresentation] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [filters, setFilters] = useState<ViewFilterValue[]>([]);
  const [selectedCustomView, setSelectedCustomView] =
    useState<CustomView | null>(null);
  const [customViews, setCustomViews] = useState<CustomView[]>([]);
  const [customViewsVersion, setCustomViewsVersion] = useState(0);
  const [customViewsReady, setCustomViewsReady] = useState(false);
  const appliedDefaultRef = useRef<string | null>(null);
  const requestVersionRef = useRef(0);
  const loggedWorkbookRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLElement>(null);

  const currentUserId = me?.user.id ?? 0;
  const isAdmin = me?.isAdmin ?? false;
  const serialisedFilters = JSON.stringify(filters);

  const loadWorkbook = useCallback(
    async (preserveWorkbook = false): Promise<void> => {
      const version = ++requestVersionRef.current;

      if (!preserveWorkbook) {
        setLoading(true);
        setWorkbook(null);
        setNotFound(false);
        setLoadError(null);
        setLoaded(false);
      }

      try {
        const detail = await serverApi.getWorkbook(workbookId);
        if (version === requestVersionRef.current) {
          setWorkbook(detail);
        }
      } catch (cause: unknown) {
        if (version !== requestVersionRef.current) {
          return;
        }

        setWorkbook(null);
        if (httpStatus(cause) === 404) {
          setNotFound(true);
        } else {
          setLoadError(errorMessage(cause, 'Could not load workbook'));
        }
      } finally {
        if (version === requestVersionRef.current) {
          setLoading(false);
        }
      }
    },
    [workbookId],
  );

  useEffect(() => {
    void loadWorkbook();

    return () => {
      requestVersionRef.current += 1;
    };
  }, [loadWorkbook]);

  useEffect(() => {
    setLoaded(false);
    setFilters((current) => (current.length === 0 ? current : []));
  }, [workbookId, viewName]);

  useEffect(() => {
    setLoaded(false);
  }, [serialisedFilters]);

  useEffect(() => {
    if (!presentation) {
      return undefined;
    }
    document.body.classList.add('srv-presentation');
    const leave = (): void => setPresentation(false);
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') leave();
    };
    const onFullscreenChange = (): void => {
      if (!document.fullscreenElement) leave();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.body.classList.remove('srv-presentation');
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => undefined);
      }
    };
  }, [presentation]);

  // The workbook's custom views (shared with the toolbar menu and the side pane).
  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => serverApi.customViews(workbookId))
      .then((list) => {
        if (!cancelled) {
          setCustomViews(list ?? []);
          setCustomViewsReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCustomViews([]);
          setCustomViewsReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workbookId, customViewsVersion]);

  useEffect(() => {
    setCustomViewsReady(false);
    setCustomViews([]);
  }, [workbookId]);

  // "Make it my default": the default custom view of this view applies when it opens (once per workbook and view).
  useEffect(() => {
    const name = viewName ?? workbook?.views[0]?.name ?? '';
    if (workbook === null || !name || !customViewsReady) {
      return;
    }
    const key = `${workbookId}:${name}`;
    if (appliedDefaultRef.current === key) {
      return;
    }
    appliedDefaultRef.current = key;
    const preferred = customViews.find(
      (view) =>
        view.isDefault === true &&
        view.viewName === name &&
        view.ownerId === currentUserId,
    );
    if (preferred !== undefined) {
      setFilters(parseFilters(preferred.state));
      setSelectedCustomView(preferred);
    }
  }, [workbook, workbookId, viewName, customViews, customViewsReady, currentUserId]);

  useEffect(() => {
    if (loggedWorkbookRef.current === workbookId) {
      return;
    }
    loggedWorkbookRef.current = workbookId;

    async function logWorkbookView(): Promise<void> {
      try {
        await serverApi.logView('workbook', workbookId);
      } catch {
        // View logging is best-effort and must not interrupt view rendering.
      }
    }

    void logWorkbookView();
  }, [workbookId]);

  function reloadLiveView(): void {
    setLoaded(false);
    setReloadKey((current) => current + 1);
  }

  function handleRefresh(): void {
    reloadLiveView();
    void loadWorkbook(true);
  }

  function handleRevert(): void {
    setSelectedCustomView(null);
    setFilters([]);
    reloadLiveView();
  }

  if (loading) {
    return (
      <div className="srv-viewpage-status" role="status">
        <div className="srv-viewpage-status-content">Loading workbook…</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="srv-viewpage-status">
        <div className="srv-viewpage-status-content" role="alert">
          <p className="srv-viewpage-not-found">
            This workbook does not exist or you cannot see it
          </p>
          <a className="srv-viewpage-back-link" href={routeHref('explore')}>
            Back to explore
          </a>
        </div>
      </div>
    );
  }

  if (workbook === null || loadError !== null) {
    return (
      <div className="srv-viewpage-status">
        <div className="srv-viewpage-status-content" role="alert">
          <p className="srv-viewpage-load-error">
            {loadError ?? 'Could not load workbook'}
          </p>
          <button
            type="button"
            className="srv-button srv-button-secondary srv-viewpage-retry"
            onClick={() => {
              void loadWorkbook();
            }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const selectedView =
    workbook.views.find((view) => view.name === viewName) ?? workbook.views[0];
  const selectedViewName = selectedView?.name ?? viewName ?? '';
  const canExportImage = workbook.capabilities.includes('ExportImage');
  const canExportData = workbook.capabilities.includes('ExportData');
  const canDownloadWorkbook = workbook.capabilities.includes('ExportXml');
  const canDownload =
    selectedView !== undefined &&
    (canExportImage || (selectedView.kind === 'sheet' && canExportData));
  const sheetNames = workbook.views
    .filter((view) => view.kind === 'sheet')
    .map((view) => view.name);
  const editorHref = `/?server=${workbook.id}&view=${encodeURIComponent(
    selectedViewName,
  )}`;
  const commentCountValue = (
    workbook as WorkbookDetail & { commentCount?: unknown }
  ).commentCount;
  const commentCount =
    typeof commentCountValue === 'number' ? commentCountValue : undefined;
  const filterQuery =
    filters.length === 0
      ? ''
      : `&filters=${encodeURIComponent(serialisedFilters)}`;

  function handleEdit(): void {
    const editorWindow = window.open(editorHref, '_blank', 'noopener');
    if (editorWindow !== null) {
      editorWindow.opener = null;
    }
  }

  function handleApplyCustomView(customView: CustomView): void {
    setSelectedCustomView(customView);

    const href = `${editorHref}&customView=${encodeURIComponent(
      String(customView.id),
    )}`;
    const editorWindow = window.open(href, '_blank');
    if (editorWindow !== null) {
      editorWindow.opener = null;
    }
  }

  function handleDownload(kind: ViewDownloadKind): void {
    if (workbook === null || selectedView === undefined) {
      return;
    }

    if (kind === 'workbook') {
      // The whole workbook as a Tableau file (.twbx), made by the Tableau-format exporter.
      if (workbook.capabilities.includes('ExportXml')) {
        window.location.assign(
          serverApi.downloadUrl('workbooks', workbook.id, undefined, 'twbx'),
        );
      }
      return;
    }

    const format = DOWNLOAD_FORMATS[kind];
    if (format === undefined) {
      return;
    }

    const imageExport =
      kind === 'image' || kind === 'pdf' || kind === 'powerpoint';
    if (imageExport && !canExportImage) {
      return;
    }
    if (!imageExport && (selectedView.kind !== 'sheet' || !canExportData)) {
      return;
    }

    const downloadUrl =
      imageExport && filters.length > 0
        ? serverApi.exportUrl(workbook.id, selectedView.name, format, serialisedFilters)
        : serverApi.exportUrl(workbook.id, selectedView.name, format);
    window.location.assign(downloadUrl);
  }

  // Full Screen is a presentation view: the shell, toolbar, tabs and side panel are hidden (CSS on body.srv-presentation),
  // and the browser's fullscreen mode is requested too when it is allowed. Escape or the Exit button leaves it.
  function handleFullScreen(): void {
    setPresentation(true);
    try {
      void document.documentElement.requestFullscreen?.().catch(() => undefined);
    } catch {
      // The Fullscreen API can be blocked (embedded browsers): the presentation view works without it.
    }
  }

  function handleShare(): void {
    setShareOpen(true);
  }

  return (
    <div className="srv-viewpage" data-testid="view-page" data-presentation={presentation ? 'true' : undefined}>
      {presentation && (
        <button type="button" className="srv-viewpage-exit-fullscreen" data-testid="exit-fullscreen" onClick={() => setPresentation(false)}>
          Exit full screen
        </button>
      )}
      <nav
        className="srv-viewpage-breadcrumb"
        aria-label="Breadcrumb"
        data-testid="view-breadcrumb"
      >
        <a href={routeHref('explore', { projectId: workbook.projectId })}>
          {workbook.projectPath}
        </a>
        <span aria-hidden="true"> / </span>
        <a href={routeHref('workbook', { id: workbook.id })}>
          {workbook.name}
        </a>
        <span aria-hidden="true"> / </span>
        <strong>{selectedViewName}</strong>
      </nav>

      {!hideToolbar && (
      <ViewToolbar
        onRevert={handleRevert}
        onRefresh={handleRefresh}
        onSubscribe={
          canExportImage ? () => setSubscribeOpen(true) : undefined
        }
        onAlerts={canExportData ? () => setAlertOpen(true) : undefined}
        onEdit={handleEdit}
        onDownload={
          canDownload || canDownloadWorkbook ? handleDownload : undefined
        }
        canDownloadWorkbook={canDownloadWorkbook}
        onShare={handleShare}
        onToggleComments={() => {
          setPanelOpen((open) => !open);
        }}
        {...(commentCount === undefined ? {} : { commentCount })}
        onFullScreen={handleFullScreen}
        customViewName={selectedCustomView?.name}
        onCustomViews={selectedViewName ? () => setPanelOpen(true) : undefined}
        customViews={customViews.filter((view) => view.viewName === selectedViewName)}
        activeCustomViewId={selectedCustomView?.id ?? null}
        onSelectCustomView={(view) => {
          if (view === null) {
            handleRevert();
          } else {
            setSelectedCustomView(view);
            setFilters(parseFilters(view.state));
          }
        }}
        onSaveCustomView={() => setPanelOpen(true)}
      />
      )}
      {shareOpen && (
        <ShareDialog
          workbookId={workbookId}
          workbookName={workbook.name}
          view={selectedViewName}
          canShare={workbook.capabilities.includes('ShareView')}
          onEmbed={() => {
            setShareOpen(false);
            setEmbedOpen(true);
          }}
          onClose={() => setShareOpen(false)}
        />
      )}
      {embedOpen && (
        <EmbedCodeDialog
          workbookId={workbookId}
          view={selectedViewName}
          onClose={() => setEmbedOpen(false)}
        />
      )}

      {!hideTabs && (
      <div
        role="tablist"
        className="srv-viewpage-tabs"
        aria-label="Workbook views"
      >
        {workbook.views.map((view) => {
          const selected = selectedView?.name === view.name;
          return (
            <button
              type="button"
              role="tab"
              className="srv-viewpage-tab"
              data-testid={`view-tab-${view.name}`}
              aria-selected={selected}
              key={view.name}
              onClick={() => {
                navigate(
                  routeHref('workbook', {
                    id: workbook.id,
                    view: view.name,
                  }),
                );
              }}
            >
              {view.name}
            </button>
          );
        })}
      </div>
      )}

      <div className="srv-viewpage-body">
        <main
          className="srv-viewpage-stage"
          ref={stageRef}
          aria-label={
            selectedView
              ? `${selectedView.name} preview`
              : 'Workbook preview'
          }
        >
          {!loaded && (
            <div
              className="srv-view-loading"
              data-testid="view-loading"
              role="status"
            >
              Loading view…
            </div>
          )}
          <iframe
            key={`${reloadKey}:${serialisedFilters}`}
            data-testid="view-frame"
            title={selectedViewName}
            src={`/server#/render/${workbookId}/${encodeURIComponent(
              selectedViewName,
            )}?live=1&t=${reloadKey}${filterQuery}`}
            className="srv-view-frame"
            onLoad={() => setLoaded(true)}
          />
        </main>

        {panelOpen && (
          <aside
            className="srv-viewpage-panel"
            data-testid="view-panel"
            aria-label="Comments and custom views"
          >
            <section
              className="srv-viewpage-panel-section"
              aria-labelledby="srv-viewpage-comments-heading"
            >
              <h2
                className="srv-viewpage-panel-heading"
                id="srv-viewpage-comments-heading"
              >
                Comments
              </h2>
              <Comments
                workbookId={workbook.id}
                canView={workbook.capabilities.includes('ViewComments')}
                canAdd={workbook.capabilities.includes('AddComment')}
                viewName={selectedViewName || undefined}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
              />
            </section>

            {selectedViewName && (
              <section
                className="srv-viewpage-panel-section"
                aria-labelledby="srv-viewpage-filters-heading"
              >
                <h2
                  className="srv-viewpage-panel-heading"
                  id="srv-viewpage-filters-heading"
                >
                  Filters
                </h2>
                <ViewFilters
                  workbookId={workbook.id}
                  view={selectedViewName}
                  value={filters}
                  onChange={setFilters}
                />
              </section>
            )}

            {selectedViewName && (
              <section
                className="srv-viewpage-panel-section"
                aria-labelledby="srv-viewpage-custom-views-heading"
              >
                <h2
                  className="srv-viewpage-panel-heading"
                  id="srv-viewpage-custom-views-heading"
                >
                  Custom views
                </h2>
                <CustomViews
                  workbookId={workbook.id}
                  viewName={selectedViewName}
                  getState={() => ({ filters })}
                  currentUserId={currentUserId}
                  version={customViewsVersion}
                  onChanged={() => setCustomViewsVersion((current) => current + 1)}
                  onApply={(customView) => {
                    setFilters(parseFilters(customView.state));
                    handleApplyCustomView(customView);
                  }}
                />
              </section>
            )}
          </aside>
        )}
      </div>

      {subscribeOpen && canExportImage && (
        <SubscribeDialog
          workbookId={workbook.id}
          views={workbook.views}
          defaultView={selectedViewName || undefined}
          onClose={() => setSubscribeOpen(false)}
        />
      )}

      {alertOpen && canExportData && (
        <AlertDialog
          workbookId={workbook.id}
          sheets={sheetNames}
          onClose={() => setAlertOpen(false)}
        />
      )}
    </div>
  );
}

export default ViewPage;
