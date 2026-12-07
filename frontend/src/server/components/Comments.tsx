// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { serverApi } from '../serverApi';
import type { Comment } from '../types';

export interface CommentsProps {
  workbookId: number;
  canView: boolean;
  canAdd: boolean;
  viewName?: string;
  currentUserId: number;
  isAdmin: boolean;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function relativeTime(value: string): string {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) {
    return 'just now';
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  const months = Math.floor(days / 30);
  if (months < 12) {
    return `${months} month${months === 1 ? '' : 's'} ago`;
  }

  const years = Math.max(1, Math.floor(days / 365));
  return `${years} year${years === 1 ? '' : 's'} ago`;
}

export function Comments({
  workbookId,
  canView,
  canAdd,
  viewName,
  currentUserId,
  isAdmin,
}: CommentsProps): ReactElement {
  const [comments, setComments] = useState<Comment[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (!canView) {
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const result = await serverApi.comments(workbookId, viewName);
      setComments(result ?? []);
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not load comments'));
    } finally {
      setLoading(false);
    }
  }, [canView, viewName, workbookId]);

  useEffect(() => {
    if (canView) {
      void load();
    }
  }, [canView, load]);

  async function handlePost(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const body = draft.trim();
    if (!body || posting) {
      return;
    }

    setPosting(true);
    setError(null);
    try {
      await serverApi.addComment(workbookId, body, viewName);
      setDraft('');
      await load();
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not post comment'));
    } finally {
      setPosting(false);
    }
  }

  async function handleDelete(id: number): Promise<void> {
    setDeletingId(id);
    setError(null);
    try {
      await serverApi.deleteComment(id);
      setComments((current) => current.filter((comment) => comment.id !== id));
    } catch (cause: unknown) {
      setError(errorMessage(cause, 'Could not delete comment'));
    } finally {
      setDeletingId(null);
    }
  }

  if (!canView) {
    return (
      <section className="srv-comments" data-testid="comments-panel" aria-label="Comments">
        <p className="srv-permission-message">
          You do not have permission to view comments
        </p>
      </section>
    );
  }

  return (
    <section
      className="srv-comments"
      data-testid="comments-panel"
      aria-labelledby="srv-comments-title"
    >
      <h2 id="srv-comments-title" className="srv-section-title">
        Comments
      </h2>

      {error && (
        <p className="srv-error" role="alert">
          {error}
        </p>
      )}

      {loading && comments.length === 0 && (
        <p className="srv-muted" role="status">
          Loading comments…
        </p>
      )}

      {!loading && !error && comments.length === 0 && (
        <p className="srv-empty">No comments yet.</p>
      )}

      {comments.length > 0 && (
        <ul className="srv-comment-list" data-testid="comments-list">
          {comments.map((comment) => {
            const canDelete = isAdmin || comment.userId === currentUserId;
            return (
              <li
                className="srv-comment"
                data-testid={`comment-${comment.id}`}
                key={comment.id}
              >
                <div className="srv-comment-meta">
                  <span className="srv-comment-author">{comment.userName}</span>
                  <time className="srv-comment-time" dateTime={comment.createdAt}>
                    {relativeTime(comment.createdAt)}
                  </time>
                  {canDelete && (
                    <button
                      type="button"
                      className="srv-button srv-button-danger srv-comment-delete"
                      data-testid={`comment-delete-${comment.id}`}
                      disabled={deletingId === comment.id}
                      onClick={() => {
                        void handleDelete(comment.id);
                      }}
                    >
                      Delete
                    </button>
                  )}
                </div>
                <p className="srv-comment-body">{comment.body}</p>
              </li>
            );
          })}
        </ul>
      )}

      {canAdd && (
        <form
          className="srv-comment-form"
          onSubmit={(event) => {
            void handlePost(event);
          }}
        >
          <label htmlFor="srv-comment-body">Add a comment</label>
          <textarea
            id="srv-comment-body"
            className="srv-comment-input"
            data-testid="comment-input"
            value={draft}
            rows={3}
            disabled={posting}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            className="srv-button srv-button-primary"
            data-testid="comment-post"
            disabled={posting || !draft.trim()}
          >
            Post
          </button>
        </form>
      )}
    </section>
  );
}
