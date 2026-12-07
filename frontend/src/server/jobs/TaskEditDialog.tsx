// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { ScheduleRow, TaskRow } from '../jobsTypes';

const AGGREGATIONS = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'] as const;
const OPERATORS = ['>', '>=', '<', '<=', '==', '!='] as const;
const REFRESH_MODES = ['full', 'incremental'] as const;
const SUBSCRIPTION_FORMATS = ['png', 'pdf'] as const;

type Aggregation = (typeof AGGREGATIONS)[number];
type AlertOperator = (typeof OPERATORS)[number];
type RefreshMode = (typeof REFRESH_MODES)[number];
type SubscriptionFormat = (typeof SUBSCRIPTION_FORMATS)[number];

export interface TaskEditDialogProps {
  task: TaskRow;
  onClose: () => void;
  onSaved: () => void;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return fallback;
}

function paramText(
  params: Record<string, unknown>,
  key: string,
  fallback = '',
): string {
  const value = params[key];
  if (value === undefined || value === null) {
    return fallback;
  }
  return typeof value === 'string' ? value : String(value);
}

function paramChoice<T extends string>(
  value: unknown,
  choices: readonly T[],
  fallback: T,
): T {
  return typeof value === 'string' && choices.includes(value as T)
    ? (value as T)
    : fallback;
}

