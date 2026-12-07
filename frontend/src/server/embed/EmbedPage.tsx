// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useRef, useState } from 'react';
import { RenderPage } from '../components/RenderPage';
import { SignIn } from '../components/SignIn';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type { WorkbookView } from '../types';
import { startBridge } from './bridge';
import type { BridgeHandlers } from './bridge';
import { filtersToRenderJson, parseEmbedQuery } from './embedUrl';
import type { EmbedFilter } from './embedUrl';

interface SummaryData {
  columns: Array<{ name: string }>;
  data: string[][];
}

function cloneFilters(filters: EmbedFilter[]): EmbedFilter[] {
  return filters.map((filter) => ({
    field: filter.field,
    values: [...filter.values],
    exclude: filter.exclude,
  }));
}

function readReferrerOrigin(): string | null {
  if (!document.referrer) {
    return null;
  }

  try {
    return new URL(document.referrer).origin;
  } catch {
    return null;
  }
}

function buildExportUrl(
  workbookId: number,
  view: string,
  format: 'png' | 'pdf' | 'csv',
): string {
  return `/api/server/workbooks/${workbookId}/views/${encodeURIComponent(
    view,
  )}/export?format=${format}`;
}

function downloadExport(
  workbookId: number,
  view: string,
  format: 'png' | 'pdf',
): void {
  const anchor = document.createElement('a');
  anchor.href = buildExportUrl(workbookId, view, format);
  anchor.click();
}

