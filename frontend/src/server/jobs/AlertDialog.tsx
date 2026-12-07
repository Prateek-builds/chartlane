// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { ScheduleRow } from '../jobsTypes';

const AGGREGATIONS = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'] as const;
const OPERATORS = ['>', '>=', '<', '<=', '==', '!='] as const;

type Aggregation = (typeof AGGREGATIONS)[number];
type AlertOperator = (typeof OPERATORS)[number];

export interface AlertDialogProps {
  workbookId: number;
  sheets: string[];
  onClose: () => void;
  onSaved?: () => void;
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

export function AlertDialog({
  workbookId,
  sheets,
  onClose,
  onSaved,
}: AlertDialogProps) {
  const { show } = useToast();
  const [sheet, setSheet] = useState(sheets[0] ?? '');
  const [measure, setMeasure] = useState('');
  const [agg, setAgg] = useState<Aggregation>('SUM');
  const [op, setOp] = useState<AlertOperator>('>');
  const [threshold, setThreshold] = useState('');
  const [cooldownMinutes, setCooldownMinutes] = useState('60');
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [scheduleId, setScheduleId] = useState<number | null>(null);
  const [loadingSchedules, setLoadingSchedules] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;

    const loadSchedules = async () => {
      setLoadingSchedules(true);
      try {
        const rows = await serverApi.schedules();
        if (!active) {
          return;
        }
        const enabled = rows.filter((schedule) => schedule.enabled);
        setSchedules(enabled);
        setScheduleId((current) =>
          current !== null && enabled.some((schedule) => schedule.id === current)
            ? current
            : enabled[0]?.id ?? null,
        );
      } catch (error: unknown) {
        if (!active) {
          return;
        }
        setSchedules([]);
        setScheduleId(null);
        show(errorMessage(error, 'Could not load schedules'), 'error');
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
  const canSave =
    !saving &&
    !loadingSchedules &&
    scheduleId !== null &&
    sheet.length > 0 &&
    measure.trim().length > 0 &&
    validThreshold &&
    validCooldown;

  const handleSave = async () => {
    if (!canSave || scheduleId === null) {
      return;
    }

    setSaving(true);
    try {
      await serverApi.createTask({
        kind: 'data_alert',
        targetType: 'workbook',
        targetId: workbookId,
        scheduleId,
        params: {
          sheet,
          measure: measure.trim(),
          agg,
          op,
          threshold: parsedThreshold,
          cooldownMinutes: parsedCooldown,
        },
      });
    } catch (error: unknown) {
      setSaving(false);
      show(errorMessage(error, 'Could not create alert'), 'error');
      return;
    }

    setSaving(false);
    show('Alert created', 'success');
    onSaved?.();
    onClose();
  };

  return (
    <Dialog
      title="Create data alert"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="srv-button srv-button-primary"
            data-testid="alert-save"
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
      <div className="srv-dialog-form" data-testid="alert-dialog">
        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-sheet">
            Sheet
          </label>
          <select
            id="alert-sheet"
            className="srv-select"
            data-testid="alert-sheet"
            value={sheet}
            disabled={sheets.length === 0}
            onChange={(event) => setSheet(event.target.value)}
          >
            {sheets.length === 0 ? (
              <option value="">No sheets available</option>
            ) : null}
            {sheets.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-measure">
            Measure
          </label>
          <input
            id="alert-measure"
            className="srv-input"
            data-testid="alert-measure"
            type="text"
            value={measure}
            placeholder="Sales"
            autoComplete="off"
            onChange={(event) => setMeasure(event.target.value)}
          />
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-agg">
            Aggregation
          </label>
          <select
            id="alert-agg"
            className="srv-select"
            data-testid="alert-agg"
            value={agg}
            onChange={(event) => setAgg(event.target.value as Aggregation)}
          >
            {AGGREGATIONS.map((aggregation) => (
              <option key={aggregation} value={aggregation}>
                {aggregation}
              </option>
            ))}
          </select>
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-op">
            Operator
          </label>
          <select
            id="alert-op"
            className="srv-select"
            data-testid="alert-op"
            value={op}
            onChange={(event) => setOp(event.target.value as AlertOperator)}
          >
            {OPERATORS.map((operator) => (
              <option key={operator} value={operator}>
                {operator}
              </option>
            ))}
          </select>
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-threshold">
            Threshold
          </label>
          <input
            id="alert-threshold"
            className="srv-input"
            data-testid="alert-threshold"
            type="number"
            step="any"
            value={threshold}
            placeholder="0"
            onChange={(event) => setThreshold(event.target.value)}
          />
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-cooldown">
            Cooldown minutes
          </label>
          <input
            id="alert-cooldown"
            className="srv-input"
            data-testid="alert-cooldown"
            type="number"
            min="0"
            step="1"
            value={cooldownMinutes}
            onChange={(event) => setCooldownMinutes(event.target.value)}
          />
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="alert-schedule">
            Schedule
          </label>
          <select
            id="alert-schedule"
            className="srv-select"
            data-testid="alert-schedule"
            value={scheduleId === null ? '' : String(scheduleId)}
            disabled={loadingSchedules || schedules.length === 0}
            onChange={(event) => {
              const value = event.target.value;
              setScheduleId(value === '' ? null : Number(value));
            }}
          >
            {scheduleId === null ? (
              <option value="">
                {loadingSchedules
                  ? 'Loading schedules…'
                  : schedules.length === 0
                    ? 'No schedules available'
                    : 'Select a schedule'}
              </option>
            ) : null}
            {schedules.map((schedule) => (
              <option key={schedule.id} value={String(schedule.id)}>
                {schedule.name}
              </option>
            ))}
          </select>
          {!loadingSchedules && schedules.length === 0 ? (
            <p className="srv-field-help">
              No schedules yet - ask an administrator
            </p>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
