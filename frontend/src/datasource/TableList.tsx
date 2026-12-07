// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import type { TableInfo } from './types';

export const TABLE_DRAG_TYPE = 'application/x-chartlane-table';

const ALL_SCHEMAS = '__chartlane_all_schemas__';
const SCHEMA_VALUE_PREFIX = 'schema:';

export interface TableListProps {
  connectionName: string;
  tables: TableInfo[];
  selected?: string;
  onAdd(table: TableInfo): void;
  onNewCustomSql(): void;
}

function qualifiedName(table: TableInfo): string {
  return table.schema ? `${table.schema}.${table.name}` : table.name;
}

function schemaLabel(schema: string): string {
  return schema || '(default schema)';
}

export function TableList({
  connectionName,
  tables,
  selected,
  onAdd,
  onNewCustomSql,
}: TableListProps) {
  const [schemaFilter, setSchemaFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const schemas = useMemo(
    () =>
      Array.from(new Set(tables.map((table) => table.schema))).sort((left, right) =>
        left.localeCompare(right),
      ),
    [tables],
  );

  const activeSchema =
    schemaFilter !== null && schemas.includes(schemaFilter) ? schemaFilter : null;
  const normalizedSearch = search.trim().toLocaleLowerCase();

  const visibleTables = useMemo(
    () =>
      tables.filter((table) => {
        if (activeSchema !== null && table.schema !== activeSchema) {
          return false;
        }
        if (!normalizedSearch) {
          return true;
        }
        return qualifiedName(table).toLocaleLowerCase().includes(normalizedSearch);
      }),
    [activeSchema, normalizedSearch, tables],
  );

  function handleSchemaChange(value: string): void {
    if (value === ALL_SCHEMAS || !value.startsWith(SCHEMA_VALUE_PREFIX)) {
      setSchemaFilter(null);
      return;
    }
    setSchemaFilter(value.slice(SCHEMA_VALUE_PREFIX.length));
  }

  function handleDragStart(
    event: DragEvent<HTMLButtonElement>,
    table: TableInfo,
  ): void {
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData(
      TABLE_DRAG_TYPE,
      JSON.stringify({ schema: table.schema, name: table.name }),
    );
  }

  return (
    <section
      className="ds-table-list"
      aria-label={`Tables connected to ${connectionName}`}
    >
      <header className="ds-table-list-header">
        <h2 className="ds-table-list-title">{connectionName}</h2>
        <span className="ds-table-list-count">
          {tables.length} {tables.length === 1 ? 'table' : 'tables'}
        </span>
      </header>

      {schemas.length > 1 && (
        <div className="ds-table-list-field">
          <label htmlFor="ds-table-list-schema">Schema</label>
          <select
            id="ds-table-list-schema"
            className="ds-table-list-schema"
            value={
              activeSchema === null
                ? ALL_SCHEMAS
                : `${SCHEMA_VALUE_PREFIX}${activeSchema}`
            }
            onChange={(event) => handleSchemaChange(event.target.value)}
          >
            <option value={ALL_SCHEMAS}>All schemas</option>
            {schemas.map((schema) => (
              <option key={schema} value={`${SCHEMA_VALUE_PREFIX}${schema}`}>
                {schemaLabel(schema)}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="ds-table-list-field">
        <label htmlFor="ds-table-list-search">Search tables</label>
        <input
          id="ds-table-list-search"
          className="ds-table-list-search"
          type="search"
          value={search}
          placeholder="Search tables"
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {visibleTables.length > 0 ? (
        <ul className="ds-table-list-rows">
          {visibleTables.map((table) => {
            const tableName = qualifiedName(table);
            const isSelected = selected === tableName;
            return (
              <li key={`${table.schema}\0${table.name}`} className="ds-table-list-item">
                <button
                  type="button"
                  className={`ds-table-list-row${isSelected ? ' ds-is-selected' : ''}`}
                  data-testid={`table-list-row-${tableName}`}
                  draggable
                  aria-current={isSelected ? 'true' : undefined}
                  title="Drag to the canvas or double-click to add"
                  onDragStart={(event) => handleDragStart(event, table)}
                  onDoubleClick={() => onAdd(table)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onAdd(table);
                    }
                  }}
                >
                  <span className="ds-table-list-name">{table.name}</span>
                  {table.schema && (
                    <span className="ds-table-list-row-schema">{table.schema}</span>
                  )}
                  <span className="ds-table-list-columns">
                    {table.columns.length}{' '}
                    {table.columns.length === 1 ? 'column' : 'columns'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="ds-table-list-empty" role="status">
          {tables.length === 0 ? 'No tables found.' : 'No tables match your search.'}
        </p>
      )}

      <button
        type="button"
        className="ds-table-list-custom-sql"
        onClick={onNewCustomSql}
      >
        New Custom SQL
      </button>
    </section>
  );
}

export default TableList;
