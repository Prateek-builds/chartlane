// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageControl } from './PageControl';

type PageControlProps = Parameters<typeof PageControl>[0];

function makeProps(
  overrides: Partial<PageControlProps> = {},
): PageControlProps {
  return {
    field: 'Year',
    values: ['2020', '2021', '2022'],
    index: 0,
    playing: false,
    speed: 'normal',
    history: undefined,
    onIndex: vi.fn(),
    onPlayingChange: vi.fn(),
    onSpeed: vi.fn(),
    onHistory: vi.fn(),
    ...overrides,
  };
}

function PlaybackHarness({
  onIndex,
  onPlayingChange,
}: {
  onIndex: (index: number) => void;
  onPlayingChange: (playing: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  return (
    <PageControl
      field="Year"
      values={['2020', '2021', '2022']}
      index={index}
      playing={playing}
      speed="normal"
      history={undefined}
      onIndex={(nextIndex) => {
        onIndex(nextIndex);
        setIndex(nextIndex);
      }}
      onPlayingChange={(nextPlaying) => {
        onPlayingChange(nextPlaying);
        setPlaying(nextPlaying);
      }}
      onSpeed={() => undefined}
      onHistory={() => undefined}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PageControl', () => {
  it('plays on the speed timer, advances pages, and stops at the last page', () => {
    vi.useFakeTimers();

    const onIndex = vi.fn();
    const onPlayingChange = vi.fn();
    render(
      <PlaybackHarness
        onIndex={onIndex}
        onPlayingChange={onPlayingChange}
      />,
    );

    fireEvent.click(screen.getByTestId('pc-play'));
    expect(onPlayingChange).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('pc-play').getAttribute('aria-label')).toBe(
      'Pause',
    );

    act(() => {
      vi.advanceTimersByTime(799);
    });
    expect(onIndex).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onIndex).toHaveBeenCalledWith(1);

    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(onIndex).toHaveBeenCalledWith(2);
    expect(onPlayingChange).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('pc-play').getAttribute('aria-label')).toBe(
      'Play',
    );
  });

  it('stop pauses playback and resets to the first page', () => {
    const onIndex = vi.fn();
    const onPlayingChange = vi.fn();

    render(
      <PageControl
        {...makeProps({
          index: 2,
          onIndex,
          onPlayingChange,
        })}
      />,
    );

    fireEvent.click(screen.getByTestId('pc-stop'));

    expect(onPlayingChange).toHaveBeenCalledWith(false);
    expect(onIndex).toHaveBeenCalledWith(0);
  });

  it('slider changes emit the selected page index', () => {
    const onIndex = vi.fn();
    render(<PageControl {...makeProps({ onIndex })} />);

    fireEvent.change(screen.getByTestId('pc-slider'), {
      target: { value: '2' },
    });

    expect(onIndex).toHaveBeenCalledWith(2);
  });

  it('show history emits a complete history configuration', () => {
    const onHistory = vi.fn();
    render(<PageControl {...makeProps({ onHistory })} />);

    expect(screen.queryByTestId('pc-history-mode')).toBeNull();

    fireEvent.click(screen.getByTestId('pc-history'));

    expect(onHistory).toHaveBeenCalledWith({
      show: true,
      mode: 'marks',
      fade: false,
      length: 'all',
    });
  });
});

describe('PageControl member labels', () => {
  it('reads a date part as its name (January, Q2), not its number', () => {
    const base = { field: 'MONTH(Order Date)', values: [1, 2, 3], index: 0, playing: false, speed: 'normal' as const, history: undefined, onIndex: () => {}, onPlayingChange: () => {}, onSpeed: () => {}, onHistory: () => {} };
    const { rerender } = render(<PageControl {...base} part="month" />);
    expect(screen.getByTestId('pc-current').textContent).toBe('January');
    rerender(<PageControl {...base} part="quarter" index={1} />);
    expect(screen.getByTestId('pc-current').textContent).toBe('Q2');
    rerender(<PageControl {...base} part="year" values={[2022, 2023]} index={1} />);
    expect(screen.getByTestId('pc-current').textContent).toBe('2023');
  });
});
