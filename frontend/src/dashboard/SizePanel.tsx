// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type { DashboardSize2 } from './spec2';

type DimensionKey = 'w' | 'h' | 'minW' | 'minH' | 'maxW' | 'maxH';

interface DraftNumberInputProps {
  label: string;
  value: number | undefined;
  allowEmpty?: boolean;
  onValue: (value: number | undefined) => void;
}

function formatDraft(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

function DraftNumberInput({
  label,
  value,
  allowEmpty = false,
  onValue,
}: DraftNumberInputProps) {
  const [draft, setDraft] = useState(() => formatDraft(value));
  const lastEmission = useRef<{ value: number | undefined } | null>(null);

  useEffect(() => {
    const emission = lastEmission.current;

    // Preserve the user's draft when this value change came from that draft.
    // Synchronize normally for external changes to the controlled size prop.
    if (emission === null || !Object.is(emission.value, value)) {
      setDraft(formatDraft(value));
    }
    lastEmission.current = null;
  }, [value]);

  function handleDraft(nextDraft: string) {
    setDraft(nextDraft);
    lastEmission.current = null;

    if (nextDraft.trim() === '') {
      if (allowEmpty) {
        lastEmission.current = { value: undefined };
        onValue(undefined);
      }
      return;
    }

    const parsed = Number(nextDraft);
    if (!Number.isFinite(parsed)) {
      return;
    }

    const integer = Math.max(1, Math.round(parsed));
    lastEmission.current = { value: integer };
    onValue(integer);
  }

  return (
    <input
      type="number"
      aria-label={label}
      min={1}
      step={1}
      value={draft}
      onChange={(event) => handleDraft(event.target.value)}
    />
  );
}

/** Device presets of the Size section (Tableau's Desktop / Laptop / Tablet / Phone sizes). */
export const SIZE_PRESETS = [
  { id: 'desktop', label: 'Desktop Browser (1000 x 800)', w: 1000, h: 800 },
  { id: 'laptop', label: 'Laptop (1366 x 768)', w: 1366, h: 768 },
  { id: 'tablet', label: 'Tablet (768 x 1024)', w: 768, h: 1024 },
  { id: 'phone', label: 'Phone (375 x 667)', w: 375, h: 667 },
] as const;

export function SizePanel({
  size,
  onChange,
}: {
  size: DashboardSize2;
  onChange: (s: DashboardSize2) => void;
}) {
  function updateDimension(key: DimensionKey, value: number | undefined) {
    const next = { ...size };

    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }

    onChange(next);
  }

  function changeMode(mode: DashboardSize2['mode']) {
    if (mode === size.mode) {
      return;
    }

    if (mode === 'automatic') {
      onChange({ mode: 'automatic' });
      return;
    }

    if (mode === 'range') {
      if (size.mode === 'fixed') {
        onChange({
          mode: 'range',
          minW: size.w,
          maxW: size.w,
          minH: size.h,
          maxH: size.h,
        });
      } else {
        onChange({ mode: 'range' });
      }
      return;
    }

    if (size.mode === 'range') {
      onChange({
        mode: 'fixed',
        w: size.maxW ?? size.minW ?? 1000,
        h: size.maxH ?? size.minH ?? 1000,
      });
    } else {
      onChange({
        mode: 'fixed',
        w: size.w ?? 1000,
        h: size.h ?? 1000,
      });
    }
  }

  return (
    <div>
      <select
        aria-label="Size mode"
        value={size.mode}
        onChange={(event) =>
          changeMode(event.target.value as DashboardSize2['mode'])
        }
      >
        <option value="fixed">Fixed size</option>
        <option value="range">Range</option>
        <option value="automatic">Automatic</option>
      </select>

      <select
        aria-label="Device preset"
        data-testid="dash-size-preset"
        value={SIZE_PRESETS.find((preset) => size.mode === 'fixed' && preset.w === size.w && preset.h === size.h)?.id ?? ''}
        onChange={(event) => {
          const preset = SIZE_PRESETS.find((item) => item.id === event.target.value);
          if (preset) onChange({ mode: 'fixed', w: preset.w, h: preset.h });
        }}
      >
        <option value="">Custom size</option>
        {SIZE_PRESETS.map((preset) => (
          <option key={preset.id} value={preset.id}>{preset.label}</option>
        ))}
      </select>

      {size.mode === 'fixed' && (
        <>
          <DraftNumberInput
            label="Width"
            value={size.w}
            onValue={(value) => updateDimension('w', value)}
          />
          <DraftNumberInput
            label="Height"
            value={size.h}
            onValue={(value) => updateDimension('h', value)}
          />
        </>
      )}

      {size.mode === 'range' && (
        <>
          <DraftNumberInput
            label="Min width"
            value={size.minW}
            allowEmpty
            onValue={(value) => updateDimension('minW', value)}
          />
          <DraftNumberInput
            label="Min height"
            value={size.minH}
            allowEmpty
            onValue={(value) => updateDimension('minH', value)}
          />
          <DraftNumberInput
            label="Max width"
            value={size.maxW}
            allowEmpty
            onValue={(value) => updateDimension('maxW', value)}
          />
          <DraftNumberInput
            label="Max height"
            value={size.maxH}
            allowEmpty
            onValue={(value) => updateDimension('maxH', value)}
          />
        </>
      )}

      {size.mode === 'automatic' && <p>Fills the window</p>}
    </div>
  );
}
