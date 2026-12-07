// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type * as React from 'react';
import type { Field, Pill } from './types';

export type DragPayload =
  | { kind: 'field'; field: Field; source: 'data'; /** Every selected field, when several were dragged together. */ fields?: Field[] }
  | { kind: 'pill'; shelf: string; index: number; pill: Pill }
  | { kind: 'analytics'; key: string };

// Existing shelf handlers use exhaustive two-branch narrowing. Preserve that
// contextual type by default; handlers that support analytics can explicitly
// opt into the complete union with useDropTarget<DragPayload>.
type LegacyDropPayload = Exclude<DragPayload, { kind: 'analytics' }>;

type DropTargetResult = {
  props: {
    onDragOver: (e: React.DragEvent) => void;
    onDragEnter: (e: React.DragEvent) => void;
    onDragLeave: () => void;
    onDrop: (e: React.DragEvent) => void;
  };
  isOver: boolean;
};

const MIME = 'application/x-chartlane';
let dragging: DragPayload | null = null;

export function startDrag(e: React.DragEvent, p: DragPayload): void {
  e.dataTransfer.setData(MIME, JSON.stringify(p));
  e.dataTransfer.effectAllowed = 'move';
  // Native dragover events cannot reliably read dataTransfer data.
  dragging = p;
}

export function getDragging(): DragPayload | null {
  return dragging;
}

export function readDrop(e: React.DragEvent): DragPayload | null {
  try {
    const raw = e.dataTransfer.getData(MIME);
    if (raw) return JSON.parse(raw) as DragPayload;
  } catch {
    // Fall back to the in-memory payload for restricted or empty transfers.
  }
  return dragging;
}

export function endDrag(): void {
  dragging = null;
}

// Keep the concrete legacy overload first so unannotated inline shelf handlers
// are contextually typed with the original two-variant union. Handlers typed
// with the complete DragPayload union remain assignable to this overload. The
// generic overload also supports explicit arguments such as
// useDropTarget<DragPayload> for analytics-aware drop targets.
export function useDropTarget(
  onDrop: (p: LegacyDropPayload, e: React.DragEvent) => void,
  accept?: (p: LegacyDropPayload) => boolean,
): DropTargetResult;
export function useDropTarget<P extends DragPayload>(
  onDrop: (p: P, e: React.DragEvent) => void,
  accept?: (p: P) => boolean,
): DropTargetResult;
export function useDropTarget<P extends DragPayload = LegacyDropPayload>(
  onDrop: (p: P, e: React.DragEvent) => void,
  accept?: (p: P) => boolean,
): DropTargetResult {
  const [isOver, setIsOver] = useState(false);
  const allows = (p: DragPayload | null): p is P =>
    p !== null && (!accept || accept(p as P));

  const hover = (e: React.DragEvent) => {
    if (!allows(getDragging())) {
      setIsOver(false);
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    setIsOver(true);
  };

  const leave = () => setIsOver(false);

  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    const p = readDrop(e);
    setIsOver(false);
    endDrag();
    if (allows(p)) onDrop(p, e);
  };

  return {
    props: {
      onDragOver: hover,
      onDragEnter: hover,
      onDragLeave: leave,
      onDrop: drop,
    },
    isOver,
  };
}
