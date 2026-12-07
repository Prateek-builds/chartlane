// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ChangeEvent } from 'react';
import type { Zone2 } from './spec2';

export interface TextFormatProps {
  zone: Zone2;
  onChange: (patch: Partial<Zone2>) => void;
}

export function TextFormat({ zone, onChange }: TextFormatProps) {
  const handleFontSizeChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;

    if (value === '') {
      onChange({ fontSize: undefined });
      return;
    }

    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) {
      onChange({ fontSize: Math.trunc(numericValue) });
    }
  };

  return (
    <div className="text-format">
      <input
        type="number"
        aria-label="Font size"
        min={6}
        max={96}
        step={1}
        value={zone.fontSize ?? ''}
        onChange={handleFontSizeChange}
      />

      <button
        type="button"
        aria-pressed={Boolean(zone.bold)}
        onClick={() => onChange({ bold: !zone.bold })}
      >
        Bold
      </button>

      <button
        type="button"
        aria-pressed={Boolean(zone.italic)}
        onClick={() => onChange({ italic: !zone.italic })}
      >
        Italic
      </button>

      <input
        type="color"
        aria-label="Text colour"
        value={zone.color ?? '#000000'}
        onChange={(event) => onChange({ color: event.currentTarget.value })}
      />

      <div role="group" aria-label="Text alignment">
        <button
          type="button"
          aria-pressed={zone.align === 'left'}
          onClick={() => onChange({ align: 'left' })}
        >
          Align left
        </button>
        <button
          type="button"
          aria-pressed={zone.align === 'center'}
          onClick={() => onChange({ align: 'center' })}
        >
          Align center
        </button>
        <button
          type="button"
          aria-pressed={zone.align === 'right'}
          onClick={() => onChange({ align: 'right' })}
        >
          Align right
        </button>
      </div>
    </div>
  );
}
