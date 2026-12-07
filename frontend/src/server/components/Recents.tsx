// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import { Clock, Folder } from 'lucide-react';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import type { ItemType, RecentItem } from '../types';
import '../styles/lists.css';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function relativeTime(value: string): string {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return 'recently';
  }

  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < MINUTE) {
    return 'just now';
  }
  if (elapsed < HOUR) {
    const minutes = Math.floor(elapsed / MINUTE);
    return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  }
  if (elapsed < DAY) {
    const hours = Math.floor(elapsed / HOUR);
    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  }
  if (elapsed < 30 * DAY) {
    const days = Math.floor(elapsed / DAY);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }
  if (elapsed < 365 * DAY) {
    const months = Math.floor(elapsed / (30 * DAY));
    return `${months} month${months === 1 ? '' : 's'} ago`;
  }

  const years = Math.floor(elapsed / (365 * DAY));
  return `${years} year${years === 1 ? '' : 's'} ago`;
}

function itemHref(type: ItemType, id: number): string {
  if (type === 'workbook') {
    return routeHref('workbook', { id });
  }
  if (type === 'datasource') {
    return routeHref('datasource', { id });
  }
  return routeHref('explore', { projectId: id });
}

function openItem(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  navigate(href);
}

function ItemThumbnail({ type, id }: { type: ItemType; id: number }) {
  if (type === 'project') {
    return (
      <span
        className="srv-list-card-thumbnail srv-list-card-folder"
        aria-hidden="true"
      >
        <Folder size={44} />
      </span>
    );
  }

  const kind = type === 'workbook' ? 'workbooks' : 'datasources';
  return (
    <span className="srv-list-card-thumbnail">
      <img src={serverApi.thumbnailUrl(kind, id)} alt="" loading="lazy" />
    </span>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'The recents request failed. Please try again.';
}

export function Recents() {
  const [items, setItems] = useState<RecentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const recents = await serverApi.recents(30);
        if (!cancelled) {
          setItems(recents);
        }
      } catch (loadError: unknown) {
        if (!cancelled) {
          setError(errorMessage(loadError));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="srv-list-page" data-testid="recents" aria-busy={loading}>
      <header className="srv-list-header">
        <h1>Recents</h1>
        <p>The last 30 items you opened.</p>
      </header>

      {loading ? (
        <div className="srv-list-status" role="status">
          Loading recents…
        </div>
      ) : error ? (
        <div className="srv-list-error" role="alert" data-testid="toast">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="srv-list-empty srv-list-empty-state">
          <span className="srv-list-empty-icon" aria-hidden="true">
            <Clock size={34} />
          </span>
          <p>Nothing viewed yet</p>
        </div>
      ) : (
        <ul
          className="srv-list-items srv-list-cards"
          data-testid="recents-list"
        >
          {items.map((item) => {
            const href = itemHref(item.itemType, item.itemId);
            return (
              <li
                className="srv-list-card"
                data-testid={`recent-${item.itemType}-${item.itemId}`}
                key={`${item.itemType}-${item.itemId}-${item.viewedAt}`}
              >
                <a
                  className="srv-list-card-open"
                  href={href}
                  aria-label={`Open ${item.name}`}
                  data-testid={`recent-open-${item.itemType}-${item.itemId}`}
                  onClick={(event) => openItem(event, href)}
                >
                  <ItemThumbnail type={item.itemType} id={item.itemId} />
                  <span className="srv-list-card-body">
                    <span className="srv-list-title">{item.name}</span>
                    {item.projectPath ? (
                      <span className="srv-list-path">{item.projectPath}</span>
                    ) : null}
                    <span className="srv-list-meta srv-list-card-meta">
                      Viewed{' '}
                      <time dateTime={item.viewedAt}>
                        {relativeTime(item.viewedAt)}
                      </time>
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
