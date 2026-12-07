// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import { serverApi } from '../serverApi';
import type { ContentKind, Revision } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import '../styles/revision.css';

export interface RevisionHistoryProps {
  kind: ContentKind;
  itemId: number;
  canRestore: boolean;
  canDownload: boolean;
  onClose: () => void;
  onRestored: () => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatWhen(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const digits = unitIndex === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unitIndex] ?? 'TB'}`;
}

export function RevisionHistory({
  kind,
  itemId,
  canRestore,
  canDownload,
  onClose,
  onRestored,
}: RevisionHistoryProps) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);
  const requestSequence = useRef(0);

  const loadRevisions = useCallback(async (): Promise<void> => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError(null);

    try {
      const result = await serverApi.revisions(itemId, kind);
      if (sequence !== requestSequence.current) return;
      setRevisions([...result].sort((a, b) => b.number - a.number));
    } catch (cause) {
      if (sequence !== requestSequence.current) return;
      setRevisions([]);
      setError(errorMessage(cause, 'Unable to load revisions.'));
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, [itemId, kind]);

  useEffect(() => {
    setRestoreTarget(null);
    void loadRevisions();

    return () => {
      requestSequence.current += 1;
    };
  }, [loadRevisions]);

  async function confirmRestore(): Promise<void> {
    if (restoreTarget === null || restoring) return;

    const revisionNumber = restoreTarget;
    setRestoring(true);
    setError(null);

    try {
      await serverApi.restoreRevision(itemId, revisionNumber, kind);
      setRestoreTarget(null);
      await loadRevisions();
      onRestored();
    } catch (cause) {
      setRestoreTarget(null);
      setError(errorMessage(cause, 'Unable to restore the revision.'));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <>
      <Dialog title="Revision history" onClose={onClose}>
        <div className="srv-revision-history" data-testid="revision-history">
          {error && (
            <div className="srv-revision-error" role="alert" data-testid="revision-error">
              {error}
            </div>
          )}

          {loading ? (
            <p className="srv-revision-status" role="status" data-testid="revision-loading">
              Loading revisions…
            </p>
          ) : revisions.length === 0 ? (
            !error && (
              <p className="srv-revision-status" data-testid="revision-empty">
                No revisions yet.
              </p>
            )
          ) : (
            <div className="srv-revision-table-wrap">
              <table className="srv-revision-table">
                <thead>
                  <tr>
                    <th scope="col">Revision</th>
                    <th scope="col">Published by</th>
                    <th scope="col">Published</th>
                    <th scope="col">Size</th>
                    <th scope="col">Comment</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {revisions.map((revision) => (
                    <tr
                      key={revision.number}
                      className={
                        revision.current
                          ? 'srv-revision-row srv-revision-row-current'
                          : 'srv-revision-row'
                      }
                      data-testid={`revision-row-${revision.number}`}
                    >
                      <td className="srv-revision-number">
                        {revision.number}
                        {revision.current && (
                          <span className="srv-revision-current">Current</span>
                        )}
                      </td>
                      <td>{revision.publisherName || 'Unknown'}</td>
                      <td className="srv-revision-when">
                        <time dateTime={revision.createdAt}>
                          {formatWhen(revision.createdAt)}
                        </time>
                      </td>
                      <td className="srv-revision-size">{formatSize(revision.size)}</td>
                      <td className="srv-revision-comment">{revision.comment || '—'}</td>
                      <td>
                        <div className="srv-revision-actions">
                          {canRestore && !revision.current && (
                            <button
                              type="button"
                              className="srv-revision-restore"
                              data-testid={`restore-${revision.number}`}
                              disabled={restoring}
                              onClick={() => setRestoreTarget(revision.number)}
                            >
                              Restore
                            </button>
                          )}
                          {canDownload && (
                            <a
                              className="srv-revision-download"
                              data-testid={`download-${revision.number}`}
                              href={serverApi.downloadUrl(kind, itemId, revision.number)}
                              download
                            >
                              Download
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Dialog>

      {restoreTarget !== null && (
        <ConfirmDialog
          title="Restore revision"
          message={`Restore revision ${restoreTarget}? The selected revision will become the current version.`}
          confirmLabel={restoring ? 'Restoring…' : 'Restore'}
          onConfirm={confirmRestore}
          onCancel={() => {
            if (!restoring) setRestoreTarget(null);
          }}
        />
      )}
    </>
  );
}
