// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState, type FormEvent } from 'react';
import type { ScheduleFrequency, ScheduleRow } from '../jobsTypes';

export interface ScheduleFormProps {
  initial?: ScheduleRow;
  onSave(body: Record<string, unknown>): Promise<void>;
  onCancel(): void;
}

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const WEEKDAYS = [
  { value: 0, label: 'Mon' },
  { value: 1, label: 'Tue' },
  { value: 2, label: 'Wed' },
  { value: 3, label: 'Thu' },
  { value: 4, label: 'Fri' },
  { value: 5, label: 'Sat' },
  { value: 6, label: 'Sun' },
] as const;

const TIMEZONE_OPTIONS = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Amsterdam',
  'Europe/Stockholm',
  'Africa/Johannesburg',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Australia/Sydney',
] as const;

interface FieldErrors {
  name?: string;
  timeOfDay?: string;
  minute?: string;
  intervalHours?: string;
  weekdays?: string;
  dayOfMonth?: string;
  deadlineUtc?: string;
}

function parseInteger(value: string): number | null {
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function ScheduleForm({
  initial,
  onSave,
  onCancel,
}: ScheduleFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [frequency, setFrequency] = useState<ScheduleFrequency>(
    initial?.frequency ?? 'daily',
  );
  const [timezone, setTimezone] = useState(initial?.timezone ?? 'UTC');
  const [timeOfDay, setTimeOfDay] = useState(
    initial?.timeOfDay ?? '09:00',
  );
  const [minute, setMinute] = useState(String(initial?.minute ?? 0));
  const [intervalHours, setIntervalHours] = useState(
    String(initial?.intervalHours ?? 1),
  );
  const [weekdays, setWeekdays] = useState<number[]>(
    initial?.weekdays ? [...initial.weekdays] : [],
  );
  const [dayOfMonth, setDayOfMonth] = useState(
    String(initial?.dayOfMonth ?? 1),
  );
  const [deadlineUtc, setDeadlineUtc] = useState(
    initial?.deadlineUtc ?? '',
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearError = (field: keyof FieldErrors): void => {
    setErrors((current) => {
      if (current[field] === undefined) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (busy) {
      return;
    }

    setSubmitError(null);

    const normalizedName = name.trim();
    const normalizedTimeOfDay = timeOfDay.trim();
    const normalizedDeadline = deadlineUtc.trim();
    const parsedMinute = parseInteger(minute);
    const parsedIntervalHours = parseInteger(intervalHours);
    const parsedDayOfMonth = parseInteger(dayOfMonth);
    const nextErrors: FieldErrors = {};

    if (!normalizedName) {
      nextErrors.name = 'Name is required.';
    }

    if (
      frequency !== 'hourly' &&
      !TIME_PATTERN.test(normalizedTimeOfDay)
    ) {
      nextErrors.timeOfDay =
        'Time of day must match HH:MM using 24-hour time.';
    }

    if (
      normalizedDeadline &&
      !TIME_PATTERN.test(normalizedDeadline)
    ) {
      nextErrors.deadlineUtc =
        'Deadline UTC must match HH:MM using 24-hour time.';
    }

    if (frequency === 'hourly') {
      if (
        parsedMinute === null ||
        parsedMinute < 0 ||
        parsedMinute > 59
      ) {
        nextErrors.minute =
          'Minute must be a whole number from 0 to 59.';
      }
      if (
        parsedIntervalHours === null ||
        parsedIntervalHours < 1 ||
        parsedIntervalHours > 24
      ) {
        nextErrors.intervalHours =
          'Interval hours must be a whole number from 1 to 24.';
      }
    }

    if (frequency === 'weekly' && weekdays.length === 0) {
      nextErrors.weekdays = 'Select at least one weekday.';
    }

    if (
      frequency === 'monthly' &&
      (parsedDayOfMonth === null ||
        parsedDayOfMonth < 1 ||
        parsedDayOfMonth > 31)
    ) {
      nextErrors.dayOfMonth =
        'Day of month must be a whole number from 1 to 31.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setBusy(true);

    try {
      await onSave({
        name: normalizedName,
        frequency,
        timezone: timezone.trim() || 'UTC',
        timeOfDay: normalizedTimeOfDay,
        minute: parsedMinute ?? 0,
        intervalHours: parsedIntervalHours ?? 1,
        weekdays: frequency === 'weekly' ? [...weekdays] : null,
        dayOfMonth: parsedDayOfMonth ?? 1,
        deadlineUtc: normalizedDeadline || null,
      });
    } catch (error: unknown) {
      if (error instanceof Error) {
        setSubmitError(error.message || 'Unable to save the schedule.');
      } else if (typeof error === 'string' && error) {
        setSubmitError(error);
      } else {
        setSubmitError('Unable to save the schedule.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="srv-form srv-schedule-form"
      data-testid="schedule-form"
      onSubmit={handleSubmit}
      noValidate
      aria-busy={busy}
    >
      <div className="srv-field srv-schedule-field">
        <label className="srv-label" htmlFor="schedule-name">
          Name
        </label>
        <input
          id="schedule-name"
          className="srv-input"
          data-testid="schedule-name"
          type="text"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearError('name');
          }}
          required
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? 'schedule-name-error' : undefined}
        />
        {errors.name ? (
          <p
            id="schedule-name-error"
            className="srv-field-error"
            role="alert"
          >
            {errors.name}
          </p>
        ) : null}
      </div>

      <div className="srv-field srv-schedule-field">
        <label className="srv-label" htmlFor="schedule-frequency">
          Frequency
        </label>
        <select
          id="schedule-frequency"
          className="srv-input srv-select"
          data-testid="schedule-frequency"
          value={frequency}
          onChange={(event) => {
            setFrequency(event.target.value as ScheduleFrequency);
          }}
        >
          <option value="hourly">Hourly</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
      </div>

      {frequency !== 'hourly' ? (
        <div className="srv-field srv-schedule-field">
          <label className="srv-label" htmlFor="schedule-time-of-day">
            Time of day
          </label>
          <input
            id="schedule-time-of-day"
            className="srv-input"
            data-testid="schedule-time-of-day"
            type="text"
            inputMode="numeric"
            placeholder="HH:MM"
            pattern="[0-9]{2}:[0-9]{2}"
            value={timeOfDay}
            onChange={(event) => {
              setTimeOfDay(event.target.value);
              clearError('timeOfDay');
            }}
            required
            aria-invalid={Boolean(errors.timeOfDay)}
            aria-describedby={
              errors.timeOfDay ? 'schedule-time-of-day-error' : undefined
            }
          />
          {errors.timeOfDay ? (
            <p
              id="schedule-time-of-day-error"
              className="srv-field-error"
              role="alert"
            >
              {errors.timeOfDay}
            </p>
          ) : null}
        </div>
      ) : null}

      {frequency === 'hourly' ? (
        <div className="srv-field-row srv-schedule-hourly-fields">
          <div className="srv-field srv-schedule-field">
            <label className="srv-label" htmlFor="schedule-minute">
              Minute
            </label>
            <input
              id="schedule-minute"
              className="srv-input"
              data-testid="schedule-minute"
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              step={1}
              value={minute}
              onChange={(event) => {
                setMinute(event.target.value);
                clearError('minute');
              }}
              required
              aria-invalid={Boolean(errors.minute)}
              aria-describedby={
                errors.minute ? 'schedule-minute-error' : undefined
              }
            />
            {errors.minute ? (
              <p
                id="schedule-minute-error"
                className="srv-field-error"
                role="alert"
              >
                {errors.minute}
              </p>
            ) : null}
          </div>

          <div className="srv-field srv-schedule-field">
            <label className="srv-label" htmlFor="schedule-interval-hours">
              Interval hours
            </label>
            <input
              id="schedule-interval-hours"
              className="srv-input"
              data-testid="schedule-interval-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={24}
              step={1}
              value={intervalHours}
              onChange={(event) => {
                setIntervalHours(event.target.value);
                clearError('intervalHours');
              }}
              required
              aria-invalid={Boolean(errors.intervalHours)}
              aria-describedby={
                errors.intervalHours
                  ? 'schedule-interval-hours-error'
                  : undefined
              }
            />
            {errors.intervalHours ? (
              <p
                id="schedule-interval-hours-error"
                className="srv-field-error"
                role="alert"
              >
                {errors.intervalHours}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {frequency === 'weekly' ? (
        <fieldset
          className="srv-field srv-schedule-weekdays"
          aria-invalid={Boolean(errors.weekdays)}
          aria-describedby={
            errors.weekdays ? 'schedule-weekdays-error' : undefined
          }
        >
          <legend className="srv-label">Weekdays</legend>
          <div className="srv-checkbox-grid srv-schedule-weekday-grid">
            {WEEKDAYS.map((day) => (
              <label
                className="srv-checkbox-label"
                htmlFor={`schedule-weekday-${day.value}`}
                key={day.value}
              >
                <input
                  id={`schedule-weekday-${day.value}`}
                  className="srv-checkbox"
                  data-testid={`schedule-weekday-${day.value}`}
                  type="checkbox"
                  name="weekdays"
                  value={day.value}
                  checked={weekdays.includes(day.value)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setWeekdays((current) => {
                      const next = checked
                        ? [...current, day.value]
                        : current.filter((value) => value !== day.value);
                      return next.sort((left, right) => left - right);
                    });
                    clearError('weekdays');
                  }}
                />
                <span>{day.label}</span>
              </label>
            ))}
          </div>
          {errors.weekdays ? (
            <p
              id="schedule-weekdays-error"
              className="srv-field-error"
              role="alert"
            >
              {errors.weekdays}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {frequency === 'monthly' ? (
        <div className="srv-field srv-schedule-field">
          <label className="srv-label" htmlFor="schedule-day-of-month">
            Day of month
          </label>
          <input
            id="schedule-day-of-month"
            className="srv-input"
            data-testid="schedule-day-of-month"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            step={1}
            value={dayOfMonth}
            onChange={(event) => {
              setDayOfMonth(event.target.value);
              clearError('dayOfMonth');
            }}
            required
            aria-invalid={Boolean(errors.dayOfMonth)}
            aria-describedby={
              errors.dayOfMonth ? 'schedule-day-of-month-error' : undefined
            }
          />
          {errors.dayOfMonth ? (
            <p
              id="schedule-day-of-month-error"
              className="srv-field-error"
              role="alert"
            >
              {errors.dayOfMonth}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="srv-field srv-schedule-field">
        <label className="srv-label" htmlFor="schedule-timezone">
          Time zone
        </label>
        <input
          id="schedule-timezone"
          className="srv-input"
          data-testid="schedule-timezone"
          type="text"
          list="schedule-timezone-options"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
          autoComplete="off"
        />
        <datalist id="schedule-timezone-options">
          {TIMEZONE_OPTIONS.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </datalist>
      </div>

      <div className="srv-field srv-schedule-field">
        <label className="srv-label" htmlFor="schedule-deadline-utc">
          Deadline UTC
        </label>
        <input
          id="schedule-deadline-utc"
          className="srv-input"
          data-testid="schedule-deadline-utc"
          type="text"
          inputMode="numeric"
          placeholder="HH:MM"
          pattern="[0-9]{2}:[0-9]{2}"
          value={deadlineUtc}
          onChange={(event) => {
            setDeadlineUtc(event.target.value);
            clearError('deadlineUtc');
          }}
          aria-invalid={Boolean(errors.deadlineUtc)}
          aria-describedby={
            errors.deadlineUtc ? 'schedule-deadline-utc-error' : undefined
          }
        />
        <p className="srv-field-hint">
          Optional. Leave blank for no deadline; use 24-hour HH:MM in UTC.
        </p>
        {errors.deadlineUtc ? (
          <p
            id="schedule-deadline-utc-error"
            className="srv-field-error"
            role="alert"
          >
            {errors.deadlineUtc}
          </p>
        ) : null}
      </div>

      {submitError ? (
        <p
          className="srv-form-error srv-schedule-submit-error"
          data-testid="schedule-error"
          role="alert"
        >
          {submitError}
        </p>
      ) : null}

      <div className="srv-form-actions srv-schedule-form-actions">
        <button
          type="button"
          className="srv-button srv-button-secondary"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="srv-button srv-button-primary"
          data-testid="schedule-save"
          disabled={busy}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