function parseCsv(csv: string): SummaryData {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;

  const start = csv.charAt(0) === '\uFEFF' ? 1 : 0;
  const hasInput = start < csv.length;
  let index = start;

  while (index < csv.length) {
    const char = csv.charAt(index);

    if (quoted) {
      if (char === '"') {
        if (csv.charAt(index + 1) === '"') {
          value += '"';
          index += 2;
        } else {
          quoted = false;
          index += 1;
        }
      } else {
        value += char;
        index += 1;
      }
      continue;
    }

    if (char === '"' && value.length === 0) {
      quoted = true;
      index += 1;
      continue;
    }

    if (char === ',') {
      row.push(value);
      value = '';
      index += 1;
      continue;
    }

    if (char === '\r' || char === '\n') {
      row.push(value);
      rows.push(row);
      row = [];
      value = '';

      if (char === '\r' && csv.charAt(index + 1) === '\n') {
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }

    value += char;
    index += 1;
  }

  if (
    value.length > 0 ||
    row.length > 0 ||
    (hasInput && !/[\r\n]$/.test(csv))
  ) {
    row.push(value);
    rows.push(row);
  }

  const header = rows[0];
  if (header === undefined) {
    return { columns: [], data: [] };
  }

  return {
    columns: header.map((name) => ({ name })),
    data: rows.slice(1),
  };
}

export function EmbedRoute({
  workbookId,
  view,
  query,
}: {
  workbookId: number;
  view: string;
  query: URLSearchParams;
}) {
  const options = useMemo(() => parseEmbedQuery(query), [query]);
  const session = useSession();
  const signedIn = session.me !== null;

  const [filters, setFilters] = useState<EmbedFilter[]>(() =>
    cloneFilters(options.filters),
  );
  const [params, setParams] = useState<Record<string, string>>(() => ({
    ...options.params,
  }));
  // :refresh=yes opens the view fresh: a new key makes RenderPage load the workbook and run its queries again
  const [reloadKey, setReloadKey] = useState(() => (parseEmbedQuery(query).refresh ? Date.now() : 0));
  const [views, setViews] = useState<WorkbookView[]>([]);

  const filtersRef = useRef(filters);
  const paramsRef = useRef(params);
  const optionsRef = useRef(options);
  const sessionRef = useRef(session);
  const routeRef = useRef({ workbookId, view });
  const allowedOriginsRef = useRef<string[]>([]);
  // The bridge starts (and announces 'ready') only after the allowed origins are known, so the host's first message is not dropped.
  const [originsReady, setOriginsReady] = useState(false);
  const bridgeRef = useRef<ReturnType<typeof startBridge> | null>(null);
  const firstInteractiveRef = useRef(false);

  filtersRef.current = filters;
  paramsRef.current = params;
  optionsRef.current = options;
  sessionRef.current = session;
  routeRef.current = { workbookId, view };

  const referrerOrigin = useMemo(() => readReferrerOrigin(), []);

  const handlers = useMemo<BridgeHandlers>(
    () => ({
      async authenticate(token: string): Promise<void> {
        // Already signed in (e.g. after the reload that follows a successful login): a token is single-use, do not send it again.
        if (sessionRef.current.me) {
          return;
        }
        await serverApi.embedLogin(token, referrerOrigin);

        const currentSession = sessionRef.current;
        if (typeof currentSession.refresh === 'function') {
          await currentSession.refresh();
        } else {
          window.location.reload();
        }
      },

      async applyFilterAsync(
        field: string,
        values: string[],
        opts?: { exclude?: boolean },
      ): Promise<void> {
        const nextValues = [...values];
        const nextFilters = [
          ...filtersRef.current.filter((filter) => filter.field !== field),
          {
            field,
            values: nextValues,
            exclude: opts?.exclude ?? false,
          },
        ];

        filtersRef.current = nextFilters;
        setFilters(nextFilters);
        bridgeRef.current?.emit('filterchanged', {
          field,
          values: nextValues,
        });
      },

      async clearFilterAsync(field: string): Promise<void> {
        const nextFilters = filtersRef.current.filter(
          (filter) => filter.field !== field,
        );
        filtersRef.current = nextFilters;
        setFilters(nextFilters);
      },

      async getFiltersAsync(): Promise<EmbedFilter[]> {
        return cloneFilters(filtersRef.current);
      },

      async changeParameterValueAsync(
        name: string,
        value: string,
      ): Promise<void> {
        const nextParams = {
          ...paramsRef.current,
          [name]: value,
        };
        paramsRef.current = nextParams;
        setParams(nextParams);
        bridgeRef.current?.emit('parameterchanged', { name, value });
      },

      async refreshDataAsync(): Promise<void> {
        setReloadKey((current) => current + 1);
      },

      async revertAllAsync(): Promise<void> {
        const nextFilters = cloneFilters(optionsRef.current.filters);
        const nextParams = { ...optionsRef.current.params };

        filtersRef.current = nextFilters;
        paramsRef.current = nextParams;
        setFilters(nextFilters);
        setParams(nextParams);
        setReloadKey((current) => current + 1);
      },

      async exportImageAsync(): Promise<void> {
        const currentRoute = routeRef.current;
        downloadExport(currentRoute.workbookId, currentRoute.view, 'png');
      },

      async exportPDFAsync(): Promise<void> {
        const currentRoute = routeRef.current;
        downloadExport(currentRoute.workbookId, currentRoute.view, 'pdf');
      },

      async getSummaryDataAsync(): Promise<SummaryData> {
        const currentRoute = routeRef.current;
        const response = await fetch(
          buildExportUrl(
            currentRoute.workbookId,
            currentRoute.view,
            'csv',
          ),
          { credentials: 'include' },
        );

        if (!response.ok) {
          throw new Error('Summary data is only available for sheets');
        }

        return parseCsv(await response.text());
      },
    }),
    [referrerOrigin],
  );

  useEffect(() => {
    let disposed = false;
    allowedOriginsRef.current = [];

    async function loadAllowedOrigins(): Promise<void> {
      try {
        const config = await serverApi.embedConfig();
        if (!disposed) {
          allowedOriginsRef.current = config.allowedDomains;
          setOriginsReady(true);
        }
      } catch {
        if (!disposed) {
          allowedOriginsRef.current = [];
          setOriginsReady(true);
        }
      }
    }

    void loadAllowedOrigins();

    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    if (!originsReady) {
      return undefined;
    }
    const bridge = startBridge({
      parent: window.parent,
      ownOrigin: window.location.origin,
      referrerOrigin,
      allowedOrigins: () => allowedOriginsRef.current,
      handlers,
    });
    bridgeRef.current = bridge;

    const handleMarkSelection = (event: Event): void => {
      bridge.emit(
        'markselectionchanged',
        (event as CustomEvent<unknown>).detail,
      );
    };

    window.addEventListener('chartlane:markselection', handleMarkSelection);

    return () => {
      window.removeEventListener('chartlane:markselection', handleMarkSelection);
      bridge.stop();
      if (bridgeRef.current === bridge) {
        bridgeRef.current = null;
      }
    };
  }, [handlers, referrerOrigin, originsReady]);

  useEffect(() => {
    if (!signedIn || !options.tabs) {
      setViews([]);
      return;
    }

    let disposed = false;
    setViews([]);

    async function loadViews(): Promise<void> {
      try {
        const workbook = await serverApi.getWorkbook(workbookId);
        if (!disposed) {
          setViews(workbook.views);
        }
      } catch {
        if (!disposed) {
          setViews([]);
        }
      }
    }

    void loadViews();

    return () => {
      disposed = true;
    };
  }, [options.tabs, signedIn, workbookId]);

  useEffect(() => {
    if (!signedIn || firstInteractiveRef.current) {
      return;
    }

    let disposed = false;
    let intervalId: number | null = null;
    let timeoutId: number | null = null;

    const stop = (): void => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const checkForInteractive = (): void => {
      if (disposed) {
        return;
      }
      if (firstInteractiveRef.current) {
        stop();
        return;
      }

      const bridge = bridgeRef.current;
      if (
        bridge !== null &&
        document.querySelector('[data-render-ready="true"]') !== null
      ) {
        firstInteractiveRef.current = true;
        bridge.emit('firstinteractive');
        stop();
      }
    };

    intervalId = window.setInterval(checkForInteractive, 300);
    timeoutId = window.setTimeout(() => {
      disposed = true;
      stop();
    }, 20_000);

    checkForInteractive();

    return () => {
      disposed = true;
      stop();
    };
  }, [signedIn]);

  const renderFilters = useMemo(
    () => filtersToRenderJson(filters),
    [filters],
  );
  const queryString = query.toString();

  function navigateToView(nextView: string): void {
    const suffix = queryString ? `?${queryString}` : '';
    window.location.hash = `#/embed/${workbookId}/${encodeURIComponent(
      nextView,
    )}${suffix}`;
  }

  if (!signedIn) {
    if (session.loading) {
      return (
        <div
          className="srv-embed-loading"
          data-testid="embed-loading"
          role="status"
        >
          Loading…
        </div>
      );
    }

    return <SignIn onSignIn={session.signIn} />;
  }

  const toolbar =
    options.toolbar === 'no' ? null : (
      <div
        className={`srv-embed-toolbar srv-embed-toolbar-${options.toolbar}`}
        data-testid="embed-toolbar"
        data-position={options.toolbar}
      >
        {options.showVizHome && (
          <a
            className="srv-embed-viz-home"
            data-testid="embed-viz-home"
            href={`#/workbooks/${workbookId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in ChartLane
          </a>
        )}
        <button
          type="button"
          data-testid="embed-refresh"
          onClick={() => {
            void handlers.refreshDataAsync();
          }}
        >
          Refresh
        </button>
        <button
          type="button"
          data-testid="embed-revert"
          onClick={() => {
            void handlers.revertAllAsync();
          }}
        >
          Revert all
        </button>
        <button
          type="button"
          data-testid="embed-png"
          onClick={() => {
            void handlers.exportImageAsync();
          }}
        >
          Download image
        </button>
        <button
          type="button"
          data-testid="embed-pdf"
          onClick={() => {
            void handlers.exportPDFAsync();
          }}
        >
          PDF
        </button>
      </div>
    );

  const tabs = options.tabs ? (
    <nav
      className="srv-embed-tabs"
      data-testid="embed-tabs"
      aria-label="Workbook views"
    >
      {views.map((workbookView) => (
        <button
          key={workbookView.name}
          type="button"
          className={
            workbookView.name === view
              ? 'srv-embed-tab srv-embed-tab-active'
              : 'srv-embed-tab'
          }
          data-view={workbookView.name}
          aria-current={workbookView.name === view ? 'page' : undefined}
          onClick={() => navigateToView(workbookView.name)}
        >
          {workbookView.name}
        </button>
      ))}
    </nav>
  ) : null;

  return (
    <div
      className={`srv-embed-page srv-embed-page-toolbar-${options.toolbar}`}
      data-testid="embed-page"
      data-toolbar={options.toolbar}
    >
      {options.toolbar === 'top' ? toolbar : null}
      {tabs}
      <RenderPage
        workbookId={workbookId}
        view={view}
        live
        filters={renderFilters}
        parameters={params}
        device={options.device}
        key={reloadKey}
      />
      {options.toolbar === 'bottom' ? toolbar : null}
    </div>
  );
}
