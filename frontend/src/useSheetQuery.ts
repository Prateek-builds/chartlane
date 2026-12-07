// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyAliases } from './aliases';
import { propagatedFilters } from './dashboard/applyToWorksheets';
import { runQueryCached } from './api';
import type { RunQueryRequest } from './api';
import { saveCredentials } from './datasource/api2';
import { withCredentialsPrompt } from './datasource/credentials';
import type { ViewerCredentials } from './datasource/credentials';
import { applyCluster, isClusterPill, withoutCluster } from './cluster';
import { useStore } from './store';
import { useUi } from './uiStore';
import { withRecordCount } from './recordCount';
import type { Filter, QueryResult, SheetSpec } from './types';

export interface SheetQueryExtra {
  filters?: Filter[];
  selection?: Record<string, unknown>;
}

interface QueryState {
  result: QueryResult | null;
  loading: boolean;
  error: string | null;
}

interface CredentialsHostModule {
  askCredentials: (key: string) => Promise<ViewerCredentials | null>;
}

// Load the prompt UI only when a datasource requests credentials. The module
// glob also keeps the host as a separate chunk when it is available.
const credentialsHostLoaders = import.meta.glob(
  './datasource/CredentialsHost.{ts,tsx}',
);

async function askCredentials(
  key: string,
): Promise<ViewerCredentials | null> {
  const loadHost =
    credentialsHostLoaders['./datasource/CredentialsHost.tsx'] ??
    credentialsHostLoaders['./datasource/CredentialsHost.ts'];

  // Without a prompt host, preserve withCredentialsPrompt's cancellation
  // behavior so the original credentials-required error reaches the caller.
  if (!loadHost) return null;

  const host = (await loadHost()) as CredentialsHostModule;
  return host.askCredentials(key);
}

/** A filter with nothing selected and nothing excluded keeps every member. */
function isNoopFilter(filter: Filter): boolean {
  if (filter.kind !== 'categorical') return false;
  return (
    (filter.values == null || filter.values.length === 0) && !filter.exclude
  );
}

function hasQueryContent(sheet: SheetSpec): boolean {
  const marks = sheet.marks;
  return Boolean(
    sheet.rows.length ||
      sheet.columns.length ||
      sheet.measureValues.length ||
      marks.color ||
      marks.size ||
      marks.shape ||
      marks.angle ||
      marks.path ||
      marks.label.length ||
      marks.detail.length ||
      marks.tooltip.length,
  );
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return 'Query failed';
}

export function useSheetQuery(
  sheetName?: string,
  extra?: SheetQueryExtra,
) {
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);
  const parameterValues = useStore((state) => state.parameterValues);
  const name = sheetName ?? activeTab;
  const sheet = workbook.sheets[name];

  const request = useMemo<RunQueryRequest | null>(() => {
    if (!sheet || !hasQueryContent(sheet)) return null;

    // Filters set to "Apply to Worksheets: All Using This Data Source / selected" in other sheets reach this sheet too.
    const propagated = propagatedFilters(workbook.sheets, Object.keys(workbook.sheets));
    const body: RunQueryRequest = {
      workbook: {
        datasources: workbook.datasources,
        calcs: withRecordCount(
          workbook.calcs,
          sheet.datasource,
          workbook.datasources.find((d) => d.id === sheet.datasource)?.name ?? sheet.datasource,
          sheet,
        ),
        parameters: workbook.parameters,
      },
      sheet: {
        ...withoutCluster(sheet),
        filters: [...sheet.filters, ...(propagated[name] ?? []), ...(extra?.filters ?? [])].filter(
          (filter) => !isNoopFilter(filter),
        ),
      },
      parameterValues:
        parameterValues as RunQueryRequest['parameterValues'],
    };
    if (extra?.selection !== undefined) {
      body.selection = extra.selection;
    }
    return body;
  }, [workbook, sheet, parameterValues, extra?.filters, extra?.selection]);

  // The serialized key prevents inline filter/selection objects from restarting
  // the debounce timer on every loading-state render.
  const requestKey = request
    ? JSON.stringify({ sheetName: name, request, cluster: sheet && isClusterPill(sheet.marks.color) ? (sheet.cluster ?? { k: null }) : null })
    : null;
  const requestRef = useRef<RunQueryRequest | null>(request);
  requestRef.current = request;
  // Clusters is computed here, from the returned marks; the engine never sees it.
  const clusterRef = useRef<{ k: number | null } | null>(null);
  clusterRef.current = sheet && isClusterPill(sheet.marks.color) ? (sheet.cluster ?? { k: null }) : null;
  const finish = (result: QueryResult): QueryResult => {
    const aliased = applyAliases(result);
    return clusterRef.current ? applyCluster(aliased, clusterRef.current.k) : aliased;
  };

  const [state, setState] = useState<QueryState>({
    result: null,
    loading: false,
    error: null,
  });
  const [reloadCount, setReloadCount] = useState(0);
  const reload = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

  useEffect(() => {
    let current = true;
    const body = requestRef.current;

    if (!body) {
      setState({ result: null, loading: false, error: null });
      return () => {
        current = false;
      };
    }

    setState((previous) => ({
      ...previous,
      loading: true,
      error: null,
    }));

    const timer = setTimeout(() => {
      let pending: Promise<QueryResult>;
      try {
        pending = withCredentialsPrompt(
          () => runQueryCached(body),
          askCredentials,
          saveCredentials,
        );
      } catch (error) {
        if (current) {
          setState({
            result: null,
            loading: false,
            error: errorText(error),
          });
        }
        return;
      }

      pending.then(
        (result) => {
          if (current) {
            useUi.getState().setForecastError(null);
            setState({
              result: finish(result),
              loading: false,
              error: null,
            });
          }
        },
        (error: unknown) => {
          if (!current) return;
          const message = errorText(error);
          // A rejected forecast must not blank the sheet: draw the data
          // without it and tell the Analytics pane why.
          if (body.sheet.forecast && /forecast/i.test(message)) {
            const plain = { ...body, sheet: { ...body.sheet, forecast: null } };
            runQueryCached(plain).then(
              (result) => {
                if (!current) return;
                useUi.getState().setForecastError(message);
                setState({ result: finish(result), loading: false, error: null });
              },
              (second: unknown) => {
                if (current) setState({ result: null, loading: false, error: errorText(second) });
              },
            );
            return;
          }
          setState({ result: null, loading: false, error: message });
        },
      );
    }, 150);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [requestKey, reloadCount]);

  return { ...state, reload };
}
