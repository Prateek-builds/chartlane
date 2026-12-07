// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import type {
  CreateScheduleRequest,
  SchedulePatch,
  ScheduleRow,
} from '../jobsTypes';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import '../styles/jobs.css';
import { ScheduleForm } from './ScheduleForm';

const WEEKDAY_LABELS = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;

function formatWeekdays(weekdays: number[] | null): string {
  const labels: string[] = [];
  const sortedDays = [...(weekdays ?? [])].sort((left, right) => left - right);

  for (const day of sortedDays) {
    const label = WEEKDAY_LABELS[day];
    if (label !== undefined && !labels.includes(label)) {
      labels.push(label);
    }
  }

  return labels.join(', ');
}

function scheduleSummary(schedule: ScheduleRow): string {
  if (schedule.frequency === 'hourly') {
    const interval =
      schedule.intervalHours > 0 ? schedule.intervalHours : 1;
    const frequency =
      interval === 1 ? 'Every hour' : `Every ${interval} hours`;
    const minute = String(schedule.minute).padStart(2, '0');
    return `${frequency} at :${minute}`;
  }

  if (schedule.frequency === 'daily') {
    return `Daily at ${schedule.timeOfDay} ${schedule.timezone || 'UTC'}`;
  }

  if (schedule.frequency === 'weekly') {
    const weekdays = formatWeekdays(schedule.weekdays);
    const dayClause = weekdays ? ` on ${weekdays}` : '';
    return `Weekly${dayClause} at ${schedule.timeOfDay}`;
  }

  return `Monthly on day ${schedule.dayOfMonth} at ${schedule.timeOfDay}`;
}

function deadlineSummary(deadlineUtc: string | null): string {
  const deadline = deadlineUtc?.trim() ?? '';
  return deadline ? `must finish by ${deadline} UTC` : '—';
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  return fallback;
}

