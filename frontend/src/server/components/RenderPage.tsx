// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Component, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { setServerWorkbookId } from '../../api';
import { Canvas } from '../../components/Canvas';
import { DashboardView } from '../../dashboard/DashboardView';
import { useStore } from '../../store';
import type {
  Filter,
  Parameter,
  ParameterValue,
  Workbook,
} from '../../types';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import '../styles/render.css';
import { CredentialsHost } from './CredentialsHost';
import { normalizeWorkbook } from './normalizeWorkbook';

export interface RenderPageProps {
  workbookId: number;
  view: string;
  live?: boolean;
  filters?: string;
  parameters?: Record<string, string>;
  device?: 'desktop' | 'tablet' | 'phone' | null;
}

const READY_POLL_INTERVAL_MS = 400;
const READY_TIMEOUT_MS = 15_000;

type ToastCallback = (message: string, kind?: string) => void;

function isQuickFilterValue(value: unknown): boolean {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function parseQuickFilters(raw: string | undefined): Filter[] {
  if (raw === undefined) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const filters: Filter[] = [];

    for (const entry of parsed) {
      if (
        entry === null ||
        typeof entry !== 'object' ||
        Array.isArray(entry)
      ) {
        return [];
      }

      const { field, values, exclude } = entry as Record<string, unknown>;

      if (
        typeof field !== 'string' ||
        field.length === 0 ||
        !Array.isArray(values) ||
        !values.every(isQuickFilterValue) ||
        typeof exclude !== 'boolean'
      ) {
        return [];
      }

      filters.push({
        field: {
          field,
          agg: 'NONE',
          discrete: true,
          date: null,
          tableCalc: null,
          alias: null,
        },
        kind: 'categorical',
        context: false,
        values,
        exclude,
        show: false,
      });
    }

    return filters;
  } catch {
    return [];
  }
}

function coerceParameterValue(
  parameter: Parameter,
  value: string,
): ParameterValue | undefined {
  if (parameter.type === 'integer' || parameter.type === 'real') {
    const coerced = Number(value);
    return Number.isNaN(coerced) ? undefined : coerced;
  }

  if (parameter.type === 'boolean') {
    return value === 'true';
  }

  return value;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (error !== null && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) {
      return message;
    }
  }

  if (typeof error === 'string' && error) {
    return error;
  }

  return 'Unable to load the workbook.';
}

function showErrorToast(context: unknown, message: string): void {
  if (typeof context === 'function') {
    (context as ToastCallback)(message, 'error');
    return;
  }

  if (context === null || typeof context !== 'object') return;

  const api = context as Record<string, unknown>;
  const notificationMethods = [
    'toast',
    'notify',
    'show',
    'showToast',
    'push',
    'addToast',
  ];

  for (const method of notificationMethods) {
    const callback = api[method];
    if (typeof callback === 'function') {
      (callback as ToastCallback).call(context, message, 'error');
      return;
    }
  }

  const errorCallback = api.error;
  if (typeof errorCallback === 'function') {
    (errorCallback as (text: string) => void).call(context, message);
  }
}

interface CanvasErrorBoundaryProps {
  children: ReactNode;
  onError: (message: string) => void;
}

interface CanvasErrorBoundaryState {
  hasError: boolean;
}

class CanvasErrorBoundary extends Component<
  CanvasErrorBoundaryProps,
  CanvasErrorBoundaryState
> {
  state: CanvasErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    this.props.onError(errorMessage(error));
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="srv-render-error" role="alert">
          This view could not be drawn
        </div>
      );
    }

    return this.props.children;
  }
}

interface CredentialsHostBoundaryProps {
  children: ReactNode;
}

interface CredentialsHostBoundaryState {
  hasError: boolean;
}

// Keep the render surface available in embedding environments where credential
// registration is unavailable. Normally the host mounts unchanged and owns
// credential prompting and query retries for the complete render surface.
class CredentialsHostBoundary extends Component<
  CredentialsHostBoundaryProps,
  CredentialsHostBoundaryState
> {
  state: CredentialsHostBoundaryState = { hasError: false };

  static getDerivedStateFromError(): CredentialsHostBoundaryState {
    return { hasError: true };
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return this.props.children;
    }

    return <CredentialsHost>{this.props.children}</CredentialsHost>;
  }
}

