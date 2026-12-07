// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { CSSProperties, FormEvent, ReactElement } from 'react';

export type DesktopTheme = 'system' | 'light' | 'dark';

export interface DesktopPreferences {
  theme: DesktopTheme;
  confirmOnClose: boolean;
  openStartPage: boolean;
  checkUpdates: boolean;
  defaultProjectName: string;
  extractDirectory: string;
}

export interface PreferencesDialogProps {
  open: boolean;
  onClose: () => void;
}

const DEFAULT_PREFERENCES: DesktopPreferences = {
  theme: 'system',
  confirmOnClose: true,
  openStartPage: true,
  checkUpdates: false,
  defaultProjectName: '',
  extractDirectory: '',
};

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 1000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  background: 'rgba(15, 23, 42, 0.45)',
};

const dialogStyle: CSSProperties = {
  width: 'min(480px, 100%)',
  maxHeight: '90vh',
  overflowY: 'auto',
  boxSizing: 'border-box',
  padding: 22,
  borderRadius: 8,
  border: '1px solid var(--border, #d7dce2)',
  background: 'var(--panel, #ffffff)',
  color: 'var(--text, #1f2937)',
  boxShadow: '0 18px 50px rgba(15, 23, 42, 0.25)',
};

const formStyle: CSSProperties = { display: 'grid', gap: 13 };

const labelStyle: CSSProperties = {
  display: 'grid',
  gap: 5,
  fontSize: 13,
  fontWeight: 600,
};

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 10px',
  border: '1px solid var(--border, #c8cfd8)',
  borderRadius: 4,
  background: 'var(--input-bg, #ffffff)',
  color: 'inherit',
  font: 'inherit',
  fontWeight: 400,
};

const checkLabelStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 13,
};

const primaryButtonStyle: CSSProperties = {
  padding: '8px 16px',
  borderRadius: 4,
  border: '1px solid var(--accent, #2563eb)',
  background: 'var(--accent, #2563eb)',
  color: 'var(--accent-contrast, #ffffff)',
  font: 'inherit',
  fontWeight: 600,
};

const secondaryButtonStyle: CSSProperties = {
  padding: '8px 16px',
  borderRadius: 4,
  border: '1px solid var(--border, #c8cfd8)',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function responseError(
  response: Response,
  payload: unknown,
  fallback: string,
): string {
  if (isRecord(payload) && typeof payload.detail === 'string') {
    const detail = payload.detail.trim();
    if (detail) return detail;
  }
  return `${fallback} (${response.status})`;
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function parsePreferences(payload: unknown): DesktopPreferences {
  const value = isRecord(payload) ? payload : {};
  const theme =
    value.theme === 'light' || value.theme === 'dark' ? value.theme : 'system';

  return {
    theme,
    confirmOnClose:
      typeof value.confirmOnClose === 'boolean'
        ? value.confirmOnClose
        : DEFAULT_PREFERENCES.confirmOnClose,
    openStartPage:
      typeof value.openStartPage === 'boolean'
        ? value.openStartPage
        : DEFAULT_PREFERENCES.openStartPage,
    checkUpdates:
      typeof value.checkUpdates === 'boolean'
        ? value.checkUpdates
        : DEFAULT_PREFERENCES.checkUpdates,
    defaultProjectName:
      typeof value.defaultProjectName === 'string'
        ? value.defaultProjectName
        : '',
    extractDirectory:
      typeof value.extractDirectory === 'string' ? value.extractDirectory : '',
  };
}

export function PreferencesDialog({
  open,
  onClose,
}: PreferencesDialogProps): ReactElement | null {
  const id = useId();
  const [preferences, setPreferences] = useState<DesktopPreferences>(
    DEFAULT_PREFERENCES,
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = loading || saving;

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;

    let active = true;
    setPreferences({ ...DEFAULT_PREFERENCES });
    setLoading(true);
    setSaving(false);
    setError(null);

    async function load(): Promise<void> {
      try {
        const response = await fetch('/api/desktop/preferences');
        const payload = await readJson(response);
        if (!response.ok) {
          throw new Error(
            responseError(response, payload, 'Unable to load preferences'),
          );
        }
        if (active) setPreferences(parsePreferences(payload));
      } catch (cause: unknown) {
        if (active) {
          setError(errorMessage(cause, 'Unable to load preferences'));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  function update<K extends keyof DesktopPreferences>(
    key: K,
    value: DesktopPreferences[K],
  ): void {
    setPreferences((current) => {
      const next = { ...current };
      next[key] = value;
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;

    setSaving(true);
    setError(null);
    let saved = false;

    try {
      const response = await fetch('/api/desktop/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(preferences),
      });
      const payload = await readJson(response);
      if (!response.ok) {
        setError(responseError(response, payload, 'Unable to save preferences'));
        return;
      }
      saved = true;
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Unable to save preferences'));
    } finally {
      setSaving(false);
    }

    if (saved) onClose();
  }

  const titleId = `${id}-title`;

  return (
    <div className="desktop-preferences-overlay" style={overlayStyle}>
      <section
        className="desktop-preferences-dialog"
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} style={{ margin: '0 0 18px', fontSize: 20 }}>
          Preferences
        </h2>
        <form onSubmit={submit} style={formStyle} aria-busy={busy}>
          {loading && (
            <p role="status" style={{ margin: 0 }}>
              Loading preferences…
            </p>
          )}

          <label htmlFor={`${id}-theme`} style={labelStyle}>
            Theme
            <select
              id={`${id}-theme`}
              style={inputStyle}
              value={preferences.theme}
              disabled={busy}
              onChange={(event) => {
                update('theme', event.target.value as DesktopTheme);
              }}
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>

          <label style={checkLabelStyle}>
            <input
              type="checkbox"
              checked={preferences.confirmOnClose}
              disabled={busy}
              onChange={(event) =>
                update('confirmOnClose', event.target.checked)
              }
            />
            Confirm on close
          </label>

          <label style={checkLabelStyle}>
            <input
              type="checkbox"
              checked={preferences.openStartPage}
              disabled={busy}
              onChange={(event) =>
                update('openStartPage', event.target.checked)
              }
            />
            Show start page on launch
          </label>

          <label style={checkLabelStyle}>
            <input
              type="checkbox"
              checked={preferences.checkUpdates}
              disabled={busy}
              onChange={(event) => update('checkUpdates', event.target.checked)}
            />
            Check for updates
          </label>

          <label htmlFor={`${id}-project`} style={labelStyle}>
            Default project name
            <input
              id={`${id}-project`}
              style={inputStyle}
              type="text"
              autoComplete="off"
              value={preferences.defaultProjectName}
              disabled={busy}
              onChange={(event) =>
                update('defaultProjectName', event.target.value)
              }
            />
          </label>

          <label htmlFor={`${id}-extracts`} style={labelStyle}>
            Extract directory
            <input
              id={`${id}-extracts`}
              style={inputStyle}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={preferences.extractDirectory}
              disabled={busy}
              onChange={(event) =>
                update('extractDirectory', event.target.value)
              }
            />
          </label>

          {error && (
            <p
              role="alert"
              style={{
                margin: 0,
                color: 'var(--danger, #b91c1c)',
                fontSize: 13,
              }}
            >
              {error}
            </p>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryButtonStyle} onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              style={{
                ...primaryButtonStyle,
                opacity: busy ? 0.7 : 1,
                cursor: busy ? 'wait' : 'pointer',
              }}
              disabled={busy}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
