// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Fragment, useState } from 'react';
import type { DragEvent } from 'react';
import { TABLE_DRAG_TYPE } from '../TableList';
import JoinDialog from './JoinDialog';
import UnionDialog from './UnionDialog';
import type { UnionCandidate } from './UnionDialog';
import VennIcon from './VennIcon';
import { nextIds } from './reducer';
import type { ModelAction } from './reducer';
import type {
  Join,
  JoinClause,
  Model,
  PhysicalTable,
  PhysicalTableInput,
  Union,
} from './types';
import './model.css';

export interface PhysicalCanvasProps {
  model: Model;
  logicalId: string;
  fieldsOf(tableId: string): string[];
  /** Every table of the connection(s): a union may combine tables that are not on the canvas yet. */
  available?: DraggedTable[];
  onBack(): void;
  onChange(action: ModelAction): void;
}

const NEW_TABLE = 'new:';

interface DraggedTable {
  name: string;
  schema?: string;
  connection?: string;
}

interface UnionDialogState {
  union: Union;
  isNew: boolean;
}

interface PhysicalTableBoxProps {
  tableId: string;
  table: PhysicalTable | undefined;
  root?: boolean;
  onDrop(event: DragEvent<HTMLDivElement>, tableId: string): void;
}

function parseDraggedTable(serialized: string): DraggedTable | null {
  if (!serialized) return null;
  try {
    const value: unknown = JSON.parse(serialized);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.name !== 'string' || record.name.trim() === '') {
      return null;
    }
    if (record.schema !== undefined && typeof record.schema !== 'string') {
      return null;
    }
    if (
      record.connection !== undefined &&
      typeof record.connection !== 'string'
    ) {
      return null;
    }
    return {
      name: record.name,
      ...(record.schema === undefined ? {} : { schema: record.schema }),
      ...(record.connection === undefined
        ? {}
        : { connection: record.connection }),
    };
  } catch {
    return null;
  }
}

function qualifiedName(table: DraggedTable): string {
  return table.schema ? `${table.schema}.${table.name}` : table.name;
}

function matchingClauses(
  leftFields: string[],
  rightFields: string[],
): JoinClause[] {
  const availableRightFields = new Set(rightFields);
  return leftFields
    .filter((field) => availableRightFields.has(field))
    .map((field): JoinClause => ({ left: field, op: '=', right: field }));
}

function tableName(model: Model, tableId: string): string {
  return model.tables.find((table) => table.id === tableId)?.name ?? tableId;
}

function copyUnion(union: Union): Union {
  if (union.wildcard !== undefined) {
    return {
      id: union.id,
      addSourceColumn: union.addSourceColumn,
      wildcard: { ...union.wildcard },
    };
  }
  return {
    id: union.id,
    addSourceColumn: union.addSourceColumn,
    tables: [...(union.tables ?? [])],
  };
}

function unionLabel(model: Model, union: Union): string {
  if (union.wildcard !== undefined) {
    const { pattern, folder } = union.wildcard;
    return folder ? `${pattern} (${folder})` : pattern;
  }
  const names = (union.tables ?? []).map((tableId) =>
    tableName(model, tableId),
  );
  return names.length > 0 ? names.join(', ') : 'No tables selected';
}

function PhysicalTableBox({
  tableId,
  table,
  root = false,
  onDrop,
}: PhysicalTableBoxProps) {
  const detail = table
    ? table.custom_sql !== undefined
      ? 'Custom SQL'
      : table.table
    : 'Unknown physical table';

  return (
    <div
      className={`ds-m-physical-table${root ? ' ds-m-physical-table-root' : ''}`}
      data-testid={`physical-table-${tableId}`}
      role="group"
      aria-label={`${table?.name ?? tableId} physical table`}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => onDrop(event, tableId)}
    >
      {root && <span className="ds-m-physical-table-badge">Root</span>}
      <strong className="ds-m-physical-table-name">
        {table?.name ?? tableId}
      </strong>
      <span className="ds-m-physical-table-detail" title={detail}>
        {detail}
      </span>
    </div>
  );
}

