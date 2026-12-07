// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useRef, useState } from 'react';
import { BadgeCheck, Database, Star } from 'lucide-react';
import { serverApi } from '../serverApi';
import { navigate, routeHref } from '../router';
import { formatDateTime } from '../format';
import { useSession } from '../session';
import { ItemActions } from '../components/ItemActions';
import { AddToCollectionDialog } from './CollectionsPage';
import { DescriptionDialog, TagChips } from './TagEditorDialog';
import { useToast } from '../components/Toast';
import type { DatasourceDetail, DatasourceUsage } from '../types';
import type { ExtractRun, JobRun } from '../jobsTypes';
import {
  EditConnectionDialog,
  ExtractScheduleDialog,
  ExtractSchedulesDialog,
  RefreshExtractsDialog,
  TagsDialog,
} from './DatasourceDialogs';
import '../styles/datasource.css';
import '../styles/jobs.css';

export interface DatasourcePageProps {
  datasourceId: number;
}

const DATASOURCE_NOT_FOUND =
  'Data source not found or you do not have access to it.';
const MAX_EXTRACT_RUNS = 5;

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim().length > 0) {
      return message;
    }
  }

  return fallback;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return false;
  }

  return (error as { status?: unknown }).status === 404;
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return formatDateTime(date);
}

function formatOptionalNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : String(value);
}

