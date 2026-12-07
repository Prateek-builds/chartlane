// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Dialog } from './Dialog';
import { useToast } from './Toast';

export function parseTags(text: string): string[] {
  return Array.from(new Set(text.split(',').map((tag) => tag.trim()).filter((tag) => tag.length > 0)));
}

/** Add or remove the tags of a workbook, view or data source: one comma separated field, removable chips. */
export function TagEditorDialog({
  title = 'Tags',
  tags,
  save,
  onClose,
  onSaved,
}: {
  title?: string;
  tags: string[];
  save: (tags: string[]) => Promise<unknown>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { show } = useToast();
  const formId = useId();
  const [current, setCurrent] = useState<string[]>(tags);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addDraft(): string[] {
    const next = Array.from(new Set([...current, ...parseTags(draft)]));
    setCurrent(next);
    setDraft('');
    return next;
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const next = draft.trim() ? addDraft() : current;
    setBusy(true);
    try {
      await save(next);
      show('Tags saved.', 'success');
      onSaved();
      onClose();
    } catch (cause: unknown) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Unable to save the tags.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-btn srv-btn-quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="srv-btn srv-btn-primary" data-testid="tags-save" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form id={formId} className="srv-dsd-form" data-testid="tags-form" onSubmit={(event) => void submit(event)}>
        <ul className="srv-tag-list" data-testid="tags-current">
          {current.length === 0 && <li className="srv-muted">No tags yet.</li>}
          {current.map((tag) => (
            <li key={tag} className="srv-tag">
              <span>{tag}</span>
              <button type="button" aria-label={`Remove tag ${tag}`} data-testid={`tag-remove-${tag}`} onClick={() => setCurrent(current.filter((other) => other !== tag))}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <div className="srv-dsd-field">
          <label htmlFor={`${formId}-tags`}>Add tags (separated by commas)</label>
          <input
            id={`${formId}-tags`}
            data-testid="tags-input"
            type="text"
            value={draft}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && draft.trim()) {
                event.preventDefault();
                addDraft();
              }
            }}
          />
        </div>
        {error !== null && (
          <p className="srv-error" role="alert" data-testid="tags-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

export function TagChips({ tags, testId, label }: { tags: string[]; testId?: string; label?: string }) {
  if (tags.length === 0) return null;
  return (
    <ul className="srv-tag-list srv-tag-list-inline" data-testid={testId} aria-label={label}>
      {tags.map((tag) => (
        <li key={tag} className="srv-tag">
          {tag}
        </li>
      ))}
    </ul>
  );
}

/** Actions > Edit Description…: the description of a workbook or data source. */
export function DescriptionDialog({
  description,
  save,
  onClose,
  onSaved,
}: {
  description: string;
  save: (description: string) => Promise<unknown>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { show } = useToast();
  const formId = useId();
  const [text, setText] = useState(description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await save(text.trim());
      show('Description saved.', 'success');
      onSaved();
      onClose();
    } catch (cause: unknown) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Unable to save the description.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Edit Description"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-btn srv-btn-quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="srv-btn srv-btn-primary" data-testid="description-save" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form id={formId} className="srv-dsd-form" data-testid="description-form" onSubmit={(event) => void submit(event)}>
        <div className="srv-dsd-field">
          <label htmlFor={`${formId}-text`}>Description</label>
          <textarea id={`${formId}-text`} data-testid="description-input" rows={5} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} />
        </div>
        {error !== null && (
          <p className="srv-error" role="alert" data-testid="description-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
