// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import type { LogicalTable, Model, Relationship } from './types';

export const TABLE_DRAG_TYPE = 'application/x-chartlane-table';
export const LOGICAL_DRAG_TYPE = 'application/x-chartlane-logical';

const BOX_WIDTH = 200;
const BOX_HEIGHT = 70;
const GRID_GAP = 80;
const BOXES_PER_ROW = 3;

export interface TableDropPayload {
  schema?: string;
  name: string;
  connection?: string;
}

export interface LogicalCanvasProps {
  model: Model;
  selectedLogical?: string;
  onAddTable(table: TableDropPayload): void;
  onAddRelationship(fromId: string, toId: string): void;
  onEditRelationship(index: number): void;
  onOpenPhysical(logicalId: string): void;
  onRemove(logicalId: string): void;
}

interface Point {
  x: number;
  y: number;
}

interface BoxPosition {
  x: number;
  y: number;
}

function displayName(model: Model, logical: LogicalTable): string {
  if (logical.name && logical.name.trim()) return logical.name;
  return (
    model.tables.find((table) => table.id === logical.physical.root)?.name ??
    logical.id
  );
}

function joinedTableIds(logical: LogicalTable): string[] {
  const ids = new Set<string>([logical.physical.root]);
  for (const join of logical.physical.joins) ids.add(join.right);
  return Array.from(ids);
}

function physicalTableCount(logical: LogicalTable): number {
  const ids = new Set(joinedTableIds(logical));
  for (const union of logical.physical.unions) {
    for (const tableId of union.tables ?? []) ids.add(tableId);
  }
  return ids.size;
}

function knownFieldCount(model: Model, logical: LogicalTable): number | null {
  let total = 0;
  for (const tableId of joinedTableIds(logical)) {
    const table = model.tables.find((candidate) => candidate.id === tableId);
    if (!table) return null;
    const metadata = table as unknown as Record<string, unknown>;
    const columns = metadata.columns;
    const fields = metadata.fields;
    const count = Array.isArray(columns)
      ? columns.length
      : Array.isArray(fields)
        ? fields.length
        : null;
    if (count === null) return null;
    total += count;
  }
  return total;
}

function subtitle(model: Model, logical: LogicalTable): string {
  const fields = knownFieldCount(model, logical);
  if (fields !== null) return `${fields} ${fields === 1 ? 'field' : 'fields'}`;
  const tables = physicalTableCount(logical);
  return `${tables} ${tables === 1 ? 'table' : 'tables'}`;
}

function parseTableDrop(raw: string): TableDropPayload | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    if (typeof record.name !== 'string' || !record.name.trim()) return null;
    if (record.schema !== undefined && typeof record.schema !== 'string') {
      return null;
    }
    if (record.connection !== undefined && typeof record.connection !== 'string') {
      return null;
    }
    const table: TableDropPayload = { name: record.name };
    if (typeof record.schema === 'string') table.schema = record.schema;
    if (typeof record.connection === 'string') {
      table.connection = record.connection;
    }
    return table;
  } catch {
    return null;
  }
}

function hasDragType(transfer: DataTransfer, type: string): boolean {
  return Array.from(transfer.types).includes(type);
}

function positionFor(index: number): BoxPosition {
  return {
    x: (index % BOXES_PER_ROW) * (BOX_WIDTH + GRID_GAP),
    y: Math.floor(index / BOXES_PER_ROW) * (BOX_HEIGHT + GRID_GAP),
  };
}

function relationshipEndpoints(
  fromBox: BoxPosition,
  toBox: BoxPosition,
): { from: Point; to: Point } {
  const fromCenter = {
    x: fromBox.x + BOX_WIDTH / 2,
    y: fromBox.y + BOX_HEIGHT / 2,
  };
  const toCenter = {
    x: toBox.x + BOX_WIDTH / 2,
    y: toBox.y + BOX_HEIGHT / 2,
  };
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;
  if (dx === 0 && dy === 0) {
    return {
      from: { x: fromBox.x + BOX_WIDTH, y: fromCenter.y },
      to: { x: fromBox.x, y: fromCenter.y },
    };
  }
  const scale =
    1 /
    Math.max(
      Math.abs(dx) / (BOX_WIDTH / 2),
      Math.abs(dy) / (BOX_HEIGHT / 2),
    );
  return {
    from: { x: fromCenter.x + dx * scale, y: fromCenter.y + dy * scale },
    to: { x: toCenter.x - dx * scale, y: toCenter.y - dy * scale },
  };
}

