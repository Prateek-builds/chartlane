// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { serverApi } from '../serverApi';
import '../styles/import.css';

type Colour = 'green' | 'amber' | 'red';

type ReportEntry = {
  kind?: string;
  name?: string;
  status?: string;
  code?: string | null;
  message?: string | null;
};

type ImportReport = {
  status?: string;
  counts?: Partial<Record<Colour, number>>;
  entries?: ReportEntry[];
};

type SavedContent = {
  id: number | string;
  name?: string;
  views?: Array<{ name: string }>;
};

type ImportAnswer = {
  saved?: boolean;
  workbookName?: string;
  report?: ImportReport | null;
  workbook?: SavedContent;
  datasource?: SavedContent;
  detail?: unknown;
};

type SavedResult = {
  kind: 'workbook' | 'datasource';
  content: SavedContent;
};

type ImportDialogProps = {
  projectId: number;
  onClose: () => void;
  onSaved?: (workbook: SavedContent) => void;
};

type ChartLaneWorkbookContent = Record<string, unknown>;

const INVALID_WORKBOOK_MESSAGE = 'This file is not a ChartLane workbook';

function count(report: ImportReport, colour: Colour): number {
  return report.counts?.[colour] ?? 0;
}

function openHref(workbook: SavedContent): string {
  const base = `/?server=${workbook.id}`;
  const firstView = workbook.views?.[0]?.name;
  return firstView ? `${base}&view=${encodeURIComponent(firstView)}` : base;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Import failed';
}

function isJsonFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.json');
}

function isChartLaneWorkbook(value: unknown): value is ChartLaneWorkbookContent {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const sheets = (value as { sheets?: unknown }).sheets;
  return sheets !== null && typeof sheets === 'object';
}

function workbookName(file: File): string {
  return file.name.replace(/\.json$/i, '');
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Unable to read file'));
    };
    reader.onabort = () => {
      reject(new Error('Unable to read file'));
    };
    reader.readAsText(file);
  });
}

