// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { ReactElement } from 'react';
import DataGrid from '../DataGrid';
import { PromptDialog } from '../GridFieldDialogs';
import type { Pivot } from './types';
import type { DataGridColumn } from '../DataGrid';
import './model.css';

export interface PreviewResult {
  columns: DataGridColumn[];
  rows: unknown[][];
  truncated: boolean;
}

export interface ModelPreviewPivot {
  pivots: Pivot[];
  onPivot(columns: string[]): void;
  onRename(pivotId: string, field: 'names' | 'values', name: string): void;
  onRemove(pivotId: string): void;
}

export interface ModelPreviewProps {
  preview: PreviewResult | null;
  loading: boolean;
  error?: string | null;
  /** Select two or more columns and right-click › Pivot; Rename and Remove Pivot on the pivot fields. */
  pivot?: ModelPreviewPivot;
}

const DEFAULT_NAMES = 'Pivot Field Names';
const DEFAULT_VALUES = 'Pivot Field Values';

export function ModelPreview({
  preview,
  loading,
  error,
  pivot,
}: ModelPreviewProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ column: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<{ pivotId: string; field: 'names' | 'values'; current: string } | null>(null);

  const pivotFieldOf = (column: string): { pivotId: string; field: 'names' | 'values' } | undefined => {
    for (const item of pivot?.pivots ?? []) {
      if ((item.names ?? DEFAULT_NAMES) === column) return { pivotId: item.id, field: 'names' };
      if ((item.values ?? DEFAULT_VALUES) === column) return { pivotId: item.id, field: 'values' };
    }
    return undefined;
  };
  const columnNames = preview?.columns.map((column) => column.name) ?? [];
  const menuItem = { display: 'block', width: '100%', padding: '6px 10px', border: 0, background: 'transparent', textAlign: 'left' as const, cursor: 'pointer', font: 'inherit' };
  const hasError = Boolean(error);
  const showEmpty = preview === null && !loading && !hasError;
  const showRowCount = preview !== null && !loading && !hasError;

  return (
    <section
      className="ds-m-model-preview"
      data-testid="model-preview"
      aria-label="Model preview"
      aria-busy={loading}
    >
      <header className="ds-m-model-preview-header">
        <h2 className="ds-m-model-preview-title">Model preview</h2>
        {showRowCount && preview && (
          <span className="ds-m-model-preview-count">
            {preview.rows.length} {preview.rows.length === 1 ? 'row' : 'rows'}
          </span>
        )}
      </header>

      {showEmpty ? (
        <p
          className="ds-m-model-preview-empty"
          data-testid="model-preview-empty"
          role="status"
        >
          No preview available. Add a table to the model to preview data.
        </p>
      ) : (
        <DataGrid
          columns={preview?.columns ?? []}
          rows={preview?.rows ?? []}
          truncated={preview?.truncated ?? false}
          loading={loading}
          error={error ?? undefined}
          {...(pivot
            ? {
                selectedColumns: new Set(selected),
                onHeaderClick: (index: number, event?: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
                  const name = columnNames[index];
                  if (!name) return;
                  const additive = !!event && (event.ctrlKey || event.metaKey || event.shiftKey);
                  setSelected((current) =>
                    additive ? (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]) : current.length === 1 && current[0] === name ? [] : [name],
                  );
                },
                onHeaderMenu: (index: number, x: number, y: number) => {
                  const name = columnNames[index];
                  if (!name) return;
                  if (!selected.includes(name) && !pivotFieldOf(name)) setSelected([name]);
                  setMenu({ column: name, x, y });
                },
              }
            : {})}
        />
      )}
      {menu && pivot ? (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setMenu(null)} />
          <div
            role="menu"
            data-testid="model-pivot-menu"
            style={{ position: 'fixed', left: menu.x, top: menu.y, zIndex: 1000, minWidth: 170, padding: 4, background: '#fff', border: '1px solid #c8c8c8', boxShadow: '0 4px 16px rgba(0,0,0,.18)' }}
          >
            {(() => {
              const field = pivotFieldOf(menu.column);
              const columns = selected.includes(menu.column) ? selected : [menu.column];
              const items: ReactElement[] = [];
              if (!field) {
                items.push(
                  <button
                    key="pivot"
                    type="button"
                    role="menuitem"
                    style={menuItem}
                    data-testid="model-pivot-action"
                    disabled={columns.length < 2}
                    title={columns.length < 2 ? 'Select two or more columns first (Ctrl/Cmd-click)' : undefined}
                    onClick={() => {
                      setMenu(null);
                      setSelected([]);
                      pivot.onPivot(columns);
                    }}
                  >
                    Pivot
                  </button>,
                );
              } else {
                items.push(
                  <button key="rename" type="button" role="menuitem" style={menuItem} data-testid="model-pivot-rename" onClick={() => { setRenaming({ ...field, current: menu.column }); setMenu(null); }}>
                    Rename…
                  </button>,
                  <button key="remove" type="button" role="menuitem" style={menuItem} data-testid="model-pivot-remove" onClick={() => { setMenu(null); pivot.onRemove(field.pivotId); }}>
                    Remove Pivot
                  </button>,
                );
              }
              return items;
            })()}
          </div>
        </>
      ) : null}
      {renaming && pivot ? (
        <PromptDialog
          title="Rename Pivot Field"
          label="Name"
          initial={renaming.current}
          onOk={(value) => {
            pivot.onRename(renaming.pivotId, renaming.field, value);
            setRenaming(null);
          }}
          onClose={() => setRenaming(null)}
        />
      ) : null}
    </section>
  );
}

export default ModelPreview;
