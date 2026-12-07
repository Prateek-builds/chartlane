// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { ScheduleRow } from '../jobsTypes';
import type { CustomView } from '../types';

type SubscriptionFormat = 'png' | 'pdf' | 'pptx' | 'xlsx' | 'csv';

export interface SubscribeDialogProps {
  workbookId: number;
  views: Array<{ name: string; kind: string }>;
  defaultView?: string;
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

function isDataFormat(format: SubscriptionFormat): boolean {
  return format === 'xlsx' || format === 'csv';
}

export function SubscribeDialog({
  workbookId,
  views,
  defaultView,
  onClose,
  onSaved,
}: SubscribeDialogProps) {
  const { show } = useToast();
  const initialView =
    defaultView && views.some((view) => view.name === defaultView)
      ? defaultView
      : views[0]?.name ?? '';

  const [view, setView] = useState(initialView);
  const [format, setFormat] = useState<SubscriptionFormat>('png');
  const [subject, setSubject] = useState('');
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [scheduleId, setScheduleId] = useState<number | null>(null);
  const [loadingSchedules, setLoadingSchedules] = useState(true);
  const [customViews, setCustomViews] = useState<CustomView[]>([]);
  const [customViewId, setCustomViewId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedView = views.find((item) => item.name === view);
  const dataFormatsEnabled = selectedView?.kind === 'sheet';
  const availableCustomViews = customViews.filter(
    (customView) => customView.viewName === view,
  );

  useEffect(() => {
    if (!dataFormatsEnabled && isDataFormat(format)) {
      setFormat('png');
    }
  }, [dataFormatsEnabled, format]);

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

  useEffect(() => {
    let active = true;
    setCustomViews([]);
    setCustomViewId(null);

    const loadCustomViews = async () => {
      if (typeof serverApi.customViews !== 'function') {
        return;
      }

      try {
        const rows = await serverApi.customViews(workbookId);
        if (active) {
          setCustomViews(rows);
        }
      } catch {
        if (active) {
          setCustomViews([]);
        }
      }
    };

    void loadCustomViews();
    return () => {
      active = false;
    };
  }, [workbookId]);

  const canSave =
    !saving && !loadingSchedules && scheduleId !== null && view.length > 0;

  const handleSave = async () => {
    if (!canSave || scheduleId === null) {
      return;
    }

    setSaving(true);
    try {
      const params: Record<string, unknown> = { view, format, subject };
      if (customViewId !== null) {
        params.customViewId = customViewId;
      }

      await serverApi.createTask({
        kind: 'subscription',
        targetType: 'workbook',
        targetId: workbookId,
        scheduleId,
        params,
      });
    } catch (error: unknown) {
      setSaving(false);
      show(errorMessage(error, 'Could not create subscription'), 'error');
      return;
    }

    setSaving(false);
    show('Subscription created', 'success');
    onSaved?.();
    onClose();
  };

  return (
    <Dialog
      title="Subscribe to workbook"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="srv-button srv-button-primary"
            data-testid="subscribe-save"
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
      <div className="srv-dialog-form" data-testid="subscribe-dialog">
        <div className="srv-field">
          <label className="srv-field-label" htmlFor="subscribe-view">
            View
          </label>
          <select
            id="subscribe-view"
            className="srv-select"
            data-testid="subscribe-view"
            value={view}
            disabled={views.length === 0}
            onChange={(event) => {
              setView(event.target.value);
              setCustomViewId(null);
            }}
          >
            {views.length === 0 ? (
              <option value="">No views available</option>
            ) : null}
            {views.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="subscribe-customview">
            Custom view (filters)
          </label>
          <select
            id="subscribe-customview"
            className="srv-select"
            data-testid="subscribe-customview"
            value={customViewId === null ? '' : String(customViewId)}
            onChange={(event) => {
              const value = event.target.value;
              setCustomViewId(value === '' ? null : Number(value));
            }}
          >
            <option value="">None (original view)</option>
            {availableCustomViews.map((customView) => (
              <option key={customView.id} value={String(customView.id)}>
                {customView.name}
              </option>
            ))}
          </select>
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="subscribe-format">
            Format
          </label>
          <select
            id="subscribe-format"
            className="srv-select"
            data-testid="subscribe-format"
            value={format}
            onChange={(event) =>
              setFormat(event.target.value as SubscriptionFormat)
            }
          >
            <option value="png">PNG image</option>
            <option value="pdf">PDF</option>
            <option value="pptx">PowerPoint (pptx)</option>
            <option value="xlsx" disabled={!dataFormatsEnabled}>
              Crosstab (Excel)
            </option>
            <option value="csv" disabled={!dataFormatsEnabled}>
              Data (CSV)
            </option>
          </select>
        </div>

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="subscribe-schedule">
            Schedule
          </label>
          <select
            id="subscribe-schedule"
            className="srv-select"
            data-testid="subscribe-schedule"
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

        <div className="srv-field">
          <label className="srv-field-label" htmlFor="subscribe-subject">
            Subject
          </label>
          <input
            id="subscribe-subject"
            className="srv-input"
            data-testid="subscribe-subject"
            type="text"
            value={subject}
            placeholder="Optional subject"
            onChange={(event) => setSubject(event.target.value)}
          />
        </div>
      </div>
    </Dialog>
  );
}
