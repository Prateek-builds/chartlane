// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import { Folder, Star } from 'lucide-react';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import type { Favorite, ItemType } from '../types';
import '../styles/lists.css';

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
  return 'The favorites request failed. Please try again.';
}

export function Favorites() {
  const [items, setItems] = useState<Favorite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const favorites = await serverApi.favorites();
        if (!cancelled) {
          setItems(favorites);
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

  const remove = async (item: Favorite): Promise<void> => {
    const key = `${item.itemType}-${item.itemId}`;
    if (removing === key) {
      return;
    }

    setRemoving(key);
    setError(null);
    try {
      await serverApi.removeFavorite(item.itemType, item.itemId);
      setItems((current) =>
        current.filter(
          (favorite) =>
            favorite.itemType !== item.itemType ||
            favorite.itemId !== item.itemId,
        ),
      );
    } catch (removeError: unknown) {
      setError(errorMessage(removeError));
    } finally {
      setRemoving((current) => (current === key ? null : current));
    }
  };

  return (
    <section className="srv-list-page" data-testid="favorites" aria-busy={loading}>
      <header className="srv-list-header">
        <h1>Favorites</h1>
        <p>Your starred workbooks, data sources and projects.</p>
      </header>

      {error ? (
        <div className="srv-list-error" role="alert" data-testid="toast">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="srv-list-status" role="status">
          Loading favorites…
        </div>
      ) : items.length === 0 ? (
        <div className="srv-list-empty srv-list-empty-state">
          <span className="srv-list-empty-icon" aria-hidden="true">
            <Star size={34} />
          </span>
          <p>No favourites yet. Click the star on any workbook.</p>
        </div>
      ) : (
        <ul
          className="srv-list-items srv-list-cards"
          data-testid="favorites-list"
        >
          {items.map((item) => {
            const key = `${item.itemType}-${item.itemId}`;
            const href = itemHref(item.itemType, item.itemId);
            return (
              <li
                className="srv-list-card"
                data-testid={`favorite-${item.itemType}-${item.itemId}`}
                key={key}
              >
                <a
                  className="srv-list-card-open"
                  href={href}
                  aria-label={`Open ${item.name}`}
                  data-testid={`favorite-open-${item.itemType}-${item.itemId}`}
                  onClick={(event) => openItem(event, href)}
                >
                  <ItemThumbnail type={item.itemType} id={item.itemId} />
                  <span className="srv-list-card-body">
                    <span className="srv-list-title">{item.name}</span>
                    {item.projectPath ? (
                      <span className="srv-list-path">{item.projectPath}</span>
                    ) : null}
                  </span>
                </a>
                <button
                  type="button"
                  className="srv-list-card-remove"
                  data-testid={`favorite-remove-${item.itemType}-${item.itemId}`}
                  aria-label={`Remove ${item.name} from favorites`}
                  title="Remove from favorites"
                  disabled={removing === key}
                  onClick={() => void remove(item)}
                >
                  <Star size={18} fill="currentColor" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
