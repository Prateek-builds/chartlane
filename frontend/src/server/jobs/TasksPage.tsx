// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import type { TaskKind, TaskRow } from '../jobsTypes';
import { routeHref } from '../router';
import { serverApi } from '../serverApi';
import '../styles/jobs.css';
import { TaskEditDialog } from './TaskEditDialog';

export interface TasksPageProps {
  mine?: boolean;
}

type KindFilter = 'all' | TaskKind;

const KIND_LABELS: Record<TaskKind, string> = {
  extract_refresh: 'Extract refresh',
  subscription: 'Subscription',
  data_alert: 'Alert',
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || 'Request failed';
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) {
      return message;
    }
  }

  return 'Request failed';
}

function paramText(
  params: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = params[key];

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) {
        return trimmed;
      }
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    } else if (typeof value === 'boolean') {
      return String(value);
    }
  }

  return null;
}

function describeTask(task: TaskRow): string {
  if (task.kind === 'subscription') {
    const view = paramText(task.params, ['view', 'viewName']);
    const formatValue = paramText(task.params, ['format']);
    const format = formatValue?.toUpperCase() ?? null;

    if (view && format) {
      return `${view} as ${format}`;
    }
    if (view) {
      return view;
    }
    if (format) {
      return `Delivery as ${format}`;
    }
    return 'Subscription';
  }

  if (task.kind === 'data_alert') {
    const expression = paramText(task.params, ['expression', 'condition']);
    if (expression) {
      return expression;
    }

    const measure = paramText(task.params, ['measure', 'metric']);
    const operator = paramText(task.params, ['op', 'operator']);
    const threshold = paramText(task.params, ['threshold', 'value']);

    if (measure && operator && threshold !== null) {
      return `${measure} ${operator} ${threshold}`;
    }
    return 'Alert';
  }

  const mode = paramText(task.params, ['mode'])?.toLowerCase();
  const incremental =
    mode === 'incremental' ||
    mode === 'incremental_refresh' ||
    task.params.incremental === true;

  if (incremental) {
    const key = paramText(task.params, [
      'key',
      'incrementalKey',
      'incremental_key',
      'incrementalColumn',
      'column',
      'field',
    ]);
    return key ? `Incremental by ${key}` : 'Incremental refresh';
  }

  return 'Full refresh';
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseKindFilter(value: string): KindFilter {
  if (
    value === 'extract_refresh' ||
    value === 'subscription' ||
    value === 'data_alert'
  ) {
    return value;
  }
  return 'all';
}

function statusClass(status: string | null): string {
  const normalized = (status || 'none')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  return normalized || 'none';
}

export function TasksPage({ mine }: TasksPageProps) {
  const isMine = mine === true;
  const { show } = useToast();
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<TaskRow | null>(null);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const rows = await serverApi.tasks({ mine });
        if (!cancelled) {
          setTasks(rows);
        }
      } catch (error) {
        if (!cancelled) {
          setTasks([]);
          show(errorMessage(error), 'error');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [mine, reloadVersion, show]);

  function setTaskBusy(id: number, busy: boolean): void {
    setBusyIds((current) => {
      const next = new Set(current);
      if (busy) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  async function handleEnabledChange(
    task: TaskRow,
    enabled: boolean,
  ): Promise<void> {
    if (busyIds.has(task.id)) {
      return;
    }

    setTaskBusy(task.id, true);
    try {
      await serverApi.updateTask(task.id, { enabled });
      setTasks((current) =>
        current.map((row) =>
          row.id === task.id ? { ...row, enabled } : row,
        ),
      );
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setTaskBusy(task.id, false);
    }
  }

  async function handleRun(task: TaskRow): Promise<void> {
    if (busyIds.has(task.id)) {
      return;
    }

    setTaskBusy(task.id, true);
    try {
      await serverApi.runTask(task.id);
      setTasks((current) =>
        current.map((row) =>
          row.id === task.id ? { ...row, lastStatus: 'queued' } : row,
        ),
      );
      show('Queued', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setTaskBusy(task.id, false);
    }
  }

  async function confirmDelete(): Promise<void> {
    const task = pendingDelete;
    if (task === null || busyIds.has(task.id)) {
      return;
    }

    setPendingDelete(null);
    setTaskBusy(task.id, true);
    try {
      await serverApi.deleteTask(task.id);
      setTasks((current) => current.filter((row) => row.id !== task.id));
      show('Task deleted', 'success');
    } catch (error) {
      show(errorMessage(error), 'error');
    } finally {
      setTaskBusy(task.id, false);
    }
  }

  const visibleTasks =
    kindFilter === 'all'
      ? tasks
      : tasks.filter((task) => task.kind === kindFilter);
  const columnCount = isMine ? 8 : 9;

  return (
    <section className="srv-page srv-jobs-page" aria-labelledby="tasks-title">
      <header className="srv-page-header srv-jobs-header">
        <h1 id="tasks-title" className="srv-page-title">
          {isMine ? 'My subscriptions and alerts' : 'Tasks'}
        </h1>

        <div className="srv-jobs-toolbar">
          <label className="srv-jobs-filter-label" htmlFor="task-kind-filter">
            Kind
          </label>
          <select
            id="task-kind-filter"
            className="srv-select srv-jobs-filter"
            aria-label="Kind"
            data-testid="task-filter-kind"
            value={kindFilter}
            onChange={(event) => {
              setKindFilter(parseKindFilter(event.target.value));
            }}
          >
            <option value="all">All kinds</option>
            <option value="extract_refresh">Extract refresh</option>
            <option value="subscription">Subscription</option>
            <option value="data_alert">Alert</option>
          </select>
        </div>
      </header>

      <div className="srv-table-wrap srv-jobs-table-wrap">
        <table
          className="srv-table srv-jobs-table"
          data-testid="tasks-table"
          aria-busy={loading}
        >
          <thead>
            <tr>
              <th scope="col">Kind</th>
              <th scope="col">Target</th>
              <th scope="col">Details</th>
              <th scope="col">Schedule</th>
              {!isMine && <th scope="col">Owner</th>}
              <th scope="col">Last status</th>
              <th scope="col">Next run</th>
              <th scope="col">Enabled</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className="srv-jobs-empty" colSpan={columnCount}>
                  <span role="status">Loading tasks…</span>
                </td>
              </tr>
            ) : visibleTasks.length === 0 ? (
              <tr>
                <td className="srv-jobs-empty" colSpan={columnCount}>
                  {kindFilter === 'all'
                    ? 'No tasks found.'
                    : 'No tasks match the selected kind.'}
                </td>
              </tr>
            ) : (
              visibleTasks.map((task) => {
                const busy = busyIds.has(task.id);
                const description = describeTask(task);
                const targetHref =
                  task.targetType === 'workbook'
                    ? routeHref('workbook', { id: task.targetId })
                    : routeHref('datasource', { id: task.targetId });
                const lastStatus = task.lastStatus ?? 'Never run';

                return (
                  <tr key={task.id} data-testid={`task-row-${task.id}`}>
                    <td>
                      <span
                        className={`srv-task-kind srv-task-kind-${task.kind}`}
                      >
                        {KIND_LABELS[task.kind]}
                      </span>
                    </td>
                    <td>
                      <a className="srv-link srv-task-target" href={targetHref}>
                        {task.targetName}
                      </a>
                    </td>
                    <td>
                      <span className="srv-task-description" title={description}>
                        {description}
                      </span>
                    </td>
                    <td>{task.scheduleName || 'Not scheduled'}</td>
                    {!isMine && <td>{task.ownerName || '—'}</td>}
                    <td>
                      <span
                        className={`srv-status-chip srv-status-${statusClass(
                          task.lastStatus,
                        )}`}
                        data-status={task.lastStatus ?? 'none'}
                      >
                        {lastStatus}
                      </span>
                    </td>
                    <td className="srv-task-next-run">
                      {task.nextRunAt ? (
                        <time
                          dateTime={task.nextRunAt}
                          title={task.nextRunAt}
                        >
                          {formatDateTime(task.nextRunAt)}
                        </time>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <input
                        className="srv-switch"
                        type="checkbox"
                        role="switch"
                        data-testid={`task-enabled-${task.id}`}
                        checked={task.enabled}
                        disabled={busy}
                        aria-label={`${task.targetName} enabled`}
                        onChange={(event) => {
                          void handleEnabledChange(
                            task,
                            event.target.checked,
                          );
                        }}
                      />
                    </td>
                    <td>
                      <div className="srv-task-actions">
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet"
                          data-testid={`task-edit-${task.id}`}
                          disabled={busy}
                          onClick={() => setEditingTask(task)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet"
                          data-testid={`task-run-${task.id}`}
                          disabled={busy}
                          onClick={() => {
                            void handleRun(task);
                          }}
                        >
                          Run now
                        </button>
                        <button
                          type="button"
                          className="srv-btn srv-btn-quiet srv-btn-danger"
                          data-testid={`task-delete-${task.id}`}
                          disabled={busy}
                          onClick={() => setPendingDelete(task)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {pendingDelete !== null && (
        <ConfirmDialog
          title="Delete task"
          message={`Delete the ${KIND_LABELS[
            pendingDelete.kind
          ].toLowerCase()} task for “${pendingDelete.targetName}”? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={() => {
            void confirmDelete();
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {editingTask !== null && (
        <TaskEditDialog
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSaved={() => {
            setReloadVersion((current) => current + 1);
          }}
        />
      )}
    </section>
  );
}
