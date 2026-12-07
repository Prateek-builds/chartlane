// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import './FormatPane.css';

export interface LineStyle {
  show?: boolean;
  color?: string;
  width?: number;
}

export interface LinesFormatValue {
  grid?: LineStyle;
  zero?: LineStyle;
  ruler?: LineStyle;
  ticks?: LineStyle;
}

const ITEMS: ReadonlyArray<{ key: keyof LinesFormatValue; label: string; shown: boolean }> = [
  { key: 'grid', label: 'Grid lines', shown: true },
  { key: 'zero', label: 'Zero lines', shown: true },
  { key: 'ruler', label: 'Axis rulers', shown: false },
  { key: 'ticks', label: 'Axis ticks', shown: false },
];

/** Format > Lines: the grid, zero lines, axis rulers and ticks of the charts, each with show / colour / width. */
export function LinesFormat({ value, onChange }: { value: LinesFormatValue; onChange: (next: LinesFormatValue) => void }) {
  const patch = (key: keyof LinesFormatValue, change: Partial<LineStyle>) => {
    const merged: LineStyle = { ...(value[key] ?? {}), ...change };
    for (const k of Object.keys(merged) as Array<keyof LineStyle>) if (merged[k] === undefined || merged[k] === '') delete merged[k];
    const next = { ...value };
    if (Object.keys(merged).length) next[key] = merged;
    else delete next[key];
    onChange(next);
  };

  return (
    <section className="td-body" data-testid="lines-format">
      {ITEMS.map(({ key, label, shown }) => {
        const line = value[key] ?? {};
        return (
          <div key={key} className="format-lines-item">
            <h3>{label}</h3>
            <div className="td-row">
              <label className="td-label">
                <input
                  type="checkbox"
                  data-testid={`ln-${key}-show`}
                  checked={line.show ?? shown}
                  onChange={(event) => patch(key, { show: event.target.checked })}
                />
                Show
              </label>
            </div>
            <div className="td-row">
              <label className="td-label" htmlFor={`ln-${key}-color`}>Colour</label>
              <input
                id={`ln-${key}-color`}
                type="color"
                className="pf-swatch"
                data-testid={`ln-${key}-color`}
                value={/^#[0-9a-fA-F]{6}$/.test(line.color ?? '') ? (line.color as string) : '#bebebe'}
                onChange={(event) => patch(key, { color: event.target.value })}
              />
              <label className="td-label" htmlFor={`ln-${key}-width`}>Width</label>
              <input
                id={`ln-${key}-width`}
                type="number"
                min={0.5}
                step={0.5}
                className="td-input"
                data-testid={`ln-${key}-width`}
                value={line.width ?? ''}
                onChange={(event) => patch(key, { width: event.target.value === '' ? undefined : Number(event.target.value) })}
              />
            </div>
          </div>
        );
      })}
      <div className="td-row">
        <button type="button" className="td-btn" data-testid="ln-reset" onClick={() => onChange({})}>
          Reset
        </button>
      </div>
    </section>
  );
}