export function ImportDialog({ projectId, onClose, onSaved }: ImportDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [jsonContent, setJsonContent] = useState<ChartLaneWorkbookContent | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [saved, setSaved] = useState<SavedResult | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(selected: File, commit: '0' | '1', replace: boolean): Promise<ImportAnswer> {
    const body = new FormData();
    body.append('file', selected);
    body.append('projectId', String(projectId));
    body.append('commit', commit);
    if (commit === '1') body.append('overwrite', replace ? '1' : '0');

    const response = await fetch('/api/server/workbooks/import', {
      method: 'POST',
      body,
      headers: { 'X-ChartLane-Client': 'web' },
      credentials: 'same-origin',
    });
    const data = ((await response.json().catch(() => ({}))) ?? {}) as ImportAnswer;
    if (!response.ok) {
      const detail = typeof data.detail === 'string' && data.detail ? data.detail : 'Import failed';
      throw new Error(detail);
    }
    return data;
  }

  async function preview(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const selected = event.target.files?.[0];
    if (!selected) return;
    setFile(selected);
    setJsonContent(null);
    setReport(null);
    setSaved(null);
    setError(null);
    setBusy(true);
    try {
      if (isJsonFile(selected)) {
        const parsed: unknown = JSON.parse(await readFileText(selected));
        if (!isChartLaneWorkbook(parsed)) {
          throw new Error(INVALID_WORKBOOK_MESSAGE);
        }
        setJsonContent(parsed);
      } else {
        const answer = await post(selected, '0', false);
        setReport(answer.report ?? null);
      }
    } catch (cause) {
      setReport(null);
      if (isJsonFile(selected)) {
        setJsonContent(null);
        setError(INVALID_WORKBOOK_MESSAGE);
      } else {
        setError(errorMessage(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  async function commit(): Promise<void> {
    if (!file || busy) return;
    setError(null);
    setSaved(null);
    setBusy(true);
    try {
      if (isJsonFile(file)) {
        if (!jsonContent) {
          setError(INVALID_WORKBOOK_MESSAGE);
          return;
        }
        const workbook = await serverApi.publishWorkbook({
          name: workbookName(file),
          projectId,
          content: jsonContent,
          overwrite,
        });
        setSaved({ kind: 'workbook', content: workbook });
        onSaved?.(workbook);
      } else {
        const answer = await post(file, '1', overwrite);
        if (answer.report) setReport(answer.report);
        if (answer.saved && answer.workbook) {
          setSaved({ kind: 'workbook', content: answer.workbook });
          onSaved?.(answer.workbook);
        } else if (answer.saved && answer.datasource) {
          setSaved({ kind: 'datasource', content: answer.datasource });
        } else if (answer.saved) {
          setError('Import failed');
        }
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="srv-import-panel" aria-busy={busy}>
      <h2 className="srv-import-title">Upload workbook</h2>
      <input
        className="srv-import-file"
        data-testid="import-file"
        type="file"
        accept=".twb,.twbx,.tds,.tdsx,.json"
        disabled={busy}
        onChange={(event) => { void preview(event); }}
      />

      {error ? <p role="alert" className="srv-import-alert">{error}</p> : null}

      {report ? (
        <section className="srv-import-report" data-testid="import-report">
          <div className="srv-import-counts">
            {(['green', 'amber', 'red'] as Colour[]).map((colour) => (
              <span key={colour} className={`srv-import-count srv-import-count-${colour}`}>
                {count(report, colour)} {colour}
              </span>
            ))}
          </div>
          <ul className="srv-import-entries">
            {(report.entries ?? []).filter((entry) => entry.status !== 'green').map((entry, index) => (
              <li className="srv-import-entry" data-testid="import-entry" key={`${entry.kind ?? 'entry'}-${index}`}>
                <div className="srv-import-entry-head">
                  <span className="srv-import-entry-kind">{entry.kind}</span>
                  <strong className="srv-import-entry-name">{entry.name}</strong>
                </div>
                {entry.code ? <code className="srv-import-entry-code">{entry.code}</code> : null}
                {entry.message ? <p className="srv-import-entry-message">{entry.message}</p> : null}
              </li>
            ))}
          </ul>
          {count(report, 'green') > 0 ? (
            <p className="srv-import-green">{count(report, 'green')} more green elements</p>
          ) : null}
        </section>
      ) : null}

      <label className="srv-import-replace">
        Replace if it exists
        <input
          type="checkbox"
          checked={overwrite}
          onChange={(event) => setOverwrite(event.target.checked)}
        />
      </label>

      <div className="srv-import-actions">
        <button
          type="button"
          className="srv-import-action srv-import-action-primary"
          disabled={busy || !file}
          onClick={() => { void commit(); }}
        >
          Import
        </button>
        <button type="button" className="srv-import-action" onClick={onClose}>
          Cancel
        </button>
      </div>

      {saved ? (
        <div className="srv-import-saved">
          <div className="srv-import-links">
            {saved.kind === 'workbook' ? (
              <a className="srv-import-link" href={openHref(saved.content)}>Open</a>
            ) : null}
            <a
              className="srv-import-link"
              href={saved.kind === 'workbook'
                ? `/server#/workbooks/${saved.content.id}`
                : `/server#/datasources/${saved.content.id}`}
            >
              View
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ImportButton({ projectId }: { projectId: number | null }) {
  const [open, setOpen] = useState(false);
  if (projectId === null) return null;

  return (
    <>
      <button
        type="button"
        className="srv-import-button"
        data-testid="upload-workbook"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        Upload workbook
      </button>
      {open ? (
        <div className="srv-import-backdrop">
          <div className="srv-import-dialog" role="dialog" aria-modal="true" aria-label="Upload workbook">
            <ImportDialog projectId={projectId} onClose={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
    </>
  );
}
