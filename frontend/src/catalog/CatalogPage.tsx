// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { catalogLineage, catalogUsage, searchCatalog } from './api';
import { CATALOG_FILTERS } from './types';
import type {
  CatalogFilter,
  CatalogResult,
  CatalogType,
  LineageNode,
  UsageReport,
} from './types';
import './catalog.css';

const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

const FILTER_LABELS: Record<CatalogFilter, string> = {
  all: 'All',
  datasource: 'Datasource',
  table: 'Table',
  field: 'Field',
  calc: 'Calc',
  sheet: 'Sheet',
  workbook: 'Workbook',
  dashboard: 'Dashboard',
};

const KIND_ORDER: readonly string[] = [
  'datasource',
  'table',
  'column',
  'field',
  'calc',
  'sheet',
  'dashboard',
  'workbook',
];

const KIND_LABELS: Record<string, string> = {
  datasource: 'Data sources',
  table: 'Tables',
  column: 'Columns',
  field: 'Fields',
  calc: 'Calculated fields',
  sheet: 'Sheets',
  dashboard: 'Dashboards',
  workbook: 'Workbooks',
};

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error) {
    return error;
  }
  return fallback;
}

function parentName(hit: CatalogResult): string {
  return hit.parent && typeof hit.parent.name === 'string'
    ? hit.parent.name
    : '';
}

function usesUsageEndpoint(type: CatalogType): boolean {
  return type === 'table' || type === 'field' || type === 'calc';
}

function datasourceForUsage(hit: CatalogResult): string | undefined {
  const idParts = hit.id.split(':');
  if (
    idParts.length >= 3 &&
    (idParts[0] === 'field' || idParts[0] === 'calc')
  ) {
    return idParts[1];
  }

  const parentId = hit.parent?.id;
  if (typeof parentId !== 'string' && typeof parentId !== 'number') {
    return undefined;
  }

  const value = String(parentId);
  return value.startsWith('datasource:')
    ? value.slice('datasource:'.length)
    : value;
}

function TypeBadge({ type }: { type: CatalogType }) {
  return (
    <span className={`catalog-badge catalog-badge-${type}`}>{type}</span>
  );
}

interface ResultRowProps {
  hit: CatalogResult;
  selected: boolean;
  onSelect: () => void;
}

function ResultRow({ hit, selected, onSelect }: ResultRowProps) {
  const parent = parentName(hit);

  return (
    <li className="catalog-result-item">
      <button
        type="button"
        className={`catalog-result-row${selected ? ' catalog-result-row-selected' : ''}`}
        data-testid="catalog-result"
        data-catalog-id={hit.id}
        aria-pressed={selected}
        onClick={onSelect}
      >
        <span className="catalog-result-topline">
          <span className="catalog-result-name">{hit.name}</span>
          <TypeBadge type={hit.type} />
        </span>
        {parent ? (
          <span className="catalog-result-parent">{parent}</span>
        ) : null}
        {hit.detail ? (
          <span className="catalog-result-detail">{hit.detail}</span>
        ) : null}
        <span className="catalog-result-usage">
          used by {hit.usedBy} reports
        </span>
      </button>
    </li>
  );
}

interface UsageListProps {
  reports: UsageReport[];
  workbooks: LineageNode[];
}