export function PhysicalCanvas({
  model,
  logicalId,
  fieldsOf,
  available = [],
  onBack,
  onChange,
}: PhysicalCanvasProps) {
  const logical = model.logical.find((item) => item.id === logicalId);
  const [joinDialogIndex, setJoinDialogIndex] = useState<number | null>(null);
  const [unionDialog, setUnionDialog] = useState<UnionDialogState | null>(null);

  if (!logical) {
    return (
      <section className="ds-m-physical" data-testid="physical-canvas">
        <button type="button" onClick={onBack}>
          {'< Relationships'}
        </button>
        <p role="alert">Logical table not found.</p>
      </section>
    );
  }

  const displayName = logical.name || tableName(model, logical.physical.root);
  const editingJoin =
    joinDialogIndex === null
      ? undefined
      : logical.physical.joins[joinDialogIndex];
  const bare = (value: string): string => value.split('.').pop() ?? value;
  const inModel = new Set(model.tables.flatMap((table) => [table.table ?? '', bare(table.table ?? ''), table.name]));
  const seenNames = new Set<string>();
  const rootTable = model.tables.find((table) => table.id === logical.physical.root);
  const unionCandidates: UnionCandidate[] = [
    ...(rootTable ? [{ id: rootTable.id, name: rootTable.name, locked: true }] : []),
    ...model.tables
      .filter((table) => table.id !== logical.physical.root)
      .filter((table) => {
        const key = table.table ?? table.name;
        if (seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      })
      .map((table) => ({ id: table.id, name: table.name })),
    ...available
      .filter((table) => !inModel.has(qualifiedName(table)) && !inModel.has(table.name))
      .map((table) => ({ id: NEW_TABLE + qualifiedName(table), name: qualifiedName(table) })),
  ];

  function handleDrop(
    event: DragEvent<HTMLDivElement>,
    leftTableId: string,
  ): void {
    event.preventDefault();
    const dragged = parseDraggedTable(
      event.dataTransfer.getData(TABLE_DRAG_TYPE),
    );
    if (!dragged) return;

    const ids = nextIds(model);
    const qualified = qualifiedName(dragged);
    const input: PhysicalTableInput = {
      name: dragged.name,
      table: qualified,
      ...(dragged.connection === undefined
        ? {}
        : { connection: dragged.connection }),
    };

    // Reuse field metadata for a self-join; otherwise ModelEditor can resolve
    // fields for the newly allocated physical table id.
    const existingSource = model.tables.find(
      (table) => table.name === dragged.name && table.table === qualified,
    );
    const rightFields = fieldsOf(existingSource?.id ?? ids.tableId);
    // the dropped table has no id in the model yet, so its columns are looked up by name
    const on = matchingClauses(
      fieldsOf(leftTableId),
      rightFields.length > 0 ? rightFields : fieldsOf(qualified).length > 0 ? fieldsOf(qualified) : fieldsOf(dragged.name),
    );

    onChange({ type: 'addTable', table: input });
    onChange({
      type: 'addJoin',
      logicalId,
      join: {
        left: leftTableId,
        right: ids.tableId,
        type: 'inner',
        on,
      },
    });
    // addTable creates a logical table as well; only its physical table is
    // needed when the drop target is inside an existing logical table.
    onChange({ type: 'removeLogical', id: ids.logicalId });
  }

  function saveJoin(join: Join): void {
    if (joinDialogIndex === null) return;
    onChange({
      type: 'updateJoin',
      logicalId,
      index: joinDialogIndex,
      patch: join,
    });
    setJoinDialogIndex(null);
  }

  function deleteJoin(): void {
    if (joinDialogIndex === null) return;
    onChange({ type: 'removeJoin', logicalId, index: joinDialogIndex });
    setJoinDialogIndex(null);
  }

  function saveUnion(picked: Union): void {
    const dialog = unionDialog;
    if (!dialog) return;
    let chosen = picked;
    // an automatic (wildcard) union over the connection's tables: match table names by pattern and union every match
    if (picked.wildcard?.pattern && !picked.wildcard.folder && unionCandidates.length > 1) {
      const escaped = picked.wildcard.pattern.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      const matcher = new RegExp('^' + escaped + '$', 'i');
      const matches = unionCandidates.filter((candidate) => !candidate.locked && matcher.test(bare(candidate.name)));
      if (matches.length > 0) {
        chosen = { id: picked.id, tables: matches.map((candidate) => candidate.id), addSourceColumn: picked.addSourceColumn };
      }
    }
    let union = chosen;
    // tables picked from the connection that are not in the model yet: add them (without their own logical table)
    const fresh = (chosen.tables ?? []).filter((id) => id.startsWith(NEW_TABLE));
    if (fresh.length > 0) {
      const ids = nextIds(model);
      const replace: Record<string, string> = {};
      fresh.forEach((marker, offset) => {
        const qualified = marker.slice(NEW_TABLE.length);
        const source = available.find((table) => qualifiedName(table) === qualified);
        const tableId = 't' + (Number(ids.tableId.slice(1)) + offset);
        const logicalId = 'l' + (Number(ids.logicalId.slice(1)) + offset);
        replace[marker] = tableId;
        onChange({
          type: 'addTable',
          table: { name: source?.name ?? qualified, table: qualified, ...(source?.connection === undefined ? {} : { connection: source.connection }) },
        });
        onChange({ type: 'removeLogical', id: logicalId });
      });
      union = { ...chosen, tables: (chosen.tables ?? []).map((id) => replace[id] ?? id) } as Union;
    }
    if (dialog.isNew) {
      onChange({ type: 'addUnion', logicalId, union });
    } else {
      onChange({
        type: 'updateUnion',
        logicalId,
        unionId: dialog.union.id,
        patch: union,
      });
    }
    setUnionDialog(null);
  }

  function deleteUnion(): void {
    const dialog = unionDialog;
    if (!dialog) return;
    if (!dialog.isNew) {
      onChange({
        type: 'removeUnion',
        logicalId,
        unionId: dialog.union.id,
      });
    }
    setUnionDialog(null);
  }

  return (
    <section
      className="ds-m-physical"
      data-testid="physical-canvas"
      aria-label={`Physical model for ${displayName}`}
    >
      <header className="ds-m-physical-header">
        <nav className="ds-m-physical-breadcrumb" aria-label="Breadcrumb">
          <button
            type="button"
            className="ds-m-physical-back"
            onClick={onBack}
          >
            {'< Relationships'}
          </button>
          <span aria-hidden="true">/</span>
          <span className="ds-m-physical-logical-name">{displayName}</span>
        </nav>
        <button
          type="button"
          className="ds-m-physical-new-union"
          onClick={() =>
            setUnionDialog({
              isNew: true,
              union: {
                id: nextIds(model).unionId,
                tables: [],
                addSourceColumn: false,
              },
            })
          }
        >
          New Union
        </button>
      </header>

      <p className="ds-m-physical-help">
        Drop a table on a physical table to create an inner join.
      </p>

      <div className="ds-m-physical-flow">
        <div className="ds-m-physical-root-stack">
          <PhysicalTableBox
            tableId={logical.physical.root}
            table={model.tables.find(
              (table) => table.id === logical.physical.root,
            )}
            root
            onDrop={handleDrop}
          />
          {logical.physical.unions.map((union) => (
            <button
              key={union.id}
              type="button"
              className="ds-m-physical-union"
              data-testid={`physical-union-${union.id}`}
              onClick={() =>
                setUnionDialog({ isNew: false, union: copyUnion(union) })
              }
            >
              <strong>Union</strong>
              <span>{unionLabel(model, union)}</span>
            </button>
          ))}
        </div>

        {logical.physical.joins.map((join, index) => (
          <Fragment key={`${join.left}-${join.right}-${index}`}>
            <span
              className="ds-m-physical-join"
              data-testid={`physical-join-${index}`}
            >
              <VennIcon
                type={join.type}
                onClick={() => setJoinDialogIndex(index)}
              />
            </span>
            <PhysicalTableBox
              tableId={join.right}
              table={model.tables.find((table) => table.id === join.right)}
              onDrop={handleDrop}
            />
          </Fragment>
        ))}
      </div>

      {joinDialogIndex !== null && editingJoin && (
        <JoinDialog
          join={editingJoin}
          leftName={tableName(model, editingJoin.left)}
          rightName={tableName(model, editingJoin.right)}
          leftFields={fieldsOf(editingJoin.left)}
          rightFields={fieldsOf(editingJoin.right)}
          onSave={saveJoin}
          onDelete={deleteJoin}
          onClose={() => setJoinDialogIndex(null)}
        />
      )}

      {unionDialog && (
        <UnionDialog
          union={unionDialog.union}
          candidates={unionCandidates}
          onSave={saveUnion}
          onDelete={deleteUnion}
          onClose={() => setUnionDialog(null)}
        />
      )}
    </section>
  );
}

export default PhysicalCanvas;
