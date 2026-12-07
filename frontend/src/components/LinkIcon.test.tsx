// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LinkIcon } from './LinkIcon';

describe('LinkIcon', () => {
  it('renders active and inactive states', () => {
    render(
      <>
        <LinkIcon
          state="active"
          fieldName="Customer"
          onToggle={vi.fn()}
        />
        <LinkIcon
          state="inactive"
          fieldName="Order"
          onToggle={vi.fn()}
        />
      </>,
    );

    const active = screen.getByTestId('link-icon-Customer');
    expect(active.classList.contains('link-icon')).toBe(true);
    expect(active.getAttribute('aria-label')).toBe(
      'Link on Customer: active (click to toggle)',
    );
    expect(active.querySelector('svg')?.getAttribute('stroke')).toBe('#f28e2b');

    const inactive = screen.getByTestId('link-icon-Order');
    expect(inactive.classList.contains('link-icon')).toBe(true);
    expect(inactive.getAttribute('aria-label')).toBe(
      'Link on Order: inactive (click to toggle)',
    );
    expect(inactive.querySelector('svg')?.getAttribute('stroke')).toBe('#9a9a9a');
  });

  it('calls onToggle when clicked', () => {
    const onToggle = vi.fn();
    render(
      <LinkIcon state="inactive" fieldName="Sales" onToggle={onToggle} />,
    );

    fireEvent.click(screen.getByTestId('link-icon-Sales'));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('does not bubble clicks to the containing field row', () => {
    const onToggle = vi.fn();
    const onRowClick = vi.fn();

    render(
      <div onClick={onRowClick}>
        <LinkIcon state="active" fieldName="Region" onToggle={onToggle} />
      </div>,
    );

    fireEvent.click(screen.getByTestId('link-icon-Region'));

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