function cardinalityMarker(
  relationship: Relationship,
  side: 'from' | 'to',
): string {
  return relationship.cardinality?.[side] === 'one' ? '1' : '*';
}

export function LogicalCanvas({
  model,
  selectedLogical,
  onAddTable,
  onAddRelationship,
  onEditRelationship,
  onOpenPhysical,
  onRemove,
}: LogicalCanvasProps) {
  const [draggedLogical, setDraggedLogical] = useState<string | null>(null);
  const positions = useMemo(() => {
    const result = new Map<string, BoxPosition>();
    model.logical.forEach((logical, index) => {
      result.set(logical.id, positionFor(index));
    });
    return result;
  }, [model.logical]);

  const count = model.logical.length;
  const columns = Math.min(BOXES_PER_ROW, Math.max(1, count));
  const rows = Math.max(1, Math.ceil(count / BOXES_PER_ROW));
  const canvasWidth =
    count === 0 ? 760 : columns * BOX_WIDTH + (columns - 1) * GRID_GAP;
  const canvasHeight =
    count === 0 ? 140 : rows * BOX_HEIGHT + (rows - 1) * GRID_GAP;

  function nameFor(logicalId: string): string {
    const logical = model.logical.find((candidate) => candidate.id === logicalId);
    return logical ? displayName(model, logical) : logicalId;
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    const transfer = event.dataTransfer;
    if (!transfer) return;
    if (
      draggedLogical !== null ||
      hasDragType(transfer, LOGICAL_DRAG_TYPE) ||
      hasDragType(transfer, TABLE_DRAG_TYPE)
    ) {
      event.preventDefault();
    }
  }

  function handleDragStart(
    event: DragEvent<HTMLDivElement>,
    logicalId: string,
  ): void {
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'link';
      event.dataTransfer.setData(LOGICAL_DRAG_TYPE, logicalId);
    }
    setDraggedLogical(logicalId);
  }

  function handleCanvasDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    const transfer = event.dataTransfer;
    if (!transfer) return;
    const logicalId = draggedLogical ?? transfer.getData(LOGICAL_DRAG_TYPE);
    if (logicalId && positions.has(logicalId)) {
      setDraggedLogical(null);
      return;
    }
    const table = parseTableDrop(transfer.getData(TABLE_DRAG_TYPE));
    if (table) onAddTable(table);
    setDraggedLogical(null);
  }

  function handleLogicalDrop(
    event: DragEvent<HTMLDivElement>,
    targetId: string,
  ): void {
    const transfer = event.dataTransfer;
    const sourceId =
      draggedLogical ?? (transfer ? transfer.getData(LOGICAL_DRAG_TYPE) : '');
    if (!sourceId || !positions.has(sourceId)) return;
    event.preventDefault();
    event.stopPropagation();
    setDraggedLogical(null);
    if (sourceId !== targetId) onAddRelationship(sourceId, targetId);
  }

  return (
    <div
      className="ds-m-logical-canvas"
      data-testid="logical-canvas"
      role="region"
      aria-label="Relationships canvas"
      onDragOver={handleDragOver}
      onDrop={handleCanvasDrop}
      style={{
        position: 'relative',
        width: canvasWidth,
        height: canvasHeight,
        overflow: 'hidden',
        border: '1px dashed #cbd5e1',
        background: '#f8fafc',
      }}
    >
      {count === 0 ? (
        <p className="ds-m-logical-empty" style={{ padding: 24 }}>
          Drag tables here to start. Add more tables to relate them.
        </p>
      ) : (
        <>
          <svg
            className="ds-m-logical-noodles"
            width={canvasWidth}
            height={canvasHeight}
            viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
            aria-label="Relationship connections"
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              pointerEvents: 'none',
            }}
          >
            {model.relationships.map((relationship, index) => {
              const fromBox = positions.get(relationship.from);
              const toBox = positions.get(relationship.to);
              if (!fromBox || !toBox) return null;
              const endpoints = relationshipEndpoints(fromBox, toBox);
              const label = `Edit relationship from ${nameFor(
                relationship.from,
              )} to ${nameFor(relationship.to)}`;
              return (
                <g
                  key={`relationship-${index}`}
                  className="ds-m-logical-noodle"
                  data-testid={`relationship-${index}`}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  onClick={(event) => {
                    event.stopPropagation();
                    onEditRelationship(index);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onEditRelationship(index);
                    }
                  }}
                  style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                >
                  <line
                    x1={endpoints.from.x}
                    y1={endpoints.from.y}
                    x2={endpoints.to.x}
                    y2={endpoints.to.y}
                    stroke="transparent"
                    strokeWidth={18}
                  />
                  <line
                    data-testid={`relationship-noodle-${index}`}
                    x1={endpoints.from.x}
                    y1={endpoints.from.y}
                    x2={endpoints.to.x}
                    y2={endpoints.to.y}
                    stroke="#64748b"
                    strokeWidth={2}
                    strokeLinecap="round"
                  />
                  {(['from', 'to'] as const).map((side) => {
                    const point = endpoints[side];
                    return (
                      <g key={side}>
                        <circle
                          className="ds-m-logical-marker"
                          cx={point.x}
                          cy={point.y}
                          r={9}
                          fill="#fff"
                          stroke="#64748b"
                        />
                        <text
                          className="ds-m-logical-marker"
                          data-testid={`relationship-${index}-${side}-marker`}
                          x={point.x}
                          y={point.y}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={12}
                          fontWeight={600}
                          fill="#334155"
                        >
                          {cardinalityMarker(relationship, side)}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
          {model.logical.map((logical, index) => {
            const position = positions.get(logical.id) ?? positionFor(index);
            const name = displayName(model, logical);
            const selected = selectedLogical === logical.id;
            return (
              <div
                key={logical.id}
                className={`ds-m-logical-box${selected ? ' ds-m-selected' : ''}`}
                data-testid={`logical-table-${logical.id}`}
                data-logical-id={logical.id}
                data-selected={selected ? 'true' : undefined}
                role="group"
                aria-label={`Logical table ${name}`}
                aria-current={selected ? 'true' : undefined}
                tabIndex={0}
                draggable
                onDragStart={(event) => handleDragStart(event, logical.id)}
                onDragEnd={() => setDraggedLogical(null)}
                onDragOver={handleDragOver}
                onDrop={(event) => handleLogicalDrop(event, logical.id)}
                onDoubleClick={() => onOpenPhysical(logical.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onRemove(logical.id);
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    onOpenPhysical(logical.id);
                  } else if (event.key === 'Delete') {
                    event.preventDefault();
                    onRemove(logical.id);
                  }
                }}
                style={{
                  position: 'absolute',
                  left: position.x,
                  top: position.y,
                  width: BOX_WIDTH,
                  height: BOX_HEIGHT,
                  zIndex: 1,
                  boxSizing: 'border-box',
                  padding: 8,
                  overflow: 'hidden',
                  border: '1px solid #94a3b8',
                  borderRadius: 6,
                  background: selected ? '#e0f2fe' : '#fff',
                  cursor: 'grab',
                }}
              >
                <button
                  type="button"
                  className="ds-m-logical-remove"
                  data-testid={`remove-logical-${logical.id}`}
                  aria-label={`Remove ${name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemove(logical.id);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 4,
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    fontSize: 16,
                  }}
                >
                  ×
                </button>
                <div
                  className="ds-m-logical-name"
                  style={{
                    paddingRight: 18,
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {name}
                </div>
                <div
                  className="ds-m-logical-field-count"
                  style={{ marginTop: 5, fontSize: 11, color: '#64748b' }}
                >
                  {subtitle(model, logical)}
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

export default LogicalCanvas;
