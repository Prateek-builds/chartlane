// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { LabelOptions, Marks } from '../types';

type LineOptions = NonNullable<Marks['line']>;

const rowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
} as const;

const sectionStyle = {
  display: 'grid',
  gap: 4,
  justifyItems: 'start',
} as const;

export function MarksOptions(props: {
  marks: Marks;
  hasSizePill: boolean;
  onPatch: (patch: Partial<Marks>) => void;
  onEditLabelText?: () => void;
}) {
  const { marks, hasSizePill, onPatch, onEditLabelText } = props;
  const opacity = (marks.opacity ?? 1) * 100;
  const size = (marks.sizeValue ?? 0.5) * 100;
  const borderColor = marks.border?.color || '#000000';
  const label = marks.labelOptions ?? {};
  const showStack =
    marks.type === 'bar' || marks.type === 'area' || marks.type === 'automatic';
  const showLine =
    marks.type === 'line' || marks.type === 'area' || marks.type === 'automatic';

  const patchLine = (change: Partial<LineOptions>) => {
    onPatch({ line: { ...(marks.line ?? {}), ...change } });
  };

  const patchLabel = (change: Partial<LabelOptions>) => {
    onPatch({
      labelOptions: { ...(marks.labelOptions ?? {}), ...change },
    });
  };

  return (
    <div className="ao-marks-options" style={{ display: 'grid', gap: 8 }}>
      <section className="ao-section" style={sectionStyle}>
        <label className="ao-row" style={rowStyle}>
          <span>Opacity</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={opacity}
            data-testid="mo-opacity"
            aria-label="Opacity"
            onChange={(e) =>
              onPatch({ opacity: Number(e.currentTarget.value) / 100 })
            }
          />
          <span className="ao-value">{opacity}%</span>
        </label>

        <label className="ao-row" style={rowStyle}>
          <span>Size</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={size}
            disabled={hasSizePill}
            data-testid="mo-size"
            aria-label="Size"
            onChange={(e) =>
              onPatch({ sizeValue: Number(e.currentTarget.value) / 100 })
            }
          />
          <span className="ao-value">{size}</span>
        </label>

        <div className="ao-row ao-border" style={rowStyle}>
          <label className="ao-row" style={rowStyle}>
            <span>Border colour</span>
            <input
              type="color"
              value={borderColor}
              data-testid="mo-border-color"
              aria-label="Border colour"
              onChange={(e) =>
                onPatch({ border: { color: e.currentTarget.value } })
              }
            />
          </label>
          <label className="ao-check">
            <input
              type="checkbox"
              checked={marks.border == null}
              data-testid="mo-border-none"
              aria-label="None"
              onChange={(e) =>
                onPatch({
                  border: e.currentTarget.checked
                    ? null
                    : { color: borderColor },
                })
              }
            />
            <span>None</span>
          </label>
        </div>
      </section>

      {showStack && (
        <section className="ao-section" style={sectionStyle}>
          <label className="ao-row" style={rowStyle}>
            <span>Stack</span>
            <select
              value={marks.stack ?? 'auto'}
              data-testid="mo-stack"
              aria-label="Stack"
              onChange={(e) =>
                onPatch({
                  stack: e.currentTarget.value as NonNullable<Marks['stack']>,
                })
              }
            >
              <option value="auto">Auto</option>
              <option value="on">On</option>
              <option value="off">Off</option>
            </select>
          </label>
        </section>
      )}

      {showLine && (
        <section className="ao-section ao-line" style={sectionStyle}>
          <h4 className="ao-heading">Line</h4>
          <label className="ao-row" style={rowStyle}>
            <span>Type</span>
            <select
              value={marks.line?.type ?? 'linear'}
              data-testid="mo-line-type"
              aria-label="Type"
              onChange={(e) =>
                patchLine({
                  type: e.currentTarget.value as NonNullable<
                    LineOptions['type']
                  >,
                })
              }
            >
              <option value="linear">Linear</option>
              <option value="step">Step</option>
              <option value="jump">Jump</option>
            </select>
          </label>
          <label className="ao-row" style={rowStyle}>
            <span>Width</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={marks.line?.width ?? 2}
              data-testid="mo-line-width"
              aria-label="Width"
              onChange={(e) =>
                patchLine({ width: Number(e.currentTarget.value) })
              }
            />
          </label>
          <label className="ao-check">
            <input
              type="checkbox"
              checked={marks.line?.markers ?? false}
              data-testid="mo-line-markers"
              aria-label="Show markers"
              onChange={(e) =>
                patchLine({ markers: e.currentTarget.checked })
              }
            />
            <span>Show markers</span>
          </label>
        </section>
      )}

      <section className="ao-section ao-label" style={sectionStyle}>
        <h4 className="ao-heading">Label</h4>
        {onEditLabelText && (
          <button type="button" className="ao-btn" data-testid="mo-label-text" onClick={onEditLabelText}>
            Text… {marks.labelText ? '(custom)' : ''}
          </button>
        )}
        <label className="ao-check">
          <input
            type="checkbox"
            checked={label.show ?? false}
            data-testid="mo-label-show"
            aria-label="Show mark labels"
            onChange={(e) => patchLabel({ show: e.currentTarget.checked })}
          />
          <span>Show mark labels</span>
        </label>
        <label className="ao-row" style={rowStyle}>
          <span>Marks to label</span>
          <select
            value={label.which ?? 'all'}
            data-testid="mo-label-which"
            aria-label="Marks to label"
            onChange={(e) =>
              patchLabel({
                which: e.currentTarget.value as NonNullable<
                  LabelOptions['which']
                >,
              })
            }
          >
            <option value="all">All</option>
            <option value="minmax">Min/Max</option>
            <option value="selected">Selected</option>
            <option value="highlighted">Highlighted</option>
            <option value="ends">Line ends</option>
          </select>
        </label>
        <label className="ao-check">
          <input
            type="checkbox"
            checked={label.matchColor ?? false}
            data-testid="mo-label-match"
            aria-label="Match mark colour"
            onChange={(e) =>
              patchLabel({ matchColor: e.currentTarget.checked })
            }
          />
          <span>Match mark colour</span>
        </label>
        <label className="ao-check">
          <input
            type="checkbox"
            checked={label.halo ?? false}
            data-testid="mo-label-halo"
            aria-label="Halo"
            onChange={(e) => patchLabel({ halo: e.currentTarget.checked })}
          />
          <span>Halo</span>
        </label>
        <label className="ao-row" style={rowStyle}>
          <span>Alignment</span>
          <select
            value={label.align ?? 'automatic'}
            data-testid="mo-label-align"
            aria-label="Alignment"
            onChange={(e) => patchLabel({ align: e.currentTarget.value })}
          >
            <option value="automatic">Automatic</option>
            <option value="left">Left</option>
            <option value="center">Center</option>
            <option value="right">Right</option>
          </select>
        </label>
        <label className="ao-row" style={rowStyle}>
          <span>Direction</span>
          <select
            value={label.direction ?? 'horizontal'}
            data-testid="mo-label-direction"
            aria-label="Direction"
            onChange={(e) => patchLabel({ direction: e.currentTarget.value })}
          >
            <option value="horizontal">Horizontal</option>
            <option value="up">Up</option>
            <option value="down">Down</option>
          </select>
        </label>
      </section>
    </div>
  );
}
