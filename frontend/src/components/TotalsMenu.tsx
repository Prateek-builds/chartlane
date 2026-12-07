// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect } from 'react';
import type { Totals } from '../types';
import type { PercentOf } from '../percentOf';

export function TotalsMenu({
  totals,
  dimensions,
  onPatch,
  onClose,
  percentOf,
  onPercentOf,
}: {
  totals: Totals;
  dimensions: string[];
  onPatch: (patch: Partial<Totals>) => void;
  onClose: () => void;
  percentOf?: PercentOf;
  onPercentOf?: (mode: PercentOf) => void;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const subtotalFields = totals.subtotalFields ?? [];
  const allDimensionsSelected = subtotalFields.length === 0;

  const updateSubtotalField = (name: string, checked: boolean) => {
    let nextFields: string[];

    if (allDimensionsSelected) {
      // An empty list means every dimension is selected. Unchecking one
      // materializes the list so that dimension can be excluded.
      nextFields = checked
        ? []
        : dimensions.filter((dimension) => dimension !== name);
    } else if (checked) {
      nextFields = subtotalFields.includes(name)
        ? [...subtotalFields]
        : [...subtotalFields, name];
    } else {
      nextFields = subtotalFields.filter((dimension) => dimension !== name);
    }

    onPatch({ subtotalFields: nextFields });
  };

  return (
    <div
      data-testid="totals-menu"
      role="menu"
      aria-label="Totals"
      className="totals-menu"
      style={{
        position: 'absolute',
        zIndex: 1000,
        minWidth: 240,
        maxWidth: 320,
        padding: 12,
        border: '1px solid #d4d4d4',
        borderRadius: 4,
        background: '#ffffff',
        color: '#222222',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
        fontSize: 13,
      }}
    >
      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <input
          type="checkbox"
          data-testid="tm-grand-row"
          checked={totals.grandRow}
          onChange={(event) => onPatch({ grandRow: event.target.checked })}
        />
        <span>Show Row Grand Totals</span>
      </label>

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <input
          type="checkbox"
          data-testid="tm-grand-col"
          checked={totals.grandColumn}
          onChange={(event) =>
            onPatch({ grandColumn: event.target.checked })
          }
        />
        <span>Show Column Grand Totals</span>
      </label>

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <input
          type="checkbox"
          data-testid="tm-subtotals"
          checked={totals.subtotals}
          onChange={(event) => onPatch({ subtotals: event.target.checked })}
        />
        <span>Show Subtotals</span>
      </label>

      <label style={{ display: 'block', marginBottom: 10 }}>
        <span style={{ display: 'block', marginBottom: 4 }}>Grand totals</span>
        <select
          data-testid="tm-position"
          value={totals.position ?? 'after'}
          onChange={(event) =>
            onPatch({
              position: event.target.value as 'after' | 'before',
            })
          }
          style={{ width: '100%' }}
        >
          <option value="after">Bottom/Right</option>
          <option value="before">Top/Left</option>
        </select>
      </label>

      <label style={{ display: 'block', marginBottom: 10 }}>
        <span style={{ display: 'block', marginBottom: 4 }}>Total using</span>
        <select
          data-testid="tm-aggregation"
          value={totals.aggregation ?? 'auto'}
          onChange={(event) =>
            onPatch({
              aggregation: event.target.value as
                | 'auto'
                | 'sum'
                | 'avg'
                | 'min'
                | 'max',
            })
          }
          style={{ width: '100%' }}
        >
          <option value="auto">Automatic</option>
          <option value="sum">Sum</option>
          <option value="avg">Average</option>
          <option value="min">Minimum</option>
          <option value="max">Maximum</option>
        </select>
      </label>

      {onPercentOf && (
        <fieldset
          data-testid="tm-percent-of"
          style={{ margin: '0 0 10px', padding: '8px 0 0', border: 0, borderTop: '1px solid #e5e5e5' }}
        >
          <legend style={{ padding: '0 0 6px' }}>Percentage of</legend>
          {(
            [
              ['none', 'None'],
              ['table', 'Table'],
              ['pane', 'Pane'],
              ['cell', 'Cell'],
            ] as const
          ).map(([mode, label]) => (
            <label key={mode} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <input
                type="radio"
                name="tm-percent-of"
                data-testid={`tm-percent-${mode}`}
                checked={(percentOf ?? 'none') === mode}
                onChange={() => onPercentOf(mode)}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      )}

      {totals.subtotals && (
        <fieldset
          style={{
            margin: 0,
            padding: '8px 0 0',
            border: 0,
            borderTop: '1px solid #e5e5e5',
          }}
        >
          <legend style={{ padding: '0 0 6px' }}>Subtotal dimensions</legend>
          <div style={{ maxHeight: 180, overflowY: 'auto' }}>
            {dimensions.map((dimension, index) => (
              <label
                key={`${dimension}:${index}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 6,
                }}
              >
                <input
                  type="checkbox"
                  data-testid={`tm-sub-${dimension}`}
                  checked={
                    allDimensionsSelected ||
                    subtotalFields.includes(dimension)
                  }
                  onChange={(event) =>
                    updateSubtotalField(dimension, event.target.checked)
                  }
                />
                <span>{dimension}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
