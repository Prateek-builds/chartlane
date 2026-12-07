// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DragEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  endDrag,
  getDragging,
  readDrop,
  startDrag,
  useDropTarget,
} from './dnd';
import type { DragPayload } from './dnd';
import type { Field, Pill } from './types';

const field: Field = { name: 'Region', type: 'string', role: 'dimension' };
const pill: Pill = { field: 'Sales', agg: 'SUM', discrete: false };
const fieldDrag: DragPayload = { kind: 'field', field, source: 'data' };
const pillDrag: DragPayload = { kind: 'pill', shelf: 'rows', index: 0, pill };

function transfer(): DataTransfer {
  const data: Record<string, string> = {};
  return {
    effectAllowed: 'all',
    dropEffect: 'none',
    setData: (type: string, value: string) => {
      data[type] = value;
    },
    getData: (type: string) => data[type] ?? '',
  } as unknown as DataTransfer;
}

function Source({ payload }: { payload: DragPayload }) {
  return (
    <button
      type="button"
      draggable
      data-testid="source"
      onDragStart={(e) => startDrag(e, payload)}
      onDragEnd={endDrag}
    >
      Drag
    </button>
  );
}

function Target({
  onDrop,
  accept,
}: {
  onDrop: (p: DragPayload, e: DragEvent) => void;
  accept?: (p: DragPayload) => boolean;
}) {
  const { props, isOver } = useDropTarget(onDrop, accept);
  return (
    <div data-testid="target" {...props}>
      <span data-testid="over">{String(isOver)}</span>
    </div>
  );
}

function Reader({ onRead }: { onRead: (p: DragPayload | null) => void }) {
  return <div data-testid="reader" onDrop={(e) => onRead(readDrop(e))} />;
}

afterEach(() => {
  cleanup();
  endDrag();
});

describe('native drag and drop', () => {
  it('serializes drags, reads drops, and clears drag state', () => {
    const dt = transfer();
    const read = vi.fn();
    render(
      <>
        <Source payload={fieldDrag} />
        <Reader onRead={read} />
      </>,
    );

    fireEvent.dragStart(screen.getByTestId('source'), { dataTransfer: dt });
    expect(dt.effectAllowed).toBe('move');
    expect(JSON.parse(dt.getData('application/x-chartlane'))).toEqual(fieldDrag);
    expect(getDragging()).toBe(fieldDrag);

    fireEvent.drop(screen.getByTestId('reader'), { dataTransfer: dt });
    expect(read).toHaveBeenCalledWith(fieldDrag);

    endDrag();
    expect(getDragging()).toBeNull();
  });

  it('highlights an accepting target and delivers its drop', () => {
    const dt = transfer();
    const dropped = vi.fn();
    render(
      <>
        <Source payload={fieldDrag} />
        <Target onDrop={dropped} />
      </>,
    );
    const target = screen.getByTestId('target');

    fireEvent.dragStart(screen.getByTestId('source'), { dataTransfer: dt });
    fireEvent.dragEnter(target, { dataTransfer: dt });
    expect(screen.getByTestId('over').textContent).toBe('true');

    fireEvent.dragLeave(target);
    expect(screen.getByTestId('over').textContent).toBe('false');

    // The module payload works even when dragover has no readable transfer.
    fireEvent.dragOver(target);
    expect(screen.getByTestId('over').textContent).toBe('true');

    fireEvent.drop(target, { dataTransfer: dt });
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(dropped.mock.calls[0][0]).toEqual(fieldDrag);
    expect(screen.getByTestId('over').textContent).toBe('false');
    expect(getDragging()).toBeNull();
  });

  it('rejects unwanted payloads without highlighting or dropping', () => {
    const dt = transfer();
    const dropped = vi.fn();
    render(
      <>
        <Source payload={pillDrag} />
        <Target onDrop={dropped} accept={(p) => p.kind === 'field'} />
      </>,
    );
    const target = screen.getByTestId('target');

    fireEvent.dragStart(screen.getByTestId('source'), { dataTransfer: dt });
    fireEvent.dragEnter(target, { dataTransfer: dt });
    fireEvent.dragOver(target, { dataTransfer: dt });
    expect(screen.getByTestId('over').textContent).toBe('false');

    fireEvent.drop(target, { dataTransfer: dt });
    expect(dropped).not.toHaveBeenCalled();
    expect(getDragging()).toBeNull();
  });

  it('readDrop falls back to the active drag for an empty transfer', () => {
    const read = vi.fn();
    render(
      <>
        <Source payload={pillDrag} />
        <Reader onRead={read} />
      </>,
    );

    fireEvent.dragStart(screen.getByTestId('source'), {
      dataTransfer: transfer(),
    });
    fireEvent.drop(screen.getByTestId('reader'), {
      dataTransfer: transfer(),
    });
    expect(read).toHaveBeenCalledWith(pillDrag);
  });
});
