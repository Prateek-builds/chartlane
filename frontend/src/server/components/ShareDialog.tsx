// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, serverApi } from '../serverApi';
import { Dialog } from './Dialog';

export interface ShareDialogProps {
  workbookId: number;
  workbookName: string;
  view: string;
  /** The ShareView capability: without it the invite field is disabled. */
  canShare: boolean;
  onEmbed?: () => void;
  onClose: () => void;
}

const STATUS_TEXT: Record<string, string> = {
  sent: 'Invitation sent',
  no_access: 'No permission to see this workbook',
  no_email: 'No email address on file',
  unknown: 'Not a user of this site',
};

export function shareLink(workbookId: number, view: string): string {
  return `${window.location.origin}/server#/workbooks/${workbookId}/v/${encodeURIComponent(view)}`;
}

function splitRecipients(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function ShareDialog({
  workbookId,
  workbookName,
  view,
  canShare,
  onEmbed,
  onClose,
}: ShareDialogProps) {
  const id = useId();
  const link = shareLink(workbookId, view);
  const [copied, setCopied] = useState(false);
  const [people, setPeople] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Array<{ recipient: string; status: string }>>([]);

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
      window.prompt('Copy this link', link);
    }
  }

  async function invite(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const recipients = splitRecipients(people);
    if (recipients.length === 0 || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await serverApi.shareView(workbookId, {
        view,
        recipients,
        ...(message.trim() ? { message: message.trim() } : {}),
      });
      setResults(response.results);
      if (response.results.every((row) => row.status === 'sent')) {
        setPeople('');
        setMessage('');
      }
    } catch (cause: unknown) {
      setError(
        cause instanceof ApiError || cause instanceof Error
          ? cause.message
          : 'Could not send the invitation',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Share ${workbookName}`}
      onClose={onClose}
      footer={
        <button type="button" className="srv-button" data-testid="share-close" onClick={onClose}>
          Close
        </button>
      }
    >
      <div data-testid="share-dialog">
        <label htmlFor={`${id}-link`}>Link to this view</label>
        <div className="srv-share-row">
          <input
            id={`${id}-link`}
            data-testid="share-link"
            type="text"
            readOnly
            value={link}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button type="button" className="srv-button srv-button-primary" data-testid="share-copy" onClick={() => void copyLink()}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>

        <form onSubmit={(event) => void invite(event)} className="srv-share-invite">
          <label htmlFor={`${id}-people`}>Invite people</label>
          <input
            id={`${id}-people`}
            data-testid="share-people"
            type="text"
            placeholder="Usernames or email addresses, separated by commas"
            disabled={!canShare || busy}
            value={people}
            onChange={(event) => setPeople(event.target.value)}
          />
          <label htmlFor={`${id}-message`}>Message (optional)</label>
          <textarea
            id={`${id}-message`}
            data-testid="share-message"
            rows={3}
            disabled={!canShare || busy}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          {!canShare && (
            <p className="srv-muted" data-testid="share-no-permission">
              You do not have permission to share this view.
            </p>
          )}
          <button
            type="submit"
            className="srv-button srv-button-primary"
            data-testid="share-send"
            disabled={!canShare || busy || splitRecipients(people).length === 0}
          >
            {busy ? 'Sending…' : 'Send invitation'}
          </button>
        </form>

        {error !== null && (
          <p className="srv-error" role="alert" data-testid="share-error">
            {error}
          </p>
        )}
        {results.length > 0 && (
          <ul className="srv-share-results" data-testid="share-results">
            {results.map((row) => (
              <li key={row.recipient} data-status={row.status}>
                {row.recipient}: {STATUS_TEXT[row.status] ?? row.status}
              </li>
            ))}
          </ul>
        )}

        {onEmbed && (
          <p>
            <button type="button" className="srv-link-button" data-testid="share-embed" onClick={onEmbed}>
              Get embed code
            </button>
          </p>
        )}
      </div>
    </Dialog>
  );
}
