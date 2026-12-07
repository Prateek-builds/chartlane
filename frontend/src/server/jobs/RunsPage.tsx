// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { serverApi } from '../serverApi';
import type { JobRun, JobStatus } from '../jobsTypes';
import { useToast } from '../components/Toast';
import '../styles/jobs.css';

type StatusFilter = 'all' | JobStatus;

const STATUS_OPTIONS: ReadonlyArray<{
  value: StatusFilter;
  label: string;
}> = [
  { value: 'all', label: 'All' },
  { value: 'queued', label: 'Queued' },
  { value: 'running', label: 'Running' },
  { value: 'succeeded', label: 'Succeeded' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
];

function isStatusFilter(value: string): value is StatusFilter {
  return STATUS_OPTIONS.some((option) => option.value === value);
}

function formatTimestamp(value: string | null): string {
  if (value === null) {
    return '—';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

function formatDuration(seconds: number | null): string {
  return seconds === null ? '—' : `${seconds}s`;
}

function formatResult(result: Record<string, unknown>): string {
  return JSON.stringify(result, null, 2) ?? '{}';
}

function hasMissedDeadline(run: JobRun): boolean {
  return Boolean(run.result?.missedDeadline);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
  }

  return 'An unexpected error occurred.';
}

export function RunsPage() {
  const toast = useToast();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [runs, setRuns] = useState<JobRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const requestVersion = useRef(0);

  const loadRuns = useCallback(
    async (filter: StatusFilter) => {
      const version = ++requestVersion.current;

      try {
        const items = await serverApi.jobs({
          status: filter === 'all' ? undefined : filter,
          limit: 100,
        });

        if (version === requestVersion.current) {
          setRuns(items);
          setLoading(false);
        }
      } catch (error) {
        if (version === requestVersion.current) {
          toast.show(errorMessage(error), 'error');
          setLoading(false);
        }
      }
    },
    [toast],
  );

  useEffect(() => {
    setLoading(true);
    setRuns([]);
    void loadRuns(status);

    const interval = setInterval(() => {
      void loadRuns(status);
    }, 10000);

    return () => {
      clearInterval(interval);
      requestVersion.current += 1;
    };
  }, [loadRuns, status]);

  function toggleDetails(id: number) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleCancel(id: number) {
    setCancellingId(id);

    try {
      await serverApi.cancelJob(id);
      toast.show('Job cancelled', 'success');
      await loadRuns(status);
    } catch (error) {
      toast.show(errorMessage(error), 'error');
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <section className="srv-jobs-page" aria-labelledby="srv-runs-title">
      <header className="srv-jobs-header">
        <div>
          <h1 id="srv-runs-title">Job runs</h1>
          <p className="srv-jobs-subtitle">
            Recent server job activity, refreshed every 10 seconds.
          </p>
        </div>

        <div className="srv-jobs-toolbar">
          <label htmlFor="srv-run-filter-status">Status</label>
          <select
            id="srv-run-filter-status"
            data-testid="run-filter-status"
            value={status}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (isStatusFilter(value)) {
                setStatus(value);
              }
            }}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="srv-jobs-table-panel">
        <div className="srv-jobs-table-scroll">
          <table className="srv-runs-table" data-testid="runs-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Kind</th>
                <th scope="col">Status</th>
                <th scope="col">Attempts</th>
                <th scope="col">Duration</th>
                <th scope="col">Deadline</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && runs.length === 0 && (
                <tr>
                  <td colSpan={7} className="srv-jobs-empty">
                    Loading job runs…
                  </td>
                </tr>
              )}

              {!loading && runs.length === 0 && (
                <tr>
                  <td colSpan={7} className="srv-jobs-empty">
                    No job runs found.
                  </td>
                </tr>
              )}

              {runs.map((run) => {
                const expanded = expandedIds.has(run.id);
                const detailId = `srv-run-detail-${run.id}`;

                return (
                  <Fragment key={run.id}>
                    <tr
                      className="srv-run-row"
                      data-testid={`run-row-${run.id}`}
                    >
                      <td>
                        <time dateTime={run.runAt} title={run.runAt}>
                          {formatTimestamp(run.runAt)}
                        </time>
                      </td>
                      <td className="srv-run-kind">{run.kind}</td>
                      <td>
                        <span
                          className={`srv-status-chip srv-status-chip-${run.status}`}
                        >
                          {run.status}
                        </span>
                      </td>
                      <td>{run.attempts}</td>
                      <td>
                        {run.seconds === null ? (
                          '—'
                        ) : (
                          <span title={`${run.seconds} seconds`}>
                            {formatDuration(run.seconds)}
                          </span>
                        )}
                      </td>
                      <td className="srv-run-deadline">
                        {run.deadline !== null && (
                          <time
                            dateTime={run.deadline}
                            title={run.deadline}
                          >
                            {formatTimestamp(run.deadline)}
                          </time>
                        )}
                        {run.deadline === null && !hasMissedDeadline(run) && (
                          <span className="srv-muted">—</span>
                        )}
                        {hasMissedDeadline(run) && (
                          <div className="srv-run-deadline-note">
                            missed deadline
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="srv-run-actions">
                          <button
                            type="button"
                            className="srv-link-button srv-run-details-toggle"
                            aria-expanded={expanded}
                            aria-controls={detailId}
                            onClick={() => toggleDetails(run.id)}
                          >
                            {expanded ? 'Hide details' : 'Details'}
                          </button>
                          {run.status === 'queued' && (
                            <button
                              type="button"
                              className="srv-secondary-button srv-run-cancel"
                              data-testid={`run-cancel-${run.id}`}
                              disabled={cancellingId !== null}
                              onClick={() => {
                                void handleCancel(run.id);
                              }}
                            >
                              {cancellingId === run.id
                                ? 'Cancelling…'
                                : 'Cancel'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {expanded && (
                      <tr className="srv-run-detail-row">
                        <td colSpan={7}>
                          <div
                            id={detailId}
                            className="srv-run-detail"
                            role="region"
                            aria-label={`Details for job ${run.id}`}
                          >
                            {run.error !== null && (
                              <div className="srv-run-error">
                                <h2>Error</h2>
                                <p>{run.error}</p>
                              </div>
                            )}

                            {run.result !== null && (
                              <div className="srv-run-result">
                                <h2>Result</h2>
                                <pre>{formatResult(run.result)}</pre>
                              </div>
                            )}

                            {run.error === null && run.result === null && (
                              <p className="srv-muted">
                                No additional details.
                              </p>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
