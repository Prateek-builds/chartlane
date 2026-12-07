// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Filter } from '../types';
import { DomainRange } from './DomainRange';

const baseFilter: Filter = {
  field: {
    field: 'Amount',
    agg: 'SUM',
    discrete: false,
  },
  kind: 'range',
  context: false,
  show: true,
};

function makeFilter(overrides: Partial<Filter> = {}): Filter {
  return { ...baseFilter, ...overrides };
}

const dateReadoutOptions: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
};

function formatDate(value: string): string {
  return new Date(Date.parse(value)).toLocaleDateString(
    undefined,
    dateReadoutOptions,
  );
}

afterEach(() => {
  cleanup();
});

describe('DomainRange', () => {
  it('shows numeric readouts and writes numeric slider values', () => {
    const update = vi.fn();
    const filter = makeFilter({ min: null, max: null });

    render(
      <DomainRange
        filter={filter}
        domain={['1', '5', '10']}
        update={update}
      />,
    );

    expect(screen.getByTestId('fc-readout').textContent).toBe('1 – 10');

    const minimum = screen.getByLabelText(
      'Minimum slider',
    ) as HTMLInputElement;
    const maximum = screen.getByLabelText(
      'Maximum slider',
    ) as HTMLInputElement;

    expect(minimum.value).toBe('1');
    expect(maximum.value).toBe('10');
    expect(minimum.min).toBe('1');
    expect(minimum.max).toBe('10');

    fireEvent.change(minimum, { target: { value: '4' } });

    expect(update).toHaveBeenCalledWith({
      ...filter,
      min: 4,
      max: 10,
    });
  });

  it('formats date readouts and writes ISO UTC dates', () => {
    const update = vi.fn();
    const filter = makeFilter({ min: null, max: null });
    const domain = ['2024-01-01', '2024-01-03'];

    render(<DomainRange filter={filter} domain={domain} update={update} />);

    expect(screen.getByTestId('fc-readout').textContent).toBe(
      `${formatDate('2024-01-01')} – ${formatDate('2024-01-03')}`,
    );

    const minimum = screen.getByLabelText(
      'Minimum slider',
    ) as HTMLInputElement;
    expect(minimum.step).toBe('86400000');

    fireEvent.change(minimum, {
      target: { value: String(Date.parse('2024-01-02')) },
    });

    expect(update).toHaveBeenCalledWith({
      ...filter,
      min: '2024-01-02',
      max: '2024-01-03',
    });
  });

  it('renders nothing for a mixed domain', () => {
    const update = vi.fn();
    const { container } = render(
      <DomainRange
        filter={makeFilter()}
        domain={['1', 'not-a-number']}
        update={update}
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(screen.queryByLabelText('Minimum slider')).toBeNull();
  });

  it('resets both bounds with the All button', () => {
    const update = vi.fn();
    const filter = makeFilter({ min: 2, max: 8 });

    render(
      <DomainRange
        filter={filter}
        domain={['1', '10']}
        update={update}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reset range' }));

    expect(update).toHaveBeenCalledWith({
      ...filter,
      min: null,
      max: null,
    });
  });
});
