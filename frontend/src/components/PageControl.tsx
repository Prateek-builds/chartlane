// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { datePartLabel } from '../datePartLabel';
import { useEffect } from 'react';
import type { PagesUi } from '../types';
import './PageControl.css';

type PageSpeed = 'slow' | 'normal' | 'fast';
type PageHistory = NonNullable<PagesUi['history']>;

const DEFAULT_HISTORY: PageHistory = {
  show: false,
  mode: 'marks',
  fade: false,
  length: 'all',
};

function speedMs(speed: PageSpeed): number {
  if (speed === 'slow') {
    return 1500;
  }
  if (speed === 'fast') {
    return 350;
  }
  return 800;
}

export function PageControl(props: {
  field: string;
  values: Array<string | number>;
  /** The date part of the Pages field: its members read January, Q1, Week 3... instead of 1, 1, 3. */
  part?: string | null;
  index: number;
  playing: boolean;
  speed: 'slow' | 'normal' | 'fast';
  history: PagesUi['history'] | undefined;
  onIndex: (i: number) => void;
  onPlayingChange: (p: boolean) => void;
  onSpeed: (s: 'slow' | 'normal' | 'fast') => void;
  onHistory: (h: NonNullable<PagesUi['history']>) => void;
}) {
  const lastIndex = props.values.length - 1;
  const currentValue = props.values[props.index];
  const currentHistory = props.history ?? DEFAULT_HISTORY;

  useEffect(() => {
    if (!props.playing || props.values.length === 0) {
      return undefined;
    }

    let cursor = props.index;
    const timer = window.setInterval(() => {
      if (cursor >= lastIndex) {
        window.clearInterval(timer);
        props.onPlayingChange(false);
        return;
      }

      cursor = Math.min(cursor + 1, lastIndex);
      props.onIndex(cursor);

      if (cursor >= lastIndex) {
        window.clearInterval(timer);
        props.onPlayingChange(false);
      }
    }, speedMs(props.speed));

    return () => window.clearInterval(timer);
  }, [
    props.playing,
    props.values.length,
    props.index,
    props.speed,
    props.onIndex,
    props.onPlayingChange,
    lastIndex,
  ]);

  const updateHistory = (changes: Partial<PageHistory>) => {
    props.onHistory({
      ...currentHistory,
      ...changes,
    });
  };

  return (
    <section className="page-control" data-testid="page-control">
      <div className="page-control-title">Page: {props.field}</div>

      <div
        className="page-control-current"
        data-testid="pc-current"
        aria-live="polite"
      >
        {currentValue === undefined ? '' : datePartLabel(props.part, currentValue)}
      </div>

      <input
        className="page-control-slider"
        data-testid="pc-slider"
        type="range"
        aria-label="Page"
        min={0}
        max={Math.max(0, lastIndex)}
        step={1}
        value={props.index}
        disabled={props.values.length === 0}
        onChange={(event) => props.onIndex(Number(event.currentTarget.value))}
      />

      <div className="page-control-transport">
        <button
          type="button"
          data-testid="pc-back"
          aria-label="Back"
          title="Previous page"
          disabled={props.values.length === 0 || props.index <= 0}
          onClick={() => props.onIndex(Math.max(0, props.index - 1))}
        >
          Back
        </button>

        <button
          type="button"
          className="page-control-play"
          data-testid="pc-play"
          aria-label={props.playing ? 'Pause' : 'Play'}
          title={props.playing ? 'Pause playback' : 'Play pages'}
          onClick={() => props.onPlayingChange(!props.playing)}
        >
          {props.playing ? 'Pause' : 'Play'}
        </button>

        <button
          type="button"
          data-testid="pc-stop"
          aria-label="Stop"
          title="Stop and return to the first page"
          onClick={() => {
            props.onPlayingChange(false);
            props.onIndex(0);
          }}
        >
          Stop
        </button>

        <button
          type="button"
          data-testid="pc-forward"
          aria-label="Forward"
          title="Next page"
          disabled={
            props.values.length === 0 || props.index >= lastIndex
          }
          onClick={() =>
            props.onIndex(Math.min(lastIndex, props.index + 1))
          }
        >
          Forward
        </button>

        <label className="page-control-speed">
          <span>Speed</span>
          <select
            data-testid="pc-speed"
            aria-label="Playback speed"
            value={props.speed}
            onChange={(event) =>
              props.onSpeed(event.currentTarget.value as PageSpeed)
            }
          >
            <option value="slow">Slow</option>
            <option value="normal">Normal</option>
            <option value="fast">Fast</option>
          </select>
        </label>
      </div>

      <div className="page-control-history">
        <label className="page-control-checkbox">
          <input
            type="checkbox"
            data-testid="pc-history"
            checked={currentHistory.show}
            onChange={(event) =>
              updateHistory({ show: event.currentTarget.checked })
            }
          />
          <span>Show History</span>
        </label>

        {currentHistory.show && (
          <div className="page-control-history-options">
            <label>
              <span>Mode</span>
              <select
                data-testid="pc-history-mode"
                aria-label="History mode"
                value={currentHistory.mode}
                onChange={(event) =>
                  updateHistory({
                    mode: event.currentTarget.value as 'marks' | 'trails',
                  })
                }
              >
                <option value="marks">Marks</option>
                <option value="trails">Trails</option>
              </select>
            </label>

            <label className="page-control-checkbox">
              <input
                type="checkbox"
                data-testid="pc-fade"
                checked={currentHistory.fade ?? false}
                onChange={(event) =>
                  updateHistory({ fade: event.currentTarget.checked })
                }
              />
              <span>Fade</span>
            </label>

            <label>
              <span>Length</span>
              <select
                data-testid="pc-length"
                aria-label="History length"
                value={String(currentHistory.length ?? 'all')}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  updateHistory({
                    length: value === 'all' ? 'all' : Number(value),
                  });
                }}
              >
                <option value="all">All</option>
                <option value="3">3</option>
                <option value="5">5</option>
                <option value="10">10</option>
              </select>
            </label>
          </div>
        )}
      </div>
    </section>
  );
}
