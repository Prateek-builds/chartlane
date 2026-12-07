// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { ColorPalette, PaletteSpec } from '../types';
import { PALETTES, RAMPS, categorical, paletteLabel } from '../theme/palettes';
import './dialogs.css';

const PALETTE_NAMES = Object.keys(PALETTES);
const RAMP_NAMES = Object.keys(RAMPS);
const INITIAL_RAMP = RAMPS[RAMP_NAMES[0]];
const PALETTE_TYPES: PaletteSpec['type'][] = [
  'sequential',
  'diverging',
  'stepped',
];

function rampMiddle(colors: string[]): string {
  return colors[Math.floor(colors.length / 2)];
}

function parseNumber(value: string): number | undefined {
  if (value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function ColorPaletteDialog({
  kind,
  value,
  members = [],
  colorMap,
  onSave,
  onClose,
}: {
  kind: 'categorical' | 'continuous';
  value: ColorPalette | null | undefined;
  /** Members of the colour field, for assigning a colour to each. */
  members?: string[];
  colorMap?: Record<string, string>;
  onSave: (v: ColorPalette | null, map?: Record<string, string>) => void;
  onClose: () => void;
}) {
  const [assigned, setAssigned] = useState<Record<string, string>>({ ...(colorMap ?? {}) });
  const [picked, setPicked] = useState<string | null>(null);
  const initial: Partial<PaletteSpec> =
    value && typeof value !== 'string' ? value : {};
  const [palette, setPalette] = useState(
    typeof value === 'string' && PALETTE_NAMES.includes(value)
      ? value
      : PALETTE_NAMES[0],
  );
  const [type, setType] = useState<PaletteSpec['type']>(
    initial.type ?? 'sequential',
  );
  const [rampName, setRampName] = useState(RAMP_NAMES[0]);
  const [low, setLow] = useState(initial.low ?? INITIAL_RAMP[0]);
  const [mid, setMid] = useState(initial.mid ?? rampMiddle(INITIAL_RAMP));
  const [high, setHigh] = useState(
    initial.high ?? INITIAL_RAMP[INITIAL_RAMP.length - 1],
  );
  const [steps, setSteps] = useState(String(initial.steps ?? 5));
  const [reverse, setReverse] = useState(initial.reverse ?? false);
  const [center, setCenter] = useState(String(initial.center ?? 0));
  const [fullRange, setFullRange] = useState(
    initial.min == null && initial.max == null,
  );
  const [min, setMin] = useState(
    initial.min == null ? '' : String(initial.min),
  );
  const [max, setMax] = useState(
    initial.max == null ? '' : String(initial.max),
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const chooseRamp = (name: string) => {
    const colors = RAMPS[name] ?? INITIAL_RAMP;
    setRampName(name);
    setLow(colors[0]);
    setMid(rampMiddle(colors));
    setHigh(colors[colors.length - 1]);
  };

  const save = () => {
    if (kind === 'categorical') {
      onSave(palette, assigned);
      return;
    }

    const result: PaletteSpec = { type, low, high };
    if (type === 'diverging') {
      result.mid = mid;
      const parsedCenter = parseNumber(center);
      if (parsedCenter !== undefined) result.center = parsedCenter;
    }
    if (type === 'stepped') {
      const parsedSteps = parseNumber(steps);
      if (parsedSteps !== undefined) {
        result.steps = Math.min(10, Math.max(2, Math.round(parsedSteps)));
      }
    }
    if (reverse) result.reverse = true;
    if (!fullRange) {
      const parsedMin = parseNumber(min);
      const parsedMax = parseNumber(max);
      if (parsedMin !== undefined) result.min = parsedMin;
      if (parsedMax !== undefined) result.max = parsedMax;
    }
    onSave(result);
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="color-palette-dialog-title"
      >
        <div className="td-head">
          <h2 id="color-palette-dialog-title">Edit Colors</h2>
          <button
            type="button"
            className="td-btn"
            data-testid="cp-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="td-body">
          {kind === 'categorical' ? (
            <>
              <div className="td-row">
                <label className="td-label" htmlFor="cp-palette-select">
                  Palette
                </label>
                <select
                  id="cp-palette-select"
                  className="td-input"
                  data-testid="cp-palette"
                  value={palette}
                  onChange={(event) => setPalette(event.target.value)}
                >
                  {PALETTE_NAMES.map((name) => (
                    <option key={name} value={name}>{paletteLabel(name)}</option>
                  ))}
                </select>
              </div>
              <div
                className="td-row"
                aria-label="Palette preview"
                style={{ flexWrap: 'wrap', gap: 3, marginTop: 12 }}
              >
                {(PALETTES[palette] ?? []).map((color, index) => (
                  <span
                    key={`${color}-${index}`}
                    data-testid={`cp-swatch-${index}`}
                    title={color}
                    aria-label={`Color ${index + 1}: ${color}`}
                    style={{
                      width: 24,
                      height: 24,
                      backgroundColor: color,
                      border: '1px solid rgba(0, 0, 0, 0.15)',
                      borderRadius: 2,
                    }}
                  />
                ))}
              </div>
              {members.length > 0 && (
                <div data-testid="cp-members" style={{ marginTop: 12 }}>
                  <div className="td-label">Select Data Item</div>
                  <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid #d9dfe7', marginTop: 4 }}>
                    {members.map((member, index) => {
                      const base = categorical(palette)[index % (PALETTES[palette]?.length || 1)];
                      const color = assigned[member] ?? base;
                      return (
                        <button
                          key={member}
                          type="button"
                          data-testid={`cp-member-${member}`}
                          className="td-item"
                          aria-pressed={picked === member}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', background: picked === member ? '#e8eef6' : 'transparent', border: 0 }}
                          onClick={() => setPicked(member)}
                        >
                          <span data-testid={`cp-member-swatch-${member}`} style={{ width: 16, height: 16, background: color, border: '1px solid rgba(0,0,0,.2)' }} />
                          {member}
                        </button>
                      );
                    })}
                  </div>
                  <div className="td-row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
                    {(PALETTES[palette] ?? []).map((color, index) => (
                      <button
                        key={`${color}-${index}`}
                        type="button"
                        aria-label={`Assign ${color}`}
                        data-testid={`cp-assign-${index}`}
                        disabled={!picked}
                        style={{ width: 20, height: 20, background: color, border: '1px solid rgba(0,0,0,.25)' }}
                        onClick={() => picked && setAssigned((current) => ({ ...current, [picked]: color }))}
                      />
                    ))}
                    <label className="td-label">
                      Custom
                      <input
                        type="color"
                        data-testid="cp-custom-color"
                        disabled={!picked}
                        value={(picked && assigned[picked]) || '#4e79a7'}
                        onChange={(event) => picked && setAssigned((current) => ({ ...current, [picked]: event.target.value }))}
                      />
                    </label>
                    <button type="button" className="td-btn" data-testid="cp-assign-palette" onClick={() => setAssigned({})}>
                      Assign Palette
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
                <legend className="td-label">Palette type</legend>
                <div className="td-row" style={{ flexWrap: 'wrap' }}>
                  {PALETTE_TYPES.map((option) => (
                    <label key={option} className="td-label">
                      <input
                        type="radio"
                        name="cp-type"
                        value={option}
                        data-testid={`cp-type-${option}`}
                        checked={type === option}
                        onChange={() => setType(option)}
                      />
                      {option.charAt(0).toUpperCase() + option.slice(1)}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="td-row">
                <label className="td-label" htmlFor="cp-ramp-select">
                  Color ramp
                </label>
                <select
                  id="cp-ramp-select"
                  className="td-input"
                  data-testid="cp-ramp"
                  value={rampName}
                  onChange={(event) => chooseRamp(event.target.value)}
                >
                  {RAMP_NAMES.map((name) => (
                    <option key={name} value={name}>{paletteLabel(name)}</option>
                  ))}
                </select>
              </div>
              <div className="td-muted" style={{ margin: '6px 0 12px' }}>
                Selecting a ramp replaces the Low, Mid and High colors.
              </div>

              <div className="td-row" style={{ flexWrap: 'wrap' }}>
                <label className="td-label">
                  Low
                  <input
                    type="color"
                    className="td-input"
                    data-testid="cp-low"
                    value={low}
                    onChange={(event) => setLow(event.target.value)}
                  />
                </label>
                {type === 'diverging' && (
                  <label className="td-label">
                    Mid
                    <input
                      type="color"
                      className="td-input"
                      data-testid="cp-mid"
                      value={mid}
                      onChange={(event) => setMid(event.target.value)}
                    />
                  </label>
                )}
                <label className="td-label">
                  High
                  <input
                    type="color"
                    className="td-input"
                    data-testid="cp-high"
                    value={high}
                    onChange={(event) => setHigh(event.target.value)}
                  />
                </label>
              </div>

              {type === 'stepped' && (
                <div className="td-row" style={{ marginTop: 12 }}>
                  <label className="td-label">
                    Stepped color
                    <input
                      type="number"
                      className="td-input"
                      data-testid="cp-steps"
                      min={2}
                      max={10}
                      step={1}
                      value={steps}
                      onChange={(event) => setSteps(event.target.value)}
                    />
                  </label>
                  <span className="td-muted">Number of steps (2–10)</span>
                </div>
              )}

              <div className="td-row" style={{ marginTop: 12 }}>
                <label className="td-label">
                  <input
                    type="checkbox"
                    data-testid="cp-reverse"
                    checked={reverse}
                    onChange={(event) => setReverse(event.target.checked)}
                  />
                  Reversed
                </label>
              </div>

              {type === 'diverging' && (
                <div className="td-row" style={{ marginTop: 12 }}>
                  <label className="td-label">
                    Center
                    <input
                      type="number"
                      className="td-input"
                      data-testid="cp-center"
                      step="any"
                      value={center}
                      onChange={(event) => setCenter(event.target.value)}
                    />
                  </label>
                </div>
              )}

              <div className="td-row" style={{ marginTop: 12 }}>
                <label className="td-label">
                  <input
                    type="checkbox"
                    data-testid="cp-full"
                    checked={fullRange}
                    onChange={(event) => setFullRange(event.target.checked)}
                  />
                  Use full color range
                </label>
              </div>

              {!fullRange && (
                <div className="td-row" style={{ marginTop: 12 }}>
                  <label className="td-label">
                    Start
                    <input
                      type="number"
                      className="td-input"
                      data-testid="cp-min"
                      step="any"
                      value={min}
                      onChange={(event) => setMin(event.target.value)}
                    />
                  </label>
                  <label className="td-label">
                    End
                    <input
                      type="number"
                      className="td-input"
                      data-testid="cp-max"
                      step="any"
                      value={max}
                      onChange={(event) => setMax(event.target.value)}
                    />
                  </label>
                </div>
              )}
            </>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="cp-reset"
            style={{ marginRight: 'auto' }}
            onClick={() => onSave(null)}
          >
            Reset
          </button>
          <button
            type="button"
            className="td-btn"
            data-testid="cp-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="cp-save"
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
