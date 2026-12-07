// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import { AxisDialog } from '../dialogs/AxisDialog';
import { useStore } from '../store';
import { pillLabel } from '../types';
import type { Pill, SheetSpec } from '../types';

interface AxisEntry {
  key: string;
  label: string;
}

function isMeasurePill(pill: Pill): boolean {
  return Boolean(pill.agg && pill.agg !== 'NONE');
}

export function AxesMenu(props: { onClose: () => void }) {
  const { onClose } = props;
  const menuRef = useRef<HTMLDivElement>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);

  const sheet = useStore(
    (state) =>
      state.workbook.sheets[state.activeTab] as SheetSpec | undefined,
  );
  const setAxis = useStore((state) => state.setAxis);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const handleOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideMouseDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideMouseDown);
    };
  }, [onClose]);

  const rowMeasures = (sheet?.rows ?? []).filter(isMeasurePill);
  const columnMeasures = (sheet?.columns ?? []).filter(isMeasurePill);
  const measureKeys = Array.from(
    new Set([...rowMeasures, ...columnMeasures].map(pillLabel)),
  );

  const entries: AxisEntry[] = [];
  if (rowMeasures.length > 0) {
    entries.push({ key: 'rows', label: 'Rows axis' });
  }
  if (columnMeasures.length > 0) {
    entries.push({ key: 'columns', label: 'Columns axis' });
  }
  if (sheet?.dualAxis) {
    measureKeys.forEach((key) => {
      entries.push({ key, label: key });
    });
  }

  const editingEntry =
    entries.find((entry) => entry.key === editingKey) ?? null;
  const synchronized =
    measureKeys.length > 0 &&
    measureKeys.every((key) => sheet?.axes?.[key]?.synchronize === true);

  const toggleSynchronize = () => {
    const nextValue = !synchronized;
    measureKeys.forEach((key) => {
      setAxis(key, { synchronize: nextValue });
    });
  };

  return (
    <div
      ref={menuRef}
      data-testid="axes-menu"
      role="menu"
      aria-label="Axes"
      style={{
        position: 'absolute',
        zIndex: 1000,
        minWidth: 220,
        padding: 6,
        border: '1px solid #d0d0d0',
        borderRadius: 4,
        background: '#ffffff',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.16)',
        color: '#222222',
      }}
    >
      {entries.length === 0 && (
        <div data-testid="axes-empty" style={{ padding: '6px 10px' }}>
          No axes to edit
        </div>
      )}

      {entries.map((entry) => (
        <button
          key={`${entry.key}-${entry.label}`}
          type="button"
          role="menuitem"
          data-testid={`axes-item-${entry.key}`}
          onClick={() => setEditingKey(entry.key)}
          style={{
            display: 'block',
            width: '100%',
            padding: '7px 10px',
            border: 0,
            borderRadius: 3,
            background: 'transparent',
            color: 'inherit',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          {entry.label}
        </button>
      ))}

      {sheet?.dualAxis && measureKeys.length > 0 && (
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 10px',
            cursor: 'pointer',
          }}
        >
          <input
            data-testid="axes-sync"
            type="checkbox"
            checked={synchronized}
            onChange={toggleSynchronize}
          />
          <span>Synchronize dual axis</span>
        </label>
      )}

      {editingEntry && sheet && (
        <AxisDialog
          axisKey={editingEntry.key}
          value={sheet.axes?.[editingEntry.key] ?? {}}
          onApply={(value) => {
            setAxis(editingEntry.key, value);
            setEditingKey(null);
          }}
          onClose={() => setEditingKey(null)}
        />
      )}
    </div>
  );
}
