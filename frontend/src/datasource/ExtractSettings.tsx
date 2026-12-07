// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import ExtractFileActions from './ExtractFileActions';
import ExtractOptionsPanel from './ExtractOptions';
import type { ExtractSettings as ExtractSettingsData } from './types';
import type { ExtractOptions } from './types2';

export interface ExtractSettingsColumn {
  name: string;
  type: string;
}

export interface ExtractLastRun {
  status: string;
  rows: number;
  seconds: number;
  error?: string | null;
}

export interface ExtractSettingsProps {
  columns: ExtractSettingsColumn[];
  settings: ExtractSettingsData;
  lastRun?: ExtractLastRun;
  onChange(settings: ExtractSettingsData): void;
  onUpdateNow(settings: ExtractSettingsData): Promise<void>;
  onClose(): void;
  options?: ExtractOptions;
  onOptionsChange?(options: ExtractOptions): void;
  visibleDimensions?: string[];
  visibleMeasures?: string[];
  usedFields?: string[];
  datasourceId?: string;
}

const rowFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
});

const secondsFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
});

function isIdLike(column: ExtractSettingsColumn): boolean {
  const { name } = column;
  return (
    /^(?:id|uuid|guid)$/i.test(name) ||
    /(?:^|[_\s.-])id$/i.test(name) ||
    /^(?:id|uuid|guid)[_\s.-]/i.test(name) ||
    /Id$/.test(name)
  );
}

function isDateLike(column: ExtractSettingsColumn): boolean {
  if (/date|time/i.test(column.type)) {
    return true;
  }

  const { name } = column;
  return (
    /(?:^|[_\s.-])(?:date|time|timestamp)(?:$|[_\s.-])/i.test(name) ||
    /(?:_at|_on)$/i.test(name) ||
    /(?:At|On)$/.test(name)
  );
}

function suggestedKey(columns: ExtractSettingsColumn[]): string {
  const idColumn = columns.find(isIdLike);
  if (idColumn) {
    return idColumn.name;
  }

  return columns.find(isDateLike)?.name ?? '';
}

function updateErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  return 'Extract update failed.';
}

