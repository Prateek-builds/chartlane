// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Fragment } from 'react';
import type { ReactNode } from 'react';
import type { Zone2 } from './spec2';

export interface ObjectBodyProps {
  zone: Zone2;
  hidden: Set<string>;
  onToggle: (zoneId: string) => void;
  onNavigate: (target: { sheet?: string; dashboard?: string }) => void;
  onDownload: (zone: Zone2) => void;
  /** Values for <Sheet Name>, <Dashboard Name>, <Page Name> in text zones. */
  tokens?: Record<string, string>;
}

function linkifyLine(line: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const urlPattern = /https?:\/\/[^\s]+/gi;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = urlPattern.exec(line)) !== null) {
    if (match.index > cursor) {
      nodes.push(line.slice(cursor, match.index));
    }

    const url = match[0];
    nodes.push(
      <a
        key={`url-${match.index}`}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
      >
        {url}
      </a>,
    );
    cursor = match.index + url.length;
  }

  if (cursor < line.length) {
    nodes.push(line.slice(cursor));
  }

  return nodes;
}

/** Replace Tableau-style <Sheet Name>, <Dashboard Name>, <Page Name> tokens in dashboard text. */
export function fillTextTokens(text: string, tokens?: Record<string, string>): string {
  if (!tokens) return text;
  return text.replace(/<(Sheet Name|Dashboard Name|Page Name)>/gi, (match, key: string) => {
    const found = Object.entries(tokens).find(([name]) => name.toLowerCase() === key.toLowerCase());
    return found ? found[1] : match;
  });
}

function getHostName(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

export function ObjectBody({
  zone,
  hidden,
  onToggle,
  onNavigate,
  onDownload,
  tokens,
}: ObjectBodyProps) {
  switch (zone.type) {
    case 'text': {
      const lines = fillTextTokens(zone.text ?? '', tokens).split('\n');
      const runs = Array.isArray(zone.runs) ? zone.runs : [];

      return (
        <div
          style={{
            fontSize: zone.fontSize ?? 12,
            fontWeight: zone.bold ? 'bold' : undefined,
            fontStyle: zone.italic ? 'italic' : undefined,
            color: zone.color,
            textAlign: zone.align ?? 'left',
            textDecoration: zone.underline ? 'underline' : undefined,
            height: '100%',
            boxSizing: 'border-box',
            padding: 4,
            overflow: 'hidden',
            whiteSpace: 'pre-wrap',
          }}
        >
          {runs.length > 0
            ? runs.map((run, runIndex) => (
                <span
                  key={`run-${runIndex}`}
                  style={{
                    fontSize: run.fontSize ?? zone.fontSize ?? 12,
                    fontWeight: (run.bold ?? zone.bold)
                      ? 'bold'
                      : 'normal',
                    fontStyle: (run.italic ?? zone.italic)
                      ? 'italic'
                      : 'normal',
                    color: run.color ?? zone.color,
                  }}
                >
                  {linkifyLine(fillTextTokens(run.text, tokens))}
                </span>
              ))
            : lines.map((line, lineIndex) => (
                <Fragment key={`line-${lineIndex}`}>
                  {lineIndex > 0 ? <br /> : null}
                  {linkifyLine(line)}
                </Fragment>
              ))}
        </div>
      );
    }

    case 'image': {
      const objectFit =
        zone.fit === 'fit_width' || zone.fit === 'fit_height'
          ? 'cover'
          : 'contain';

      const content = zone.src ? (
        <img
          src={zone.src}
          alt={zone.alt ?? zone.title ?? ''}
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            objectFit,
          }}
        />
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minWidth: 80,
            minHeight: 48,
            padding: 12,
            boxSizing: 'border-box',
            border: '1px dashed #9ca3af',
            background: '#f3f4f6',
            color: '#6b7280',
          }}
        >
          Image
        </div>
      );

      if (zone.target?.url) {
        return (
          <a
            href={zone.target.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'block' }}
          >
            {content}
          </a>
        );
      }

      return content;
    }

    case 'web': {
      if (!zone.url) {
        return (
          <div
            style={{
              padding: 12,
              border: '1px solid #d1d5db',
              borderRadius: 6,
              background: '#f9fafb',
              color: '#6b7280',
            }}
          >
            No web page URL
          </div>
        );
      }

      return (
        <div
          style={{
            padding: 12,
            border: '1px solid #d1d5db',
            borderRadius: 6,
            background: '#f9fafb',
          }}
        >
          <div style={{ marginBottom: 8, fontWeight: 600 }}>
            {getHostName(zone.url)}
          </div>
          <a
            href={zone.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open page
          </a>
        </div>
      );
    }

    case 'blank':
      return <div />;

    case 'button': {
      const target = zone.target;
      const hasToggle = Boolean(zone.toggles);
      const hasNavigation = Boolean(target?.sheet || target?.dashboard);
      const hasAction = hasToggle || hasNavigation || Boolean(target?.url);

      return (
        <button
          type="button"
          disabled={!hasAction}
          title={hasAction ? zone.tooltip : 'No target'}
          aria-pressed={
            zone.toggles ? !hidden.has(zone.toggles) : undefined
          }
          onClick={() => {
            if (zone.toggles) {
              onToggle(zone.toggles);
              return;
            }

            if (target?.sheet || target?.dashboard) {
              onNavigate({
                sheet: target.sheet,
                dashboard: target.dashboard,
              });
              return;
            }

            if (target?.url) {
              window.open(target.url, '_blank', 'noopener,noreferrer');
            }
          }}
          style={{
            padding: '6px 12px',
            cursor: hasAction ? 'pointer' : 'not-allowed',
          }}
        >
          {zone.label || zone.text || 'Button'}
        </button>
      );
    }

    case 'download':
      return (
        <button
          type="button"
          onClick={() => onDownload(zone)}
          title={zone.tooltip}
          style={{ padding: '6px 12px', cursor: 'pointer' }}
        >
          {zone.label || 'Download'}
        </button>
      );

    case 'extension': {
      const detail = zone.raw || zone.label;

      return (
        <div
          data-testid={`ext-${zone.id}`}
          style={{
            padding: 12,
            border: '1px solid #f59e0b',
            borderRadius: 4,
            background: '#fffbeb',
            color: '#92400e',
          }}
        >
          <div style={{ fontWeight: 600 }}>Extension not supported</div>
          {detail ? (
            <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
              {detail}
            </div>
          ) : null}
        </div>
      );
    }

    case 'unsupported':
      return (
        <div
          style={{
            padding: 12,
            border: '1px solid #ef4444',
            borderRadius: 4,
            background: '#fef2f2',
            color: '#991b1b',
          }}
        >
          <div style={{ fontWeight: 600 }}>Unsupported object</div>
          {zone.raw ? (
            <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
              {zone.raw}
            </div>
          ) : null}
        </div>
      );

    case 'sheet':
    case 'filter':
    case 'parameter':
    case 'legend':
    case 'container':
      return null;

    default:
      return null;
  }
}
