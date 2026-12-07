// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import type { MigrationSummary } from './types';
import './migrate.css';

const FILTERS = ['all', 'green', 'amber', 'red'] as const;
type Filter = (typeof FILTERS)[number];

function responseDetail(body: unknown): string {
  if (body !== null && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail?: unknown }).detail;
    if (typeof detail === 'string' && detail.trim()) return detail;
  }
  return 'Failed to load';
}

export function MigrationDashboard() {
  const [summary, setSummary] = useState<MigrationSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/migrate/summary', { credentials: 'same-origin' });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        setSummary(null);
        setError(responseDetail(body));
        return;
      }
      if (body === null || typeof body !== 'object' || !('waves' in body) || !('totals' in body)) {
        setSummary(null);
        setError('Failed to load');
        return;
      }
      setSummary(body as MigrationSummary);
    } catch {
      setSummary(null);
      setError('Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="migrate-dashboard" aria-busy={loading}>
      <header className="migrate-header">
        <div>
          <h1>Migration dashboard</h1>
          <p className="migrate-subtitle">Server migration progress</p>
        </div>
        <button
          type="button"
          className="migrate-refresh"
          onClick={() => void load()}
          disabled={loading}
        >
          Refresh
        </button>
      </header>

      {error && <div className="migrate-error" role="alert">{error}</div>}
      {loading && !summary && !error && (
        <p className="migrate-loading">Loading migration summary…</p>
      )}

      {summary && (
        <>
          <div className="migrate-totals" data-testid="totals">
            <span><strong>{summary.totals.workbooks}</strong> workbooks</span>
            <span><strong>{summary.totals.moved}</strong> moved</span>
            <span>
              Parity: <strong>{summary.totals.parityMatch}</strong> match,{' '}
              <strong>{summary.totals.parityDiff}</strong> diff,{' '}
              <strong>{summary.totals.parityPending}</strong> pending
            </span>
            <span>
              Colours: <strong>{summary.totals.byColour.green}</strong> green,{' '}
              <strong>{summary.totals.byColour.amber}</strong> amber,{' '}
              <strong>{summary.totals.byColour.red}</strong> red
            </span>
          </div>

          <div className="migrate-filters" role="group" aria-label="Filter workbooks by colour">
            <span className="migrate-filter-label">Colour</span>
            {FILTERS.map((colour) => (
              <button
                key={colour}
                type="button"
                className="migrate-filter-button"
                aria-pressed={filter === colour}
                onClick={() => setFilter(colour)}
              >
                {colour}
              </button>
            ))}
          </div>

          {summary.waves.length === 0 ? (
            <p className="migrate-empty">No waves planned yet</p>
          ) : (
            summary.waves.map((wave) => {
              const workbooks = filter === 'all'
                ? wave.workbooks
                : wave.workbooks.filter((workbook) => workbook.colour === filter);

              return (
                <section className="migrate-wave" key={wave.name}>
                  <h2>{wave.name}</h2>
                  <div className="migrate-table-wrap">
                    <table className="migrate-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Project</th>
                          <th className="migrate-numeric">Views</th>
                          <th>Colour</th>
                          <th>Moved</th>
                          <th>Parity</th>
                          <th>Import codes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workbooks.map((workbook) => (
                          <tr
                            key={workbook.id}
                            data-testid={`wb-${workbook.id}`}
                            data-colour={workbook.colour}
                            data-moved={String(workbook.moved)}
                            data-parity={workbook.parity}
                          >
                            <td className="migrate-workbook-name">
                              {workbook.moved && workbook.chartlaneId !== null ? (
                                <a href={`/server/workbooks/${workbook.chartlaneId}`}>{workbook.name}</a>
                              ) : workbook.name}
                            </td>
                            <td>{workbook.projectPath}</td>
                            <td className="migrate-numeric">{workbook.views}</td>
                            <td>
                              <span className={`migrate-badge migrate-badge--${workbook.colour}`}>
                                {workbook.colour}
                              </span>
                            </td>
                            <td>{workbook.moved ? 'yes' : 'no'}</td>
                            <td>
                              <span className={`migrate-badge migrate-parity--${workbook.parity}`}>
                                {workbook.parity}
                              </span>
                            </td>
                            <td data-testid={`codes-${workbook.id}`}>
                              {workbook.codes.join(', ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {wave.datasources.length > 0 && (
                    <div className="migrate-datasources">
                      <h3>Data sources</h3>
                      <ul>
                        {wave.datasources.map((datasource) => (
                          <li
                            key={datasource.id}
                            data-testid={`ds-${datasource.id}`}
                            data-colour={datasource.colour}
                            data-moved={String(datasource.moved)}
                          >
                            <span className="migrate-datasource-name">{datasource.name}</span>
                            <span className="migrate-muted">{datasource.projectPath}</span>
                            <span className={`migrate-badge migrate-badge--${datasource.colour}`}>
                              {datasource.colour}
                            </span>
                            <span className="migrate-muted">
                              {datasource.moved ? 'moved' : 'not moved'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              );
            })
          )}

          {summary.excluded.length > 0 && (
            <section className="migrate-excluded" data-testid="excluded">
              <h2>Excluded</h2>
              <ul className="migrate-excluded-list">
                {summary.excluded.map((item) => (
                  <li
                    key={`${item.kind}:${item.id}`}
                    data-testid={`excluded-${item.id}`}
                    data-colour={item.colour ?? undefined}
                  >
                    <span className="migrate-excluded-name">{item.name}</span>
                    <span className="migrate-muted">{item.projectPath}</span>
                    <span className={`migrate-badge migrate-badge--${item.colour ?? 'unknown'}`}>
                      {item.colour ?? 'unknown'}
                    </span>
                    <span className="migrate-excluded-reason">{item.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
