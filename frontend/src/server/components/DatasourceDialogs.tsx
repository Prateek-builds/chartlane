// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { serverApi } from '../serverApi';
import type { JobRun, ScheduleRow, TaskRow } from '../jobsTypes';
import { ConfirmDialog } from './ConfirmDialog';
import { TagEditorDialog } from './TagEditorDialog';
import { Dialog } from './Dialog';
import { useToast } from './Toast';
import '../styles/datasourcedialogs.css';

export type RefreshMode = 'full' | 'incremental';

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

function ModeFields({
  mode,
  onMode,
  keyValue,
  onKey,
  disabled,
}: {
  mode: RefreshMode;
  onMode: (mode: RefreshMode) => void;
  keyValue: string;
  onKey: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <>
      <fieldset className="srv-dsd-fieldset" disabled={disabled}>
        <legend>Refresh type</legend>
        <label className="srv-dsd-radio">
          <input type="radio" name={`${id}-mode`} data-testid="extract-mode-full" checked={mode === 'full'} onChange={() => onMode('full')} />
          <span>Full refresh</span>
        </label>
        <label className="srv-dsd-radio">
          <input type="radio" name={`${id}-mode`} data-testid="extract-mode-incremental" checked={mode === 'incremental'} onChange={() => onMode('incremental')} />
          <span>Incremental refresh</span>
        </label>
      </fieldset>
      {mode === 'incremental' && (
        <div className="srv-dsd-field">
          <label htmlFor={`${id}-key`}>Key column</label>
          <input id={`${id}-key`} data-testid="extract-key" type="text" value={keyValue} placeholder="Column that identifies new rows" autoComplete="off" disabled={disabled} onChange={(event) => onKey(event.target.value)} />
        </div>
      )}
    </>
  );
}

function Footer({ onCancel, submitLabel, busy, canSubmit, formId, testId }: { onCancel: () => void; submitLabel: string; busy: boolean; canSubmit: boolean; formId: string; testId: string }) {
  return (
    <>
      <button type="button" className="srv-btn srv-btn-quiet" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" form={formId} className="srv-btn srv-btn-primary" data-testid={testId} disabled={busy || !canSubmit}>
        {busy ? 'Working…' : submitLabel}
      </button>
    </>
  );
}

/** Actions > Extract Refresh Schedules… / the "Schedule refresh" button: schedule a recurring extract refresh. */
export function ExtractScheduleDialog({ datasourceId, onClose, onSaved }: { datasourceId: number; onClose: () => void; onSaved?: () => void }) {
  const { show } = useToast();
  const formId = useId();
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scheduleId, setScheduleId] = useState('');
  const [mode, setMode] = useState<RefreshMode>('full');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => serverApi.schedules())
      .then((rows) => {
        if (!active) return;
        const list = Array.isArray(rows) ? rows.filter((row) => row.enabled) : [];
        setSchedules(list);
        setScheduleId(list[0] ? String(list[0].id) : '');
      })
      .catch((cause: unknown) => active && setError(errorMessage(cause, 'Unable to load schedules.')))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy || !scheduleId) return;
    setBusy(true);
    try {
      await serverApi.createTask({
        kind: 'extract_refresh',
        targetType: 'datasource',
        targetId: datasourceId,
        scheduleId: Number(scheduleId),
        params: { mode, key: mode === 'incremental' ? key.trim() : '' },
      });
      show('Extract refresh scheduled.', 'success');
      onSaved?.();
      onClose();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Unable to schedule extract refresh.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Schedule Extract Refresh" onClose={onClose} footer={<Footer onCancel={onClose} submitLabel="Save" busy={busy} canSubmit={!loading && scheduleId !== '' && (mode === 'full' || key.trim() !== '')} formId={formId} testId="extract-save" />}>
      <form id={formId} data-testid="extract-schedule-form" className="srv-dsd-form" onSubmit={(event) => void save(event)}>
        <div className="srv-dsd-field">
          <label htmlFor={`${formId}-schedule`}>Schedule</label>
          <select id={`${formId}-schedule`} data-testid="extract-schedule-select" value={scheduleId} disabled={loading || busy} onChange={(event) => setScheduleId(event.target.value)}>
            <option value="">{loading ? 'Loading schedules…' : 'Select a schedule'}</option>
            {schedules.map((schedule) => (
              <option key={schedule.id} value={String(schedule.id)}>
                {schedule.name}
              </option>
            ))}
          </select>
        </div>
        <ModeFields mode={mode} onMode={setMode} keyValue={key} onKey={setKey} disabled={busy} />
        {!loading && error === null && schedules.length === 0 && <p className="srv-muted">No schedules are available.</p>}
        {error !== null && <p className="srv-error" role="alert" data-testid="extract-dialog-error">{error}</p>}
      </form>
    </Dialog>
  );
}

/** Actions > Refresh Extracts…: run an extract refresh now. */
export function RefreshExtractsDialog({ datasourceId, onClose, onQueued }: { datasourceId: number; onClose: () => void; onQueued: (job: JobRun, mode: RefreshMode) => void }) {
  const { show } = useToast();
  const formId = useId();
  const [mode, setMode] = useState<RefreshMode>('full');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const job = await serverApi.refreshDatasource(datasourceId, { mode, ...(mode === 'incremental' ? { key: key.trim() } : {}) });
      show('Extract refresh queued.', 'success');
      onQueued(job, mode);
      onClose();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Unable to start the extract refresh.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Refresh Extracts" onClose={onClose} footer={<Footer onCancel={onClose} submitLabel="Refresh now" busy={busy} canSubmit={mode === 'full' || key.trim() !== ''} formId={formId} testId="refresh-run" />}>
      <form id={formId} data-testid="refresh-form" className="srv-dsd-form" onSubmit={(event) => void run(event)}>
        <p className="srv-muted">Refresh the extract of this data source now.</p>
        <ModeFields mode={mode} onMode={setMode} keyValue={key} onKey={setKey} disabled={busy} />
        {error !== null && <p className="srv-error" role="alert" data-testid="refresh-error">{error}</p>}
      </form>
    </Dialog>
  );
}

