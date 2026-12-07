// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { listPublished } from './api';

const SEARCH_DELAY_MS = 250;

type PublishedResponse = Awaited<ReturnType<typeof listPublished>>;
type PublishedItem = PublishedResponse['items'][number];

export interface PublishedPickerProps {
  onPick: (source: { id: number | string; name: string }) => void;
  onClose: () => void;
  list?: typeof listPublished;
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message) {
    return cause.message;
  }
  return 'The server returned an unexpected error.';
}

export function PublishedPicker({
  onPick,
  onClose,
  list,
}: PublishedPickerProps) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<PublishedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lister = list ?? listPublished;

  useEffect(() => {
    let active = true;

    setLoading(true);
    setError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await lister(query);
          if (!active) {
            return;
          }
          setItems([...response.items]);
          setLoading(false);
        } catch (cause: unknown) {
          if (!active) {
            return;
          }
          setItems([]);
          setError(errorMessage(cause));
          setLoading(false);
        }
      })();
    }, SEARCH_DELAY_MS);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [lister, query]);

  return (
    <div className="ds-modal-backdrop">
      <section
        className="ds-modal ds-published-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-published-title"
      >
        <header className="ds-modal-header">
          <h2 id="ds-published-title">Published data sources</h2>
          <button
            type="button"
            className="ds-icon-button"
            aria-label="Close published data source picker"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="ds-modal-body">
          <label className="ds-field-label" htmlFor="ds-published-search">
            Search
          </label>
          <input
            id="ds-published-search"
            data-testid="ds-published-search"
            className="ds-search-input"
            type="search"
            value={query}
            placeholder="Search published data sources"
            autoComplete="off"
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
          />

          {loading ? (
            <div
              className="ds-published-loading"
              data-testid="ds-published-loading"
              role="status"
            >
              Loading published data sources…
            </div>
          ) : error !== null ? (
            <div
              className="ds-published-error"
              data-testid="ds-published-error"
              role="alert"
            >
              <strong>Unable to load published data sources.</strong>
              <span>{error}</span>
            </div>
          ) : items.length === 0 ? (
            <div
              className="ds-published-empty"
              data-testid="ds-published-empty"
            >
              No published data sources found.
            </div>
          ) : (
            <ul className="ds-published-list" data-testid="ds-published-list">
              {items.map((item) => (
                <li
                  className="ds-published-list-item"
                  key={`${typeof item.id}:${String(item.id)}`}
                >
                  <button
                    type="button"
                    className="ds-published-row"
                    data-testid="ds-published-row"
                    onClick={() => onPick({ id: item.id, name: item.name })}
                  >
                    <span className="ds-published-name">{item.name}</span>
                    <span className="ds-published-project">
                      {item.project || 'No project'}
                    </span>
                    {item.certified ? (
                      <span
                        className="ds-certified-badge"
                        title="Certified data source"
                      >
                        Certified
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="ds-modal-footer">
          <button
            type="button"
            className="ds-button"
            data-testid="ds-published-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
        </footer>
      </section>
    </div>
  );
}

export default PublishedPicker;
