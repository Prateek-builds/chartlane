// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VennIcon } from './VennIcon';
import type { VennJoinType } from './VennIcon';

const cases: ReadonlyArray<{
  type: VennJoinType;
  label: string;
  regions: string[];
}> = [
  { type: 'inner', label: 'Inner join', regions: ['lens'] },
  { type: 'left', label: 'Left join', regions: ['left'] },
  { type: 'right', label: 'Right join', regions: ['right'] },
  { type: 'full', label: 'Full join', regions: ['left', 'right'] },
];

describe('VennIcon', () => {
  afterEach(() => {
    cleanup();
  });

  for (const testCase of cases) {
    it(`renders the ${testCase.label} regions and both circle outlines`, () => {
      const { container } = render(<VennIcon type={testCase.type} />);

      expect(
        screen.getByRole('img', { name: testCase.label }),
      ).toBeInTheDocument();
      const regions = Array.from(
        container.querySelectorAll('[data-region]'),
        (element) => element.getAttribute('data-region'),
      );
      expect(regions).toEqual(testCase.regions);
      expect(container.querySelectorAll('.ds-m-venn-outline')).toHaveLength(2);
    });
  }

  it('is an accessible pressed button when clickable and selected', () => {
    const onClick = vi.fn();
    render(<VennIcon type="left" selected onClick={onClick} />);

    const button = screen.getByRole('button', { name: 'Left join' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveClass('ds-m-venn-selected');

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('uses separate clipping paths for multiple inner-join icons', () => {
    const { container } = render(
      <>
        <VennIcon type="inner" />
        <VennIcon type="inner" />
      </>,
    );

    const ids = Array.from(
      container.querySelectorAll('clipPath'),
      (element) => element.getAttribute('id'),
    );
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);
  });
});