function UsageList({ reports, workbooks }: UsageListProps) {
  if (reports.length > 0) {
    return (
      <ul className="catalog-report-list">
        {reports.map((report) => (
          <li
            className="catalog-report-item"
            key={String(report.workbook.id)}
          >
            <h4 className="catalog-workbook-name">
              {report.workbook.name}
            </h4>
            {report.sheets.length > 0 ? (
              <div className="catalog-report-group">
                <span className="catalog-report-group-label">Sheets</span>
                <ul className="catalog-report-values">
                  {report.sheets.map((sheet) => (
                    <li key={sheet}>{sheet}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {report.dashboards.length > 0 ? (
              <div className="catalog-report-group">
                <span className="catalog-report-group-label">Dashboards</span>
                <ul className="catalog-report-values">
                  {report.dashboards.map((dashboard) => (
                    <li key={dashboard}>{dashboard}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }

  if (workbooks.length > 0) {
    return (
      <ul className="catalog-workbook-list">
        {workbooks.map((workbook) => (
          <li key={workbook.id}>{workbook.name}</li>
        ))}
      </ul>
    );
  }

  return (
    <p className="catalog-empty-detail">No reports use this item.</p>
  );
}

function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

function BuiltFrom({ nodes }: { nodes: LineageNode[] }) {
  if (nodes.length === 0) {
    return (
      <p className="catalog-empty-detail">No upstream dependencies.</p>
    );
  }

  const groups = new Map<string, LineageNode[]>();
  for (const node of nodes) {
    const existing = groups.get(node.kind);
    if (existing) {
      existing.push(node);
    } else {
      groups.set(node.kind, [node]);
    }
  }

  const orderedGroups = Array.from(groups.entries()).sort(
    ([leftKind], [rightKind]) => {
      const leftIndex = KIND_ORDER.indexOf(leftKind);
      const rightIndex = KIND_ORDER.indexOf(rightKind);
      const leftRank = leftIndex === -1 ? KIND_ORDER.length : leftIndex;
      const rightRank = rightIndex === -1 ? KIND_ORDER.length : rightIndex;

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }
      return leftKind.localeCompare(rightKind);
    },
  );

  return (
    <div className="catalog-lineage-groups">
      {orderedGroups.map(([kind, groupNodes]) => (
        <section className="catalog-lineage-group" key={kind}>
          <h4>{kindLabel(kind)}</h4>
          <ul className="catalog-lineage-list">
            {groupNodes.map((node) => (
              <li key={node.id} title={node.id}>
                {node.name}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function CatalogPage() {
  const [query, setQuery] = useState('');
  const [activeType, setActiveType] = useState<CatalogFilter>('all');
  const [results, setResults] = useState<CatalogResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [selected, setSelected] = useState<CatalogResult | null>(null);
  const [panelLoading, setPanelLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [reports, setReports] = useState<UsageReport[]>([]);
  const [usedByWorkbooks, setUsedByWorkbooks] = useState<LineageNode[]>([]);
  const [upstreamNodes, setUpstreamNodes] = useState<LineageNode[]>([]);

  useEffect(() => {
    const value = query.trim();
    setSelected(null);

    if (value.length < MIN_QUERY_LENGTH) {
      setResults([]);
      setSearchLoading(false);
      setSearchError(null);
      return;
    }

    let cancelled = false;
    setResults([]);
    setSearchLoading(true);
    setSearchError(null);

    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await searchCatalog(
            value,
            activeType === 'all' ? undefined : activeType,
          );
          if (cancelled) {
            return;
          }
          setResults(response.results);
          setSearchLoading(false);
        } catch (error) {
          if (cancelled) {
            return;
          }
          setResults([]);
          setSearchError(errorMessage(error, 'Catalogue search failed.'));
          setSearchLoading(false);
        }
      })();
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, activeType]);

  useEffect(() => {
    if (selected === null) {
      setPanelLoading(false);
      setPanelError(null);
      setReports([]);
      setUsedByWorkbooks([]);
      setUpstreamNodes([]);
      return;
    }

    const hit = selected;
    let cancelled = false;

    setPanelLoading(true);
    setPanelError(null);
    setReports([]);
    setUsedByWorkbooks([]);
    setUpstreamNodes([]);

    void (async () => {
      try {
        if (usesUsageEndpoint(hit.type)) {
          const usageRequest =
            hit.type === 'table'
              ? catalogUsage({ table: hit.name })
              : catalogUsage({
                  field: hit.name,
                  datasource: datasourceForUsage(hit),
                });

          const [usageResponse, upstreamResponse] = await Promise.all([
            usageRequest,
            catalogLineage(hit.id, 'upstream'),
          ]);

          if (cancelled) {
            return;
          }
          setReports(usageResponse.reports);
          setUsedByWorkbooks([]);
          setUpstreamNodes(upstreamResponse.nodes);
        } else {
          const [downstreamResponse, upstreamResponse] = await Promise.all([
            catalogLineage(hit.id, 'downstream'),
            catalogLineage(hit.id, 'upstream'),
          ]);

          if (cancelled) {
            return;
          }
          setReports([]);
          setUsedByWorkbooks(
            downstreamResponse.nodes.filter(
              (node) => node.kind === 'workbook',
            ),
          );
          setUpstreamNodes(upstreamResponse.nodes);
        }

        setPanelLoading(false);
      } catch (error) {
        if (cancelled) {
          return;
        }
        setPanelError(
          errorMessage(error, 'Could not load catalogue item details.'),
        );
        setPanelLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selected]);

  const tooShort = query.trim().length < MIN_QUERY_LENGTH;

  return (
    <div className="catalog-page">
      <header className="catalog-header">
        <p className="catalog-eyebrow">Metadata and lineage</p>
        <h1>Catalogue</h1>
        <p className="catalog-subtitle">
          Find data sources, tables, fields and reports, then explore how they
          are connected.
        </p>
      </header>

      <section className="catalog-controls" aria-label="Catalogue search">
        <label className="catalog-search-label" htmlFor="catalog-search">
          Search catalogue
        </label>
        <input
          id="catalog-search"
          className="catalog-search-input"
          data-testid="catalog-search-input"
          type="search"
          value={query}
          placeholder="Search tables, fields, workbooks…"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="catalog-chip-group" aria-label="Filter by type">
          {CATALOG_FILTERS.map((filter) => (
            <button
              type="button"
              key={filter}
              className={`catalog-chip${
                activeType === filter ? ' catalog-chip-active' : ''
              }`}
              data-testid={`catalog-type-${filter}`}
              aria-pressed={activeType === filter}
              onClick={() => setActiveType(filter)}
            >
              {FILTER_LABELS[filter]}
            </button>
          ))}
        </div>
      </section>

      <div
        className={`catalog-layout${
          selected ? ' catalog-layout-with-panel' : ''
        }`}
      >
        <section
          className="catalog-results-panel"
          aria-label="Catalogue search results"
          aria-busy={searchLoading}
        >
          {tooShort ? (
            <p className="catalog-state catalog-hint" data-testid="catalog-empty-state">
              Type at least 2 characters to search the catalogue.
            </p>
          ) : searchLoading ? (
            <p
              className="catalog-state catalog-loading"
              data-testid="catalog-loading"
              role="status"
            >
              Searching…
            </p>
          ) : searchError ? (
            <div
              className="catalog-state catalog-error"
              data-testid="catalog-search-error"
              role="alert"
            >
              <strong>Search failed</strong>
              <span>{searchError}</span>
            </div>
          ) : results.length === 0 ? (
            <p className="catalog-state" data-testid="catalog-empty-state">
              No results found.
            </p>
          ) : (
            <ul className="catalog-result-list" data-testid="catalog-results">
              {results.map((hit) => (
                <ResultRow
                  key={hit.id}
                  hit={hit}
                  selected={selected?.id === hit.id}
                  onSelect={() => setSelected(hit)}
                />
              ))}
            </ul>
          )}
        </section>

        {selected ? (
          <aside
            id="catalog-details"
            className="catalog-side-panel"
            data-testid="catalog-details"
            aria-label={`Details for ${selected.name}`}
            aria-busy={panelLoading}
          >
            <div className="catalog-panel-header">
              <div className="catalog-panel-heading">
                <TypeBadge type={selected.type} />
                <h2>{selected.name}</h2>
              </div>
              <button
                type="button"
                className="catalog-close"
                aria-label="Close details"
                onClick={() => setSelected(null)}
              >
                ×
              </button>
            </div>

            <dl className="catalog-detail-list">
              <div>
                <dt>Type</dt>
                <dd>{selected.type}</dd>
              </div>
              {parentName(selected) ? (
                <div>
                  <dt>Parent</dt>
                  <dd>{parentName(selected)}</dd>
                </div>
              ) : null}
              {selected.detail ? (
                <div>
                  <dt>Detail</dt>
                  <dd>{selected.detail}</dd>
                </div>
              ) : null}
              <div>
                <dt>Reports</dt>
                <dd>{selected.usedBy}</dd>
              </div>
              <div>
                <dt>Node</dt>
                <dd>
                  <code className="catalog-node-id">{selected.id}</code>
                </dd>
              </div>
            </dl>

            {panelLoading ? (
              <p className="catalog-panel-loading" role="status">
                Loading details…
              </p>
            ) : null}

            {!panelLoading && panelError ? (
              <div className="catalog-panel-error" role="alert">
                <strong>Could not load details</strong>
                <span>{panelError}</span>
              </div>
            ) : null}

            {!panelLoading && !panelError ? (
              <div className="catalog-panel-sections">
                <section
                  className="catalog-panel-section"
                  data-testid="catalog-used-by"
                >
                  <h3>Used by</h3>
                  <UsageList
                    reports={reports}
                    workbooks={usedByWorkbooks}
                  />
                </section>
                <section
                  className="catalog-panel-section"
                  data-testid="catalog-built-from"
                >
                  <h3>Built from</h3>
                  <BuiltFrom nodes={upstreamNodes} />
                </section>
              </div>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export default CatalogPage;