export function TaskEditDialog({
  task,
  onClose,
  onSaved,
}: TaskEditDialogProps) {
  const { show } = useToast();
  const params = task.params ?? {};

  const [view, setView] = useState(() => paramText(params, 'view'));
  const [format, setFormat] = useState<SubscriptionFormat>(() =>
    paramChoice(params.format, SUBSCRIPTION_FORMATS, 'png'),
  );
  const [subject, setSubject] = useState(() => paramText(params, 'subject'));
  const [message, setMessage] = useState(() => paramText(params, 'message'));

  const [mode, setMode] = useState<RefreshMode>(() =>
    paramChoice(params.mode, REFRESH_MODES, 'full'),
  );
  const [refreshKey, setRefreshKey] = useState(() => paramText(params, 'key'));

  const [sheet, setSheet] = useState(() => paramText(params, 'sheet'));
  const [measure, setMeasure] = useState(() => paramText(params, 'measure'));
  const [agg, setAgg] = useState<Aggregation>(() =>
    paramChoice(params.agg, AGGREGATIONS, 'SUM'),
  );
  const [op, setOp] = useState<AlertOperator>(() =>
    paramChoice(params.op, OPERATORS, '>'),
  );
  const [threshold, setThreshold] = useState(() =>
    paramText(params, 'threshold'),
  );
  const [cooldownMinutes, setCooldownMinutes] = useState(() =>
    paramText(params, 'cooldownMinutes', '60'),
  );

  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [scheduleId, setScheduleId] = useState<number | null>(task.scheduleId);
  const [loadingSchedules, setLoadingSchedules] = useState(true);
  const [enabled, setEnabled] = useState(task.enabled);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;

    const loadSchedules = async () => {
      setLoadingSchedules(true);
      try {
        const rows = await serverApi.schedules();
        if (active) {
          setSchedules(rows);
        }
      } catch (error: unknown) {
        if (active) {
          setSchedules([]);
          show(errorMessage(error, 'Could not load schedules'), 'error');
        }
      } finally {
        if (active) {
          setLoadingSchedules(false);
        }
      }
    };

    void loadSchedules();
    return () => {
      active = false;
    };
  }, [show]);

  const parsedThreshold = Number(threshold);
  const parsedCooldown = Number(cooldownMinutes);
  const validThreshold =
    threshold.trim() !== '' && Number.isFinite(parsedThreshold);
  const validCooldown =
    cooldownMinutes.trim() !== '' &&
    Number.isFinite(parsedCooldown) &&
    parsedCooldown >= 0;

  let fieldsValid = true;
  if (task.kind === 'subscription') {
    fieldsValid = view.trim().length > 0;
  } else if (task.kind === 'data_alert') {
    fieldsValid =
      sheet.trim().length > 0 &&
      measure.trim().length > 0 &&
      validThreshold &&
      validCooldown;
  } else if (task.kind === 'extract_refresh') {
    fieldsValid = mode === 'full' || refreshKey.trim().length > 0;
  }

  const canSave = !saving && fieldsValid;

  const editedParams = (): Record<string, unknown> => {
    if (task.kind === 'subscription') {
      return {
        view,
        format,
        subject,
        message,
      };
    }
    if (task.kind === 'data_alert') {
      return {
        sheet,
        measure: measure.trim(),
        agg,
        op,
        threshold: parsedThreshold,
        cooldownMinutes: parsedCooldown,
      };
    }
    return {
      mode,
      key: refreshKey.trim(),
    };
  };

  const handleSave = async () => {
    if (!canSave) {
      return;
    }

    const patch = {
      params: {
        ...params,
        ...editedParams(),
      },
      scheduleId,
      enabled,
    };

    setSaving(true);
    try {
      await serverApi.updateTask(task.id, patch);
    } catch (error: unknown) {
      setSaving(false);
      show(errorMessage(error, 'Could not save task'), 'error');
      return;
    }

    setSaving(false);
    show('Saved', 'success');
    onSaved();
    onClose();
  };

  const title =
    task.kind === 'subscription'
      ? 'Edit subscription'
      : task.kind === 'data_alert'
        ? 'Edit data alert'
        : 'Edit extract refresh';

  const currentScheduleMissing =
    scheduleId !== null &&
    !schedules.some((schedule) => schedule.id === scheduleId);

  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="srv-button srv-button-primary"
            data-testid="task-edit-save"
            disabled={!canSave}
            onClick={() => {
              void handleSave();
            }}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="srv-dialog-form" data-testid="task-edit-dialog">
        {task.kind === 'subscription' ? (
          <>
            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-view">
                View
              </label>
              <input
                id="task-edit-view"
                className="srv-input"
                data-testid="task-edit-view"
                type="text"
                value={view}
                autoComplete="off"
                onChange={(event) => setView(event.target.value)}
              />
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-format">
                Format
              </label>
              <select
                id="task-edit-format"
                className="srv-select"
                data-testid="task-edit-format"
                value={format}
                onChange={(event) =>
                  setFormat(event.target.value as SubscriptionFormat)
                }
              >
                <option value="png">PNG</option>
                <option value="pdf">PDF</option>
              </select>
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-subject">
                Subject
              </label>
              <input
                id="task-edit-subject"
                className="srv-input"
                data-testid="task-edit-subject"
                type="text"
                value={subject}
                autoComplete="off"
                onChange={(event) => setSubject(event.target.value)}
              />
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-message">
                Message
              </label>
              <textarea
                id="task-edit-message"
                className="srv-input"
                data-testid="task-edit-message"
                rows={4}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
            </div>
          </>
        ) : null}

        {task.kind === 'extract_refresh' ? (
          <>
            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-mode">
                Mode
              </label>
              <select
                id="task-edit-mode"
                className="srv-select"
                data-testid="task-edit-mode"
                value={mode}
                onChange={(event) =>
                  setMode(event.target.value as RefreshMode)
                }
              >
                <option value="full">Full</option>
                <option value="incremental">Incremental</option>
              </select>
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-key">
                Key
              </label>
              <input
                id="task-edit-key"
                className="srv-input"
                data-testid="task-edit-key"
                type="text"
                value={refreshKey}
                autoComplete="off"
                onChange={(event) => setRefreshKey(event.target.value)}
              />
              {mode === 'incremental' ? (
                <p className="srv-field-help">
                  The key used to identify new or changed rows.
                </p>
              ) : null}
            </div>
          </>
        ) : null}

        {task.kind === 'data_alert' ? (
          <>
            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-sheet">
                Sheet
              </label>
              <input
                id="task-edit-sheet"
                className="srv-input"
                data-testid="task-edit-sheet"
                type="text"
                value={sheet}
                autoComplete="off"
                onChange={(event) => setSheet(event.target.value)}
              />
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-measure">
                Measure
              </label>
              <input
                id="task-edit-measure"
                className="srv-input"
                data-testid="task-edit-measure"
                type="text"
                value={measure}
                autoComplete="off"
                onChange={(event) => setMeasure(event.target.value)}
              />
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-agg">
                Aggregation
              </label>
              <select
                id="task-edit-agg"
                className="srv-select"
                data-testid="task-edit-agg"
                value={agg}
                onChange={(event) =>
                  setAgg(event.target.value as Aggregation)
                }
              >
                {AGGREGATIONS.map((aggregation) => (
                  <option key={aggregation} value={aggregation}>
                    {aggregation}
                  </option>
                ))}
              </select>
            </div>

            <div className="srv-field">
              <label className="srv-field-label" htmlFor="task-edit-op">
                Operator
              </label>
              <select
                id="task-edit-op"
                className="srv-select"
                data-testid="task-edit-op"
                value={op}
                onChange={(event) =>
                  setOp(event.target.value as AlertOperator)
                }
              >
                {OPERATORS.map((operator) => (
                  <option key={operator} value={operator}>
                    {operator}
                  </option>
                ))}
              </select>
            </div>

            <div className="srv-field">
              <label
                className="srv-field-label"
                htmlFor="task-edit-threshold"
              >
                Threshold
              </label>
              <input
                id="task-edit-threshold"
                className="srv-input"
                data-testid="task-edit-threshold"
                type="number"
                step="any"
                value={threshold}
                onChange={(event) => setThreshold(event.target.value)}
              />
            </div>

            <div className="srv-field">
              <label
                className="srv-field-label"
                htmlFor="task-edit-cooldown"
              >
                Cooldown minutes
              </label>
              <input
                id="task-edit-cooldown"
                className="srv-input"
                data-testid="task-edit-cooldown"
                type="number"
                min="0"
                step="1"
                value={cooldownMinutes}
                onChange={(event) => setCooldownMinutes(event.target.value)}
              />
            </div>
          </>
        ) : null}

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="task-edit-schedule">
            Schedule
          </label>
          <select
            id="task-edit-schedule"
            className="srv-select"
            data-testid="task-edit-schedule"
            value={scheduleId === null ? '' : String(scheduleId)}
            aria-busy={loadingSchedules}
            onChange={(event) => {
              const value = event.target.value;
              setScheduleId(value === '' ? null : Number(value));
            }}
          >
            <option value="">Not scheduled</option>
            {currentScheduleMissing ? (
              <option value={String(scheduleId)}>
                {task.scheduleName ?? `Schedule ${scheduleId}`}
              </option>
            ) : null}
            {schedules.map((schedule) => (
              <option key={schedule.id} value={String(schedule.id)}>
                {schedule.name}
              </option>
            ))}
          </select>
          {loadingSchedules ? (
            <p className="srv-field-help">Loading schedules…</p>
          ) : null}
        </div>

        <div className="srv-field srv-checkbox-field">
          <label className="srv-checkbox-label" htmlFor="task-edit-enabled">
            <input
              id="task-edit-enabled"
              data-testid="task-edit-enabled"
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Enabled
          </label>
        </div>
      </div>
    </Dialog>
  );
}
