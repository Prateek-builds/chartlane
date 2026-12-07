// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Zone2 } from './spec2';
import { frameStyle, ZoneFrame } from './ZoneFrame';

const rect = { x: 12, y: 34, w: 240, h: 120, z: 7 };

function makeZone(overrides: Partial<Zone2> = {}): Zone2 {
  return {
    id: 'z1',
    type: 'text',
    ...overrides,
  } as Zone2;
}

afterEach(() => {
  cleanup();
});

describe('ZoneFrame', () => {
  it('positions the frame and applies its box layout', () => {
    render(<ZoneFrame zone={makeZone()} rect={rect} />);

    const frame = screen.getByTestId('zone-z1');

    expect(frame.dataset.zoneType).toBe('text');
    expect(frame.style.position).toBe('absolute');
    expect(frame.style.left).toBe('12px');
    expect(frame.style.top).toBe('34px');
    expect(frame.style.width).toBe('240px');
    expect(frame.style.height).toBe('120px');
    expect(frame.style.zIndex).toBe('7');
    expect(frame.style.boxSizing).toBe('border-box');
    expect(frame.style.overflow).toBe('hidden');
    expect(frame.style.display).toBe('flex');
    expect(frame.style.flexDirection).toBe('column');
  });

  it('applies the zone background colour', () => {
    const zone = makeZone({ background: 'red' });
    render(<ZoneFrame zone={zone} rect={rect} />);

    expect(frameStyle(zone, rect).backgroundColor).toBe('red');
    expect(screen.getByTestId('zone-z1').style.backgroundColor).toBe('red');
  });

  it('renders borders only on the requested sides', () => {
    const zone = makeZone({
      border: {
        width: 2,
        color: 'red',
        style: 'dashed',
        sides: ['top', 'left'],
      },
    });
    render(<ZoneFrame zone={zone} rect={rect} />);

    const style = frameStyle(zone, rect);
    expect(style.borderTop).toBe('2px dashed red');
    expect(style.borderLeft).toBe('2px dashed red');
    expect(style.borderRight).toBeUndefined();
    expect(style.borderBottom).toBeUndefined();

    const frame = screen.getByTestId('zone-z1');
    expect(frame.style.borderTopWidth).toBe('2px');
    expect(frame.style.borderTopStyle).toBe('dashed');
    expect(frame.style.borderTopColor).toBe('red');
    expect(frame.style.borderLeftWidth).toBe('2px');
    expect(frame.style.borderRight).toBe('');
    expect(frame.style.borderBottom).toBe('');
  });

  it('uses border defaults on all sides when sides are omitted', () => {
    const style = frameStyle(makeZone({ border: {} }), rect);

    expect(style.borderTop).toBe('1px solid #ccc');
    expect(style.borderRight).toBe('1px solid #ccc');
    expect(style.borderBottom).toBe('1px solid #ccc');
    expect(style.borderLeft).toBe('1px solid #ccc');
  });

  it('shows a non-empty title by default and keeps children in the body', () => {
    render(
      <ZoneFrame zone={makeZone({ title: 'Revenue' })} rect={rect}>
        <span>Body content</span>
      </ZoneFrame>,
    );

    expect(screen.getByTestId('zone-z1-header').textContent).toBe('Revenue');
    const body = screen.getByTestId('zone-z1-body');
    expect(body.contains(screen.getByText('Body content'))).toBe(true);
    expect(body.style.display).toBe('flex');
    expect(body.style.flexDirection).toBe('column');
  });

  it('hides the header when disabled or when the title is empty', () => {
    const { rerender } = render(
      <ZoneFrame
        zone={makeZone({ title: 'Revenue', showTitle: false })}
        rect={rect}
      />,
    );

    expect(screen.queryByTestId('zone-z1-header')).toBeNull();
    expect(screen.queryByText('Revenue')).toBeNull();

    rerender(
      <ZoneFrame
        zone={makeZone({ title: '', showTitle: true })}
        rect={rect}
      />,
    );
    expect(screen.queryByTestId('zone-z1-header')).toBeNull();

    rerender(
      <ZoneFrame
        zone={makeZone({ title: '   ', showTitle: true })}
        rect={rect}
      />,
    );
    expect(screen.queryByTestId('zone-z1-header')).toBeNull();
    expect(screen.getByTestId('zone-z1-body')).toBeTruthy();
  });
});