function extractRunTimestamp(run: ExtractRun): number {
  const value = run.started ?? run.finished;
  if (value === null) return 0;

  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function extractStatusClassName(status: string): string {
  const normalized = status
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

  return `srv-job-status srv-job-status-${normalized || 'unknown'}`;
}

export function DatasourcePage({ datasourceId }: DatasourcePageProps) {
  const { me } = useSession();
  const { show: showToast } = useToast();
  const certificationNoteId = useId();
  const extractPanelId = useId();
  const lastLoggedIdRef = useRef<number | null>(null);

  const [datasource, setDatasource] = useState<DatasourceDetail | null>(null);
  const [usage, setUsage] = useState<DatasourceUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [certificationNote, setCertificationNote] = useState('');
  const [certifying, setCertifying] = useState(false);

  const [extractRuns, setExtractRuns] = useState<ExtractRun[]>([]);
  const [extractRunsLoaded, setExtractRunsLoaded] = useState(false);
  const [pendingRefresh, setPendingRefresh] = useState<{
    id: number;
    mode: 'full' | 'incremental';
    status: string;
    queuedAt: number;
  } | null>(null);
  const [dialog, setDialog] = useState<
    'schedule' | 'refresh' | 'schedules' | 'tags' | 'connection' | 'description' | 'collection' | null
  >(null);

  useEffect(() => {
    let active = true;

    setLoading(true);
    setLoadError(null);

    async function load(): Promise<void> {
      try {
        const [nextDatasource, nextUsage] = await Promise.all([
          serverApi.getDatasource(datasourceId),
          serverApi.datasourceUsage(datasourceId),
        ]);

        if (!active) return;
        setDatasource(nextDatasource);
        setUsage(nextUsage);
      } catch (error: unknown) {
        if (!active) return;

        setDatasource(null);
        setUsage(null);
        setLoadError(
          isNotFoundError(error)
            ? DATASOURCE_NOT_FOUND
            : errorMessage(error, 'Unable to load data source.'),
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, [datasourceId, reloadVersion]);

  useEffect(() => {
    if (lastLoggedIdRef.current === datasourceId) return;
    lastLoggedIdRef.current = datasourceId;

    try {
      void Promise.resolve(
        serverApi.logView('datasource', datasourceId),
      ).catch(() => undefined);
    } catch {
      // View logging is best-effort and must not prevent the page from loading.
    }
  }, [datasourceId]);

  useEffect(() => {
    setCertificationNote('');
  }, [datasourceId]);

  useEffect(() => {
    let active = true;

    setExtractRuns([]);
    setExtractRunsLoaded(false);

    async function loadExtractRuns(): Promise<void> {
      try {
        if (typeof serverApi.extractRuns !== 'function') {
          return;
        }

        const runs = await serverApi.extractRuns(datasourceId);
        if (!active) return;

        setExtractRuns(Array.isArray(runs) ? runs : []);
      } catch {
        // Extract history is optional and must never prevent the page rendering.
        if (active) {
          setExtractRuns([]);
        }
      } finally {
        if (active) {
          setExtractRunsLoaded(true);
        }
      }
    }

    void loadExtractRuns();

    return () => {
      active = false;
    };
  }, [datasourceId]);

  useEffect(() => {
    setDialog(null);
    setPendingRefresh(null);
  }, [datasourceId]);

  // Follow the queued job: its status changes the Pending row; when it ends the run table is reloaded.
  const pendingId = pendingRefresh?.id ?? null;
  useEffect(() => {
    if (pendingId === null) return undefined;
    let active = true;
    const timer = window.setInterval(() => {
      Promise.resolve()
        .then(() => serverApi.getJob(pendingId))
        .then(async (job) => {
          if (!active) return;
          setPendingRefresh((current) =>
            current !== null && current.id === pendingId ? { ...current, status: job.status } : current,
          );
          if (['succeeded', 'failed', 'cancelled'].includes(job.status)) {
            window.clearInterval(timer);
            const runs = await serverApi.extractRuns(datasourceId);
            if (!active) return;
            if (Array.isArray(runs)) setExtractRuns(runs);
            setExtractRunsLoaded(true);
            setPendingRefresh(null);
            reload();
          }
        })
        .catch(() => undefined);
    }, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingId, datasourceId]);

  function reload(): void {
    setReloadVersion((version) => version + 1);
  }

  async function toggleFavorite(): Promise<void> {
    if (datasource === null || favoriteBusy) return;

    const nextFavorite = !datasource.favorite;
    setFavoriteBusy(true);

    try {
      if (nextFavorite) {
        await serverApi.addFavorite('datasource', datasourceId);
      } else {
        await serverApi.removeFavorite('datasource', datasourceId);
      }

      setDatasource((current) =>
        current === null || current.id !== datasourceId
          ? current
          : { ...current, favorite: nextFavorite },
      );
    } catch (error: unknown) {
      showToast(errorMessage(error, 'Unable to update favourites.'), 'error');
    } finally {
      setFavoriteBusy(false);
    }
  }

  async function toggleCertification(): Promise<void> {
    if (datasource === null || certifying) return;

    const nextCertified = !datasource.certified;
    const trimmedNote = certificationNote.trim();
    const note =
      nextCertified && trimmedNote.length > 0 ? trimmedNote : undefined;

    setCertifying(true);

    try {
      await serverApi.certify(datasourceId, nextCertified, note);
      setCertificationNote('');
      showToast(
        nextCertified
          ? 'Data source certified.'
          : 'Certification removed.',
        'success',
      );
      reload();
    } catch (error: unknown) {
      showToast(
        errorMessage(error, 'Unable to update certification.'),
        'error',
      );
    } finally {
      setCertifying(false);
    }
  }

  // A refresh that was just queued: shown as a Pending row (and a banner) until a worker has run it.
  function trackRefresh(job: JobRun, mode: 'full' | 'incremental'): void {
    setPendingRefresh({ id: job.id, mode, status: job.status ?? 'queued', queuedAt: Date.now() });
  }

  if (loading) {
    return (
      <div className="srv-datasource-page">
        <div className="srv-datasource-state" role="status">
          Loading data source…
        </div>
      </div>
    );
  }

  if (loadError !== null || datasource === null) {
    return (
      <div className="srv-datasource-page">
        <div className="srv-datasource-state srv-datasource-state-error">
          <Database size={30} aria-hidden="true" />
          <p role="alert">
            {loadError ?? 'Unable to load data source.'}
          </p>
          <a
            className="srv-datasource-back-link"
            href={routeHref('explore')}
          >
            Back to Explore
          </a>
        </div>
      </div>
    );
  }

  const visibleWorkbooks = usage?.workbooks ?? [];
  const hiddenWorkbooks = usage?.hidden ?? 0;
  const favoriteLabel = datasource.favorite
    ? 'Remove from favorites'
    : 'Add to favorites';
  const canScheduleExtract = datasource.capabilities.includes('Write');
  const extract = datasource.extract;
  const latestExtractRuns = [...extractRuns]
    .sort((left, right) => extractRunTimestamp(right) - extractRunTimestamp(left))
    .slice(0, MAX_EXTRACT_RUNS);

  return (
    <div className="srv-datasource-page">
      <header className="srv-datasource-header">
        <div className="srv-datasource-header-top">
          <div className="srv-datasource-heading">
            <span className="srv-datasource-icon" aria-hidden="true">
              <Database size={28} strokeWidth={1.7} />
            </span>
            <div className="srv-datasource-title-block">
              <span className="srv-datasource-type">Data source</span>
              <h1
                className="srv-datasource-title"
                data-testid="datasource-title"
              >
                {datasource.name}
              </h1>
              <a
                className="srv-datasource-project-path"
                href={routeHref('explore', {
                  projectId: datasource.projectId,
                })}
              >
                {datasource.projectPath}
              </a>
            </div>
          </div>

          <div className="srv-datasource-header-actions">
            <button
              type="button"
              className="srv-datasource-favorite"
              data-testid="fav-toggle"
              aria-label={favoriteLabel}
              aria-pressed={datasource.favorite}
              title={favoriteLabel}
              disabled={favoriteBusy}
              onClick={() => {
                void toggleFavorite();
              }}
            >
              <Star
                size={21}
                strokeWidth={1.8}
                fill={datasource.favorite ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
            </button>

            <ItemActions
              kind="datasources"
              item={{
                id: datasource.id,
                name: datasource.name,
                projectId: datasource.projectId,
                ownerId: datasource.ownerId,
                capabilities: datasource.capabilities,
              }}
              isAdmin={me?.isAdmin ?? false}
              extraActions={[
                { key: 'collection', label: 'Add to Collection…', onSelect: () => setDialog('collection') },
                ...(canScheduleExtract
                  ? [
                      { key: 'refresh', label: 'Refresh Extracts…', onSelect: () => setDialog('refresh') },
                      { key: 'schedules', label: 'Extract Refresh Schedules…', onSelect: () => setDialog('schedules') },
                      { key: 'tags', label: 'Tags…', onSelect: () => setDialog('tags') },
                      { key: 'description', label: 'Edit Description…', onSelect: () => setDialog('description') },
                      { key: 'connection', label: 'Edit Connection…', onSelect: () => setDialog('connection') },
                    ]
                  : []),
              ]}
              onChanged={reload}
              onDeleted={() => navigate('/explore')}
            />
          </div>
        </div>

        <TagChips tags={(datasource as { tags?: string[] }).tags ?? []} testId="datasource-tags" />

        <div
          className="srv-datasource-meta"
          aria-label="Data source information"
        >
          <span>
            <span className="srv-datasource-meta-label">Owner</span>{' '}
            {datasource.ownerName}
          </span>
          <span>
            <span className="srv-datasource-meta-label">Connection type</span>{' '}
            {datasource.connectionType}
          </span>
          <span>
            Updated{' '}
            <time dateTime={datasource.updatedAt}>
              {formatUpdatedAt(datasource.updatedAt)}
            </time>
          </span>
          {extract?.enabled && (
            <span data-testid="extract-freshness">
              {extract.lastRefreshed === null ? (
                'Extract not refreshed yet'
              ) : (
                <>
                  Extract refreshed{' '}
                  <time dateTime={extract.lastRefreshed}>
                    {formatUpdatedAt(extract.lastRefreshed)}
                  </time>{' '}
                  ({formatOptionalNumber(extract.rows)} rows)
                </>
              )}
              {extract.status === 'failed' && (
                <>
                  {' '}
                  <span className="srv-status-failed">
                    Last refresh failed
                  </span>
                </>
              )}
            </span>
          )}
          <span title={`Current revision ${datasource.currentRevision}`}>
            <span className="srv-datasource-meta-label">Revisions</span>{' '}
            {datasource.revisions}
          </span>
        </div>
      </header>

      {datasource.description.trim().length > 0 && (
        <p className="srv-datasource-description">
          {datasource.description}
        </p>
      )}

      <div className="srv-datasource-panels">
        <section
          className={`srv-datasource-panel srv-datasource-certification${
            datasource.certified ? ' srv-datasource-is-certified' : ''
          }`}
          aria-labelledby={`${certificationNoteId}-certification-title`}
        >
          <div className="srv-datasource-panel-heading">
            <h2 id={`${certificationNoteId}-certification-title`}>
              Certification
            </h2>
            {datasource.certified && (
              <span className="srv-datasource-certified-badge">
                <BadgeCheck size={18} aria-hidden="true" />
                Certified
              </span>
            )}
          </div>

          {datasource.certified ? (
            datasource.certificationNote.trim().length > 0 && (
              <p
                className="srv-datasource-certification-note"
                data-testid="certification-note"
              >
                {datasource.certificationNote}
              </p>
            )
          ) : (
            <div className="srv-datasource-certify-form">
              <label htmlFor={certificationNoteId}>
                Certification note <span>(optional)</span>
              </label>
              <input
                id={certificationNoteId}
                data-testid="certification-note-input"
                type="text"
                value={certificationNote}
                placeholder="Add a short note"
                disabled={certifying}
                onChange={(event) =>
                  setCertificationNote(event.target.value)
                }
              />
            </div>
          )}

          <button
            type="button"
            className="srv-button srv-button-secondary srv-datasource-certify-toggle"
            data-testid="certify-toggle"
            disabled={certifying}
            aria-busy={certifying}
            onClick={() => {
              void toggleCertification();
            }}
          >
            {datasource.certified ? 'Remove certification' : 'Certify'}
          </button>
        </section>

        <section
          className="srv-datasource-panel srv-datasource-extract"
          data-testid="extract-panel"
          aria-labelledby={`${extractPanelId}-title`}
        >
          <div className="srv-datasource-panel-heading">
            <h2 id={`${extractPanelId}-title`}>Extract refresh</h2>
            {canScheduleExtract && (
              <button
                type="button"
                className="srv-button srv-button-secondary"
                data-testid="extract-schedule"
                onClick={() => setDialog('schedule')}
              >
                Schedule refresh
              </button>
            )}
          </div>

          {pendingRefresh !== null && (
            <p className="srv-datasource-extract-pending" role="status" data-testid="extract-pending-banner">
              Extract refresh {pendingRefresh.status === 'running' ? 'running' : 'queued'} (
              {pendingRefresh.mode === 'incremental' ? 'incremental' : 'full'}). It appears in the table below when a
              worker has finished it.
            </p>
          )}

          <div className="srv-datasource-extract-table-wrap srv-jobs-table-wrap">
            <table
              className="srv-datasource-extract-table srv-jobs-table"
              data-testid="extract-runs-table"
              aria-label="Latest extract refresh runs"
            >
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Mode</th>
                  <th scope="col">Status</th>
                  <th scope="col">Rows</th>
                  <th scope="col">Rows added</th>
                  <th scope="col">Seconds</th>
                  <th scope="col">Error</th>
                </tr>
              </thead>
              <tbody>
                {pendingRefresh !== null && (
                  <tr data-testid="extract-pending-row">
                    <td>
                      <time dateTime={new Date(pendingRefresh.queuedAt).toISOString()}>
                        {formatDateTime(pendingRefresh.queuedAt)}
                      </time>
                    </td>
                    <td>{pendingRefresh.mode}</td>
                    <td>
                      <span className={extractStatusClassName(pendingRefresh.status === 'running' ? 'running' : 'pending')}>
                        {pendingRefresh.status === 'running' ? 'running' : 'pending'}
                      </span>
                    </td>
                    <td colSpan={4} className="srv-datasource-extract-empty">
                      Waiting for a worker…
                    </td>
                  </tr>
                )}
                {latestExtractRuns.length > 0 ? (
                  latestExtractRuns.map((run, index) => {
                    const timeValue = run.started ?? run.finished;
                    const error =
                      run.error !== null && run.error.trim().length > 0
                        ? run.error
                        : '—';

                    return (
                      <tr
                        key={`${timeValue ?? 'extract-run'}-${index}`}
                        data-testid={`extract-run-${index}`}
                      >
                        <td>
                          {timeValue !== null ? (
                            <time dateTime={timeValue}>
                              {formatUpdatedAt(timeValue)}
                            </time>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>{run.mode}</td>
                        <td>
                          <span className={extractStatusClassName(run.status)}>
                            {run.status}
                          </span>
                        </td>
                        <td>{formatOptionalNumber(run.rows)}</td>
                        <td>{formatOptionalNumber(run.rowsAdded)}</td>
                        <td>{formatOptionalNumber(run.seconds)}</td>
                        <td
                          className="srv-datasource-extract-error-cell"
                          title={run.error ?? undefined}
                        >
                          {error}
                        </td>
                      </tr>
                    );
                  })
                ) : pendingRefresh !== null ? null : (
                  <tr>
                    <td
                      colSpan={7}
                      className="srv-datasource-extract-empty"
                    >
                      {extractRunsLoaded
                        ? 'No extract refreshes have run yet.'
                        : 'Loading extract refreshes…'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section
          className="srv-datasource-panel srv-datasource-usage"
          data-testid="used-by"
          aria-labelledby={`${certificationNoteId}-usage-title`}
        >
          <div className="srv-datasource-usage-heading">
            <h2 id={`${certificationNoteId}-usage-title`}>
              Used by {visibleWorkbooks.length} workbooks
            </h2>
            {hiddenWorkbooks > 0 && (
              <span
                className="srv-datasource-hidden-count"
                data-testid="hidden-count"
              >
                ({hiddenWorkbooks} more you cannot see)
              </span>
            )}
          </div>

          {visibleWorkbooks.length > 0 ? (
            <ul className="srv-datasource-workbook-list">
              {visibleWorkbooks.map((workbook) => (
                <li key={workbook.id}>
                  <a href={routeHref('workbook', { id: workbook.id })}>
                    {workbook.name}
                  </a>
                  <span className="srv-datasource-workbook-project">
                    {workbook.projectPath}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="srv-datasource-usage-empty">
              No visible workbooks use this data source.
            </p>
          )}
        </section>
      </div>

      {dialog === 'schedule' && (
        <ExtractScheduleDialog datasourceId={datasourceId} onClose={() => setDialog(null)} />
      )}
      {dialog === 'refresh' && (
        <RefreshExtractsDialog
          datasourceId={datasourceId}
          onClose={() => setDialog(null)}
          onQueued={trackRefresh}
        />
      )}
      {dialog === 'schedules' && (
        <ExtractSchedulesDialog datasourceId={datasourceId} onClose={() => setDialog(null)} />
      )}
      {dialog === 'tags' && (
        <TagsDialog
          datasourceId={datasourceId}
          tags={(datasource as { tags?: string[] }).tags ?? []}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      )}
      {dialog === 'collection' && (
        <AddToCollectionDialog itemType="datasource" itemId={datasourceId} itemName={datasource.name} onClose={() => setDialog(null)} />
      )}
      {dialog === 'description' && (
        <DescriptionDialog
          description={datasource.description}
          save={(next) => serverApi.patchDatasource(datasourceId, { description: next })}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      )}
      {dialog === 'connection' && (
        <EditConnectionDialog datasourceId={datasourceId} onClose={() => setDialog(null)} onSaved={reload} />
      )}
    </div>
  );
}