export function SchedulesPage() {
  const { me } = useSession();
  const { show } = useToast();
  const isAdmin = me?.isAdmin === true;

  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [loading, setLoading] = useState(isAdmin);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formInitial, setFormInitial] = useState<ScheduleRow | undefined>(
    undefined,
  );
  const [deleting, setDeleting] = useState<ScheduleRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [togglePending, setTogglePending] = useState<Set<number>>(
    () => new Set(),
  );

  const loadSchedules = useCallback(async (): Promise<void> => {
    setLoading(true);

    try {
      const rows = await serverApi.schedules();
      setSchedules(rows);
      setLoadError(null);
    } catch (error: unknown) {
      const message = errorMessage(
        error,
        'Unable to load schedules.',
      );
      setLoadError(message);
      show(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [show]);

  useEffect(() => {
    if (isAdmin) {
      void loadSchedules();
    }
  }, [isAdmin, loadSchedules]);

  const closeForm = useCallback((): void => {
    setFormOpen(false);
    setFormInitial(undefined);
  }, []);

  const openAddForm = (): void => {
    setFormInitial(undefined);
    setFormOpen(true);
  };

  const openEditForm = (schedule: ScheduleRow): void => {
    setFormInitial(schedule);
    setFormOpen(true);
  };

  const handleSave = useCallback(
    async (body: Record<string, unknown>): Promise<void> => {
      const editing = formInitial;

      try {
        if (editing) {
          await serverApi.updateSchedule(
            editing.id,
            body as SchedulePatch,
          );
        } else {
          await serverApi.createSchedule(
            body as unknown as CreateScheduleRequest,
          );
        }
      } catch (error: unknown) {
        show(
          errorMessage(error, 'Unable to save the schedule.'),
          'error',
        );
        throw error;
      }

      closeForm();
      show(
        editing ? 'Schedule updated.' : 'Schedule created.',
        'success',
      );
      await loadSchedules();
    },
    [closeForm, formInitial, loadSchedules, show],
  );

  const handleToggle = async (schedule: ScheduleRow): Promise<void> => {
    if (togglePending.has(schedule.id)) {
      return;
    }

    const enabled = !schedule.enabled;
    setTogglePending((current) => {
      const next = new Set(current);
      next.add(schedule.id);
      return next;
    });

    try {
      const updated = await serverApi.updateSchedule(schedule.id, {
        enabled,
      });
      setSchedules((current) =>
        current.map((row) =>
          row.id === schedule.id
            ? { ...row, ...updated, enabled }
            : row,
        ),
      );
    } catch (error: unknown) {
      show(
        errorMessage(error, 'Unable to update the schedule.'),
        'error',
      );
    } finally {
      setTogglePending((current) => {
        const next = new Set(current);
        next.delete(schedule.id);
        return next;
      });
    }
  };

  const handleDelete = async (): Promise<void> => {
    const schedule = deleting;
    if (!schedule || deleteBusy) {
      return;
    }

    setDeleteBusy(true);

    try {
      await serverApi.deleteSchedule(schedule.id);
      setDeleting(null);
      setSchedules((current) =>
        current.filter((row) => row.id !== schedule.id),
      );
      show(`Schedule “${schedule.name}” deleted.`, 'success');
      await loadSchedules();
    } catch (error: unknown) {
      show(
        errorMessage(error, 'Unable to delete the schedule.'),
        'error',
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  if (!isAdmin) {
    return (
      <section className="srv-jobs-page srv-jobs-access-denied">
        <h1 className="srv-jobs-title">Schedules</h1>
        <p className="srv-jobs-access-message" role="alert">
          You do not have access
        </p>
      </section>
    );
  }

  return (
    <section className="srv-jobs-page srv-schedules-page">
      <header className="srv-jobs-header">
        <div className="srv-jobs-heading">
          <h1 className="srv-jobs-title">Schedules</h1>
          <p className="srv-jobs-description">
            Run tasks on a recurring plan and set optional completion
            deadlines.
          </p>
        </div>
        <div className="srv-jobs-header-actions">
          <button
            type="button"
            className="srv-button srv-button-primary"
            data-testid="schedule-add"
            onClick={openAddForm}
          >
            Add schedule
          </button>
        </div>
      </header>

      {loadError ? (
        <div className="srv-jobs-error" role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            className="srv-button srv-button-secondary srv-button-small"
            onClick={() => {
              void loadSchedules();
            }}
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className="srv-jobs-table-wrap">
        <table
          className="srv-jobs-table srv-schedules-table"
          data-testid="schedules-table"
          aria-label="Schedules"
          aria-busy={loading}
        >
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Schedule</th>
              <th scope="col">Deadline</th>
              <th scope="col">Next run</th>
              <th scope="col">Tasks</th>
              <th scope="col">Enabled</th>
              <th scope="col" className="srv-jobs-actions-column">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {loading && schedules.length === 0 ? (
              <tr>
                <td
                  className="srv-jobs-empty-cell srv-jobs-loading"
                  colSpan={7}
                  role="status"
                >
                  Loading schedules…
                </td>
              </tr>
            ) : null}

            {!loading && schedules.length === 0 ? (
              <tr>
                <td className="srv-jobs-empty-cell" colSpan={7}>
                  {loadError
                    ? 'No schedules to show.'
                    : 'No schedules yet. Add a schedule to begin running tasks automatically.'}
                </td>
              </tr>
            ) : null}

            {schedules.map((schedule) => (
              <tr
                className={
                  schedule.enabled
                    ? 'srv-schedule-row'
                    : 'srv-schedule-row srv-schedule-row-disabled'
                }
                data-testid={`schedule-row-${schedule.id}`}
                key={schedule.id}
              >
                <td>
                  <span className="srv-jobs-name">{schedule.name}</span>
                </td>
                <td>
                  <span className="srv-jobs-summary">
                    {scheduleSummary(schedule)}
                  </span>
                </td>
                <td>
                  <span
                    className={
                      schedule.deadlineUtc
                        ? 'srv-jobs-deadline'
                        : 'srv-jobs-muted'
                    }
                  >
                    {deadlineSummary(schedule.deadlineUtc)}
                  </span>
                </td>
                <td>
                  {schedule.nextRunAt ? (
                    <time
                      className="srv-jobs-time"
                      dateTime={schedule.nextRunAt}
                      title={schedule.nextRunAt}
                    >
                      {formatDateTime(schedule.nextRunAt)}
                    </time>
                  ) : (
                    <span className="srv-jobs-muted">—</span>
                  )}
                </td>
                <td>
                  <span className="srv-jobs-task-count">
                    {schedule.taskCount}
                  </span>
                </td>
                <td>
                  <label className="srv-switch">
                    <input
                      className="srv-switch-input"
                      type="checkbox"
                      role="switch"
                      data-testid={`schedule-enabled-${schedule.id}`}
                      checked={schedule.enabled}
                      aria-checked={schedule.enabled}
                      aria-label={`${schedule.name} schedule enabled`}
                      disabled={togglePending.has(schedule.id)}
                      onChange={() => {
                        void handleToggle(schedule);
                      }}
                    />
                    <span className="srv-switch-track" aria-hidden="true">
                      <span className="srv-switch-thumb" />
                    </span>
                    <span className="srv-switch-label">
                      {schedule.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </label>
                </td>
                <td className="srv-jobs-actions-cell">
                  <div className="srv-jobs-row-actions">
                    <button
                      type="button"
                      className="srv-button srv-button-secondary srv-button-small"
                      data-testid={`schedule-edit-${schedule.id}`}
                      aria-label={`Edit schedule ${schedule.name}`}
                      onClick={() => openEditForm(schedule)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="srv-button srv-button-danger-quiet srv-button-small"
                      data-testid={`schedule-delete-${schedule.id}`}
                      aria-label={`Delete schedule ${schedule.name}`}
                      onClick={() => setDeleting(schedule)}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {formOpen ? (
        <Dialog
          title={formInitial ? 'Edit schedule' : 'New schedule'}
          onClose={closeForm}
          wide
        >
          <ScheduleForm
            key={formInitial ? `edit-${formInitial.id}` : 'new'}
            initial={formInitial}
            onSave={handleSave}
            onCancel={closeForm}
          />
        </Dialog>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="Delete schedule"
          message={`Delete schedule “${deleting.name}”? This action cannot be undone.`}
          confirmLabel={deleteBusy ? 'Deleting…' : 'Delete'}
          danger
          onConfirm={() => {
            void handleDelete();
          }}
          onCancel={() => {
            if (!deleteBusy) {
              setDeleting(null);
            }
          }}
        />
      ) : null}
    </section>
  );
}