export function RenderPage({
  workbookId,
  view,
  live = false,
  filters,
  parameters,
  device,
}: RenderPageProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toastContext = useToast();
  const toastContextRef = useRef<unknown>(toastContext);
  const [content, setContent] = useState<Workbook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const extraFilters = useMemo(() => parseQuickFilters(filters), [filters]);

  useEffect(() => {
    toastContextRef.current = toastContext;
  }, [toastContext]);

  useEffect(() => {
    let cancelled = false;

    // Set the override before mounting any Canvas so every editor query carries
    // the server workbook ID instead of relying on editor URL parameters.
    setServerWorkbookId(workbookId);
    setContent(null);
    setError(null);
    setRenderError(null);
    setReady(false);

    async function loadWorkbook(): Promise<void> {
      try {
        const workbook = normalizeWorkbook(
          await serverApi.getContent(workbookId),
        );

        if (cancelled) return;

        useStore.getState().setWorkbook(workbook);

        for (const [name, value] of Object.entries(parameters ?? {})) {
          const parameter = workbook.parameters.find(
            (candidate) => candidate.name === name,
          );
          if (parameter === undefined) continue;

          const coerced = coerceParameterValue(parameter, value);
          if (coerced === undefined) continue;

          useStore.getState().setParameterValue(name, coerced);
        }

        useStore.setState({ activeTab: view });

        const viewExists = Boolean(
          workbook.sheets[view] || workbook.dashboards[view],
        );

        if (!viewExists) {
          const message = `View "${view}" was not found in this workbook.`;
          setContent(workbook);
          setError(message);
          setReady(true);
          showErrorToast(toastContextRef.current, message);
          return;
        }

        setContent(workbook);
      } catch (cause: unknown) {
        if (cancelled) return;

        const message = errorMessage(cause);
        setContent(null);
        setError(message);
        setReady(true);
        showErrorToast(toastContextRef.current, message);
      }
    }

    void loadWorkbook();

    return () => {
      cancelled = true;
      setServerWorkbookId(null);
    };
  }, [workbookId, view, parameters]);

  useEffect(() => {
    if (content === null || error !== null || ready) return;

    const root = rootRef.current;
    if (root === null) {
      setReady(true);
      return;
    }

    let disposed = false;

    const canvasIsSettled = (): boolean =>
      root.querySelector('[data-testid="canvas-loading"]') === null &&
      root.querySelector('[data-testid="canvas-empty"]') === null;

    const checkReady = (): void => {
      if (!disposed && canvasIsSettled()) {
        setReady(true);
      }
    };

    const pollId = window.setInterval(checkReady, READY_POLL_INTERVAL_MS);
    const timeoutId = window.setTimeout(() => {
      if (!disposed) setReady(true);
    }, READY_TIMEOUT_MS);

    checkReady();

    return () => {
      disposed = true;
      window.clearInterval(pollId);
      window.clearTimeout(timeoutId);
    };
  }, [content, error, ready]);

  const sheet = content?.sheets[view];
  const dashboard = content?.dashboards[view];

  const handleRenderError = (message: string): void => {
    setRenderError(message);
    setReady(true);
  };

  return (
    <CredentialsHostBoundary>
      <div
        ref={rootRef}
        className={`srv-render-root${live ? ' srv-render-live' : ''}`}
        data-testid="render-root"
        data-render-ready={ready ? 'true' : undefined}
        data-render-error={error ?? renderError ?? undefined}
        aria-busy={!ready}
      >
        {!live && <h1 className="srv-render-title">{view}</h1>}

        {error !== null ? (
          <div className="srv-render-error" role="alert">
            {error}
          </div>
        ) : content === null ? (
          <div className="srv-render-loading" role="status">
            Loading workbook…
          </div>
        ) : (
          <CanvasErrorBoundary
            key={`${workbookId}:${view}`}
            onError={handleRenderError}
          >
            {sheet ? (
              <div className="srv-render-sheet">
                <Canvas sheetName={view} extraFilters={extraFilters} markCommands />
              </div>
            ) : dashboard ? (
              <DashboardView name={view} chrome={false} device={device} markCommands />
            ) : null}
          </CanvasErrorBoundary>
        )}
      </div>
    </CredentialsHostBoundary>
  );
}
