// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { BadgeCheck, BookOpen, Database, Folder } from 'lucide-react';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import type { ItemType, SearchResult } from '../types';
import '../styles/lists.css';

export interface SearchResultsProps {
  q: string;
}

const GROUPS: ReadonlyArray<{ type: ItemType; label: string }> = [
  { type: 'workbook', label: 'Workbooks' },
  { type: 'datasource', label: 'Data sources' },
  { type: 'project', label: 'Projects' },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightMatches(text: string, query: string): ReactNode {
  const needle = query.trim();
  if (!needle) {
    return text;
  }

  const parts = text.split(new RegExp(`(${escapeRegExp(needle)})`, 'gi'));
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark key={`match-${index}`}>{part}</mark>
    ) : (
      part
    ),
  );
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

function TypeIcon({ type }: { type: ItemType }) {
  if (type === 'workbook') {
    return <BookOpen size={20} aria-hidden="true" />;
  }
  if (type === 'datasource') {
    return <Database size={20} aria-hidden="true" />;
  }
  return <Folder size={20} aria-hidden="true" />;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'The search request failed. Please try again.';
}

export function SearchResults({ q }: SearchResultsProps) {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setResults([]);
    setError(null);
    setLoading(true);

    const load = async (): Promise<void> => {
      try {
        const items = await serverApi.search(q);
        if (!cancelled) {
          setResults(items);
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
  }, [q]);

  const groups = GROUPS.map((group) => ({
    ...group,
    items: results.filter((result) => result.type === group.type),
  })).filter((group) => group.items.length > 0);

  return (
    <section
      className="srv-list-page"
      data-testid="search-results"
      aria-busy={loading}
    >
      <header className="srv-list-header">
        <h1>Search results</h1>
        {q ? <p>Matches for “{q}”</p> : null}
      </header>

      {loading ? (
        <div className="srv-list-status" role="status">
          Searching…
        </div>
      ) : error ? (
        <div className="srv-list-error" role="alert" data-testid="toast">
          {error}
        </div>
      ) : results.length === 0 ? (
        <div className="srv-list-empty">No results for {q}</div>
      ) : (
        <div className="srv-search-groups">
          {groups.map((group) => (
            <section
              className="srv-search-group"
              key={group.type}
              aria-labelledby={`srv-search-group-${group.type}`}
            >
              <h2 id={`srv-search-group-${group.type}`}>{group.label}</h2>
              <ul className="srv-list-items">
                {group.items.map((result) => {
                  const href = itemHref(result.type, result.id);
                  return (
                    <li
                      className="srv-list-row srv-search-result"
                      data-testid={`search-result-${result.type}-${result.id}`}
                      key={`${result.type}-${result.id}`}
                    >
                      <a
                        className="srv-list-open"
                        href={href}
                        aria-label={`Open ${result.name}`}
                        onClick={(event) => openItem(event, href)}
                      >
                        <span className="srv-list-type-icon">
                          {result.thumbnailUrl ? (
                            <img src={result.thumbnailUrl} alt="" loading="lazy" />
                          ) : (
                            <TypeIcon type={result.type} />
                          )}
                        </span>
                        <span className="srv-list-copy">
                          <span className="srv-list-title">
                            <span>{highlightMatches(result.name, q)}</span>
                            {result.certified ? (
                              <span className="srv-certified">
                                <BadgeCheck size={14} aria-hidden="true" />
                                Certified
                              </span>
                            ) : null}
                          </span>
                          <span className="srv-list-path">
                            {result.projectPath}
                          </span>
                          {result.description ? (
                            <span className="srv-list-description">
                              {result.description}
                            </span>
                          ) : null}
                          {result.ownerName ? (
                            <span className="srv-list-meta">
                              Owner {result.ownerName}
                            </span>
                          ) : null}
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
