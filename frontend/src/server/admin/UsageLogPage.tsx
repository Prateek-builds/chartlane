// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { UsageEvent } from '../types';
import '../styles/adminsites.css';

const ACTION_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'view', label: 'View' },
  { value: 'publish', label: 'Publish' },
  { value: 'download', label: 'Download' },
  { value: 'edit', label: 'Edit' },
  { value: 'delete', label: 'Delete' },
  { value: 'move', label: 'Move' },
  { value: 'certify', label: 'Certify' },
  { value: 'permissions', label: 'Permissions' },
  { value: 'denied', label: 'Denied' },
] as const;

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Request failed';
}

function parseUserId(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const userId = Number(trimmed);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error('User ID must be a positive integer.');
  }
  return userId;
}

function detailName(detail: unknown): string {
  let value: unknown = detail;
  if (typeof detail === 'string') {
    try {
      value = JSON.parse(detail) as unknown;
    } catch {
      return detail;
    }
  }

  if (value !== null && typeof value === 'object' && 'name' in value) {
    const name = (value as { name: unknown }).name;
    if (typeof name === 'string') {
      return name;
    }
    if (typeof name === 'number') {
      return String(name);
    }
  }
  return '';
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function UsageLogPage() {
  const { show } = useToast();
  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState('all');
  const [userId, setUserId] = useState('');
  const requestSequence = useRef(0);

  const loadEvents = useCallback(
    async (actionFilter: string, userFilter: string) => {
      const sequence = requestSequence.current + 1;
      requestSequence.current = sequence;
      setLoading(true);

      try {
        const parsedUserId = parseUserId(userFilter);
        const rows = await serverApi.usageLog({
          action: actionFilter === 'all' ? undefined : actionFilter,
          userId: parsedUserId,
          limit: 200,
        });
        if (sequence === requestSequence.current) {
          setEvents(rows);
        }
      } catch (error) {
        if (sequence === requestSequence.current) {
          setEvents([]);
          show(errorMessage(error), 'error');
        }
      } finally {
        if (sequence === requestSequence.current) {
          setLoading(false);
        }
      }
    },
    [show],
  );

  useEffect(() => {
    void loadEvents('all', '');
    return () => {
      requestSequence.current += 1;
    };
  }, [loadEvents]);

  function handleActionChange(event: ChangeEvent<HTMLSelectElement>): void {
    const nextAction = event.target.value;
    setAction(nextAction);
    void loadEvents(nextAction, userId);
  }

  function handleApply(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void loadEvents(action, userId);
  }

  return (
    <section className="srv-usage-page" aria-labelledby="srv-usage-title">
      <header className="srv-usage-header">
        <div>
          <h1 className="srv-usage-title" id="srv-usage-title">
            Usage log
          </h1>
          <p className="srv-usage-subtitle">
            Review the latest 200 content activity and access events.
          </p>
        </div>
      </header>

      <form
        className="srv-usage-filters"
        data-testid="usage-filters"
        noValidate
        onSubmit={handleApply}
      >
        <div className="srv-usage-filter">
          <label htmlFor="usage-action">Action</label>
          <select
            id="usage-action"
            data-testid="usage-action"
            value={action}
            onChange={handleActionChange}
          >
            {ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="srv-usage-filter">
          <label htmlFor="usage-user">User ID</label>
          <input
            id="usage-user"
            data-testid="usage-user"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            placeholder="All users"
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
          />
        </div>
        <button
          type="submit"
          className="srv-btn srv-btn-primary"
          data-testid="usage-apply"
        >
          Apply filters
        </button>
        <span className="srv-usage-filter-note">Maximum 200 events</span>
      </form>

      <div className="srv-usage-table-wrap">
        <table
          className="srv-usage-table"
          data-testid="usage-table"
          aria-label="Usage log"
        >
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">User</th>
              <th scope="col">Action</th>
              <th scope="col">Item type</th>
              <th scope="col">Item ID</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className="srv-usage-empty" colSpan={6}>
                  Loading usage events…
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td className="srv-usage-empty" colSpan={6}>
                  No usage events found.
                </td>
              </tr>
            ) : (
              events.map((event) => {
                const denied = event.action.toLowerCase() === 'denied';
                const detail = detailName(event.detail);
                const user =
                  event.userName ||
                  (event.userId === null ? 'System' : `User ${event.userId}`);

                return (
                  <tr
                    key={event.id}
                    className={
                      denied ? 'srv-usage-row srv-usage-denied' : 'srv-usage-row'
                    }
                    data-testid={`usage-row-${event.id}`}
                  >
                    <td className="srv-usage-time">
                      <time dateTime={event.createdAt}>
                        {formatTime(event.createdAt)}
                      </time>
                    </td>
                    <td>{user}</td>
                    <td className="srv-usage-action">{event.action}</td>
                    <td>{event.itemType}</td>
                    <td className="srv-usage-item-id">{event.itemId}</td>
                    <td className="srv-usage-detail">{detail || '—'}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