export function ExtractSettings({
  columns,
  settings,
  lastRun,
  onChange,
  onUpdateNow,
  onClose,
  options,
  onOptionsChange,
  visibleDimensions,
  visibleMeasures,
  usedFields,
  datasourceId,
}: ExtractSettingsProps) {
  const dialogId = useId();
  const keySelectId = `${dialogId}-key`;
  const keyHintId = `${dialogId}-key-hint`;
  const [busy, setBusy] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const defaultKey = suggestedKey(columns);
  const selectedKey =
    settings.mode === 'incremental' ? settings.key || defaultKey : '';
  const effectiveSettings: ExtractSettingsData =
    settings.mode === 'incremental'
      ? { mode: 'incremental', key: selectedKey }
      : { mode: 'full', key: '' };
  const hasRequiredKey =
    effectiveSettings.mode === 'full' || effectiveSettings.key.trim().length > 0;
  const canSubmit = hasRequiredKey && !busy;

  function commitEffectiveSettings(): void {
    if (
      effectiveSettings.mode !== settings.mode ||
      effectiveSettings.key !== settings.key
    ) {
      onChange(effectiveSettings);
    }
  }

  function handleModeChange(mode: ExtractSettingsData['mode']): void {
    setUpdateError(null);
    if (mode === 'full') {
      onChange({ mode: 'full', key: '' });
      return;
    }
    onChange({ mode: 'incremental', key: defaultKey });
  }

  function handleKeyChange(key: string): void {
    setUpdateError(null);
    onChange({ mode: 'incremental', key });
  }

  async function handleUpdateNow(): Promise<void> {
    if (!canSubmit) {
      return;
    }

    const nextSettings = effectiveSettings;
    commitEffectiveSettings();
    setUpdateError(null);
    setBusy(true);

    try {
      await onUpdateNow(nextSettings);
    } catch (error: unknown) {
      setUpdateError(updateErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function handleOk(): void {
    if (!canSubmit) {
      return;
    }
    commitEffectiveSettings();
    onClose();
  }

  const lastRunSummary = lastRun
    ? `${lastRun.status}, ${rowFormatter.format(lastRun.rows)} rows, ${secondsFormatter.format(lastRun.seconds)} s`
    : '';

  return (
    <div className="ds-extract-settings__backdrop">
      <section
        className="ds-extract-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        data-testid="extract-settings-dialog"
      >
        <header className="ds-extract-settings__header">
          <h2 className="ds-extract-settings__title" id={`${dialogId}-title`}>
            Create Extract
          </h2>
        </header>

        <div className="ds-extract-settings__body">
          <fieldset className="ds-extract-settings__modes">
            <legend className="ds-extract-settings__legend">Refresh mode</legend>
            <label className="ds-extract-settings__mode">
              <input
                type="radio"
                name={`${dialogId}-mode`}
                value="full"
                checked={settings.mode === 'full'}
                disabled={busy}
                onChange={() => handleModeChange('full')}
                data-testid="extract-mode-full"
              />
              Full refresh
            </label>
            <label className="ds-extract-settings__mode">
              <input
                type="radio"
                name={`${dialogId}-mode`}
                value="incremental"
                checked={settings.mode === 'incremental'}
                disabled={busy}
                onChange={() => handleModeChange('incremental')}
                data-testid="extract-mode-incremental"
              />
              Incremental
            </label>
          </fieldset>

          {settings.mode === 'incremental' && (
            <div className="ds-extract-settings__field">
              <label className="ds-extract-settings__label" htmlFor={keySelectId}>
                Key column
              </label>
              <select
                id={keySelectId}
                className="ds-extract-settings__select"
                value={selectedKey}
                required
                aria-required="true"
                aria-invalid={!selectedKey}
                aria-describedby={selectedKey ? undefined : keyHintId}
                disabled={busy}
                onChange={(event) => handleKeyChange(event.target.value)}
                data-testid="extract-key-column"
              >
                <option value="">Select a key column</option>
                {columns.map((column, index) => (
                  <option key={`${column.name}-${index}`} value={column.name}>
                    {column.name}
                  </option>
                ))}
              </select>
              {!selectedKey && (
                <p
                  className="ds-extract-settings__hint"
                  id={keyHintId}
                  data-testid="extract-key-required"
                >
                  Choose a key column for incremental refreshes.
                </p>
              )}
            </div>
          )}

          {options !== undefined && onOptionsChange && (
            <ExtractOptionsPanel
              options={options}
              onChange={onOptionsChange}
              columns={columns}
              visibleDimensions={visibleDimensions}
              visibleMeasures={visibleMeasures}
              usedFields={usedFields}
            />
          )}

          {datasourceId && <ExtractFileActions datasourceId={datasourceId} />}

          {lastRun && (
            <div className="ds-extract-settings__last-run">
              <p data-testid="extract-last-run">
                Last run:{' '}
                <span data-testid="extract-last-run-summary">
                  {lastRunSummary}
                </span>
              </p>
              {lastRun.error && (
                <p
                  className="ds-extract-settings__error"
                  role="alert"
                  data-testid="extract-last-run-error"
                >
                  {lastRun.error}
                </p>
              )}
            </div>
          )}

          {updateError && (
            <p
              className="ds-extract-settings__error"
              role="alert"
              data-testid="extract-update-error"
            >
              {updateError}
            </p>
          )}
        </div>

        <footer className="ds-extract-settings__footer">
          <button
            type="button"
            className="ds-extract-settings__update"
            disabled={!canSubmit}
            aria-busy={busy}
            onClick={() => {
              void handleUpdateNow();
            }}
            data-testid="extract-update-now"
          >
            {busy ? 'Updating…' : 'Update now'}
          </button>
          <div className="ds-extract-settings__actions">
            <button
              type="button"
              className="ds-extract-settings__button"
              onClick={onClose}
              data-testid="extract-cancel"
            >
              Cancel
            </button>
            <button
              type="button"
              className="ds-extract-settings__button ds-extract-settings__button--primary"
              disabled={!canSubmit}
              onClick={handleOk}
              data-testid="extract-ok"
            >
              OK
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export default ExtractSettings;