/** Actions > Extract Refresh Schedules…: the schedules that refresh this data source, with Delete. */
export function ExtractSchedulesDialog({ datasourceId, onClose }: { datasourceId: number; onClose: () => void }) {
  const { show } = useToast();
  const [tasks, setTasks] = useState<TaskRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<TaskRow | null>(null);

  function load(): void {
    Promise.resolve()
      .then(() => serverApi.tasks({ kind: 'extract_refresh' }))
      .then((rows) => setTasks((Array.isArray(rows) ? rows : []).filter((task) => task.targetType === 'datasource' && task.targetId === datasourceId)))
      .catch((cause: unknown) => setError(errorMessage(cause, 'Unable to load the schedules.')));
  }

  useEffect(load, [datasourceId]);

  async function remove(task: TaskRow): Promise<void> {
    try {
      await serverApi.deleteTask(task.id);
      show('Schedule removed.', 'success');
      load();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Unable to remove the schedule.'));
    }
  }

  return (
    <>
      <Dialog title="Extract Refresh Schedules" onClose={onClose} footer={<button type="button" className="srv-btn srv-btn-primary" data-testid="schedules-close" onClick={onClose}>Close</button>}>
        <div data-testid="extract-schedules-dialog">
          {error !== null && <p className="srv-error" role="alert">{error}</p>}
          {tasks === null && error === null && <p className="srv-muted" role="status">Loading…</p>}
          {tasks !== null && tasks.length === 0 && <p className="srv-muted" data-testid="extract-schedules-empty">No extract refresh schedules for this data source.</p>}
          {tasks !== null && tasks.length > 0 && (
            <table className="srv-dsd-table">
              <thead>
                <tr><th scope="col">Schedule</th><th scope="col">Type</th><th scope="col">Next run</th><th scope="col"><span className="srv-dsd-hidden">Actions</span></th></tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id} data-testid={`extract-schedule-row-${task.id}`}>
                    <td>{task.scheduleName ?? '—'}</td>
                    <td>{task.params.mode === 'incremental' ? 'Incremental refresh' : 'Full refresh'}</td>
                    <td>{task.nextRunAt ? new Date(task.nextRunAt).toLocaleString() : '—'}</td>
                    <td><button type="button" className="srv-btn srv-btn-danger" data-testid={`extract-schedule-delete-${task.id}`} onClick={() => setConfirm(task)}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Dialog>
      {confirm !== null && (
        <ConfirmDialog title="Delete schedule?" message={`Stop refreshing this data source on "${confirm.scheduleName ?? 'this schedule'}"?`} confirmLabel="Delete" danger onCancel={() => setConfirm(null)} onConfirm={() => { const target = confirm; setConfirm(null); void remove(target); }} />
      )}
    </>
  );
}

/** Actions > Tags…: edit the tags of the data source. */
export function TagsDialog({ datasourceId, tags, onClose, onSaved }: { datasourceId: number; tags: string[]; onClose: () => void; onSaved: () => void }) {
  return (
    <TagEditorDialog
      tags={tags}
      save={(next) => serverApi.patchDatasource(datasourceId, { tags: next })}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

/** Actions > Edit Connection…: edit the stored connection description (server, database, credentials reference). */
export function EditConnectionDialog({ datasourceId, onClose, onSaved }: { datasourceId: number; onClose: () => void; onSaved: () => void }) {
  const { show } = useToast();
  const formId = useId();
  const [content, setContent] = useState<Record<string, unknown> | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => serverApi.datasourceContent(datasourceId))
      .then((loaded) => {
        if (!active) return;
        setContent(loaded);
        setText(JSON.stringify((loaded as { connection?: unknown }).connection ?? {}, null, 2));
      })
      .catch((cause: unknown) => active && setError(errorMessage(cause, 'Unable to load the connection.')));
    return () => {
      active = false;
    };
  }, [datasourceId]);

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy || content === null) return;
    let connection: unknown;
    try {
      connection = JSON.parse(text);
    } catch {
      setError('The connection must be valid JSON.');
      return;
    }
    if (connection === null || typeof connection !== 'object' || Array.isArray(connection)) {
      setError('The connection must be a JSON object.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await serverApi.saveDatasourceContent(datasourceId, { ...content, connection }, 'Connection edited in the server UI');
      show('Connection saved as a new revision.', 'success');
      onSaved();
      onClose();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Unable to save the connection.'));
    } finally {
      setBusy(false);
    }
  }

  const body: ReactNode = (
    <form id={formId} className="srv-dsd-form" data-testid="connection-form" onSubmit={(event) => void save(event)}>
      <div className="srv-dsd-field">
        <label htmlFor={`${formId}-connection`}>Connection (JSON)</label>
        <textarea id={`${formId}-connection`} data-testid="connection-text" rows={10} spellCheck={false} value={text} disabled={busy || content === null} onChange={(event) => setText(event.target.value)} />
      </div>
      <p className="srv-muted">Saving publishes a new revision of the data source. Passwords are not shown here: they stay in the encrypted credentials store.</p>
      {error !== null && <p className="srv-error" role="alert" data-testid="connection-error">{error}</p>}
    </form>
  );

  return (
    <Dialog title="Edit Connection" onClose={onClose} wide footer={<Footer onCancel={onClose} submitLabel="Save" busy={busy} canSubmit={content !== null} formId={formId} testId="connection-save" />}>
      {body}
    </Dialog>
  );
}
