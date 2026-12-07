// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';

export interface AboutInfo {
  name: string;
  version: string;
  python: string;
  platform: string;
  home: string;
  copyright: string;
}

export interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
}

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

const primaryButtonStyle: CSSProperties = {
  padding: '8px 16px',
  borderRadius: 4,
  border: '1px solid var(--accent, #2563eb)',
  background: 'var(--accent, #2563eb)',
  color: 'var(--accent-contrast, #ffffff)',
  font: 'inherit',
  fontWeight: 600,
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

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseAbout(payload: unknown): AboutInfo {
  const value = isRecord(payload) ? payload : {};
  return {
    name: text(value.name) || 'ChartLane Desktop',
    version: text(value.version),
    python: text(value.python),
    platform: text(value.platform),
    home: text(value.home),
    copyright: text(value.copyright),
  };
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value: string;
}): ReactElement {
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'baseline' }}>
      <dt
        style={{
          width: 105,
          flex: '0 0 105px',
          fontWeight: 600,
          fontSize: 13,
        }}
      >
        {label}
      </dt>
      <dd
        style={{
          margin: 0,
          minWidth: 0,
          fontSize: 13,
          overflowWrap: 'anywhere',
        }}
      >
        {value || '—'}
      </dd>
    </div>
  );
}

export function AboutDialog({
  open,
  onClose,
}: AboutDialogProps): ReactElement | null {
  const id = useId();
  const [about, setAbout] = useState<AboutInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setAbout(null);
    setLoading(true);
    setError(null);

    async function load(): Promise<void> {
      try {
        const response = await fetch('/api/desktop/about');
        const payload = await readJson(response);
        if (!response.ok) {
          throw new Error(
            responseError(
              response,
              payload,
              'Unable to load application information',
            ),
          );
        }
        if (active) setAbout(parseAbout(payload));
      } catch (cause: unknown) {
        if (active) {
          setError(
            cause instanceof Error && cause.message
              ? cause.message
              : 'Unable to load application information',
          );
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
  const titleId = `${id}-title`;

  return (
    <div className="desktop-about-overlay" style={overlayStyle}>
      <section
        className="desktop-about-dialog"
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={loading}
      >
        <h2 id={titleId} style={{ margin: '0 0 18px', fontSize: 20 }}>
          About ChartLane Desktop
        </h2>

        {loading && (
          <p role="status" style={{ margin: '0 0 16px' }}>
            Loading…
          </p>
        )}

        {error && (
          <p
            role="alert"
            style={{
              margin: '0 0 16px',
              color: 'var(--danger, #b91c1c)',
              fontSize: 13,
            }}
          >
            {error}
          </p>
        )}

        {about && (
          <dl style={{ margin: '0 0 20px', display: 'grid', gap: 11 }}>
            <DetailRow label="Name" value={about.name} />
            <DetailRow label="Version" value={about.version} />
            <DetailRow label="Python" value={about.python} />
            <DetailRow label="Platform" value={about.platform} />
            <DetailRow label="Data folder" value={about.home} />
            <DetailRow label="Copyright" value={about.copyright} />
          </dl>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            style={primaryButtonStyle}
            onClick={onClose}
            autoFocus
          >
            Close
          </button>
        </div>
      </section>
    </div>
  );
}
