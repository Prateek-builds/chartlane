// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Zone2 } from './spec2';
import { ZoneToolbar } from './ZoneToolbar';

const zone = (extra: Partial<Zone2> = {}): Zone2 =>
  ({ id: 'z1', type: 'sheet', sheet: 'A', x: 0, y: 0, w: 1, h: 1, floating: false, ...extra }) as Zone2;

describe('ZoneToolbar', () => {
  it('toggles Use as Filter from the funnel', () => {
    const onPatch = vi.fn();
    render(<ZoneToolbar zone={zone()} onPatch={onPatch} onRemove={vi.fn()} />);
    const funnel = screen.getByRole('button', { name: 'Use as filter' });
    expect(funnel.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(funnel);
    expect(onPatch).toHaveBeenCalledWith({ useAsFilter: true });
  });

  it('opens a menu with the Tableau entries for a sheet zone', () => {
    render(<ZoneToolbar zone={zone()} onPatch={vi.fn()} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    const menu = screen.getByRole('menu');
    for (const text of ['Use as Filter', 'Fit', 'Standard', 'Entire View', 'Fit Width', 'Fit Height', 'Title', 'Floating', 'Ignore Actions', 'Remove from Dashboard']) {
      expect(menu.textContent, text).toContain(text);
    }
  });

  it('shows only the general entries for a text zone', () => {
    render(<ZoneToolbar zone={zone({ type: 'text' })} onPatch={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Use as filter' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    const menu = screen.getByRole('menu');
    expect(menu.textContent).not.toContain('Fit Width');
    expect(menu.textContent).toContain('Floating');
  });

  it('patches fit, title and floating and closes the menu', () => {
    const onPatch = vi.fn();
    render(<ZoneToolbar zone={zone({ fit: 'standard' })} onPatch={onPatch} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Fit Width' }));
    expect(onPatch).toHaveBeenCalledWith({ fit: 'fit_width' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Title' }));
    expect(onPatch).toHaveBeenCalledWith({ showTitle: false });
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Floating' }));
    expect(onPatch).toHaveBeenCalledWith({ floating: true });
  });

  it('closes on Escape and removes from the menu and the trash button', () => {
    const onRemove = vi.fn();
    render(<ZoneToolbar zone={zone()} onPatch={vi.fn()} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from Dashboard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove zone z1' }));
    expect(onRemove).toHaveBeenCalledTimes(2);
  });

  it('offers Filters, Legends and Parameters submenus for a sheet zone', () => {
    const onFilter = vi.fn();
    const extra = {
      filters: [{ name: 'Region', checked: false }, { name: 'Segment', checked: true }],
      legends: [],
      parameters: [{ name: 'Top N', checked: false }],
      onFilter,
      onLegend: vi.fn(),
      onParameter: vi.fn(),
    };
    render(<ZoneToolbar zone={zone()} onPatch={vi.fn()} onRemove={vi.fn()} extra={extra} />);
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Filters/ }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'Segment' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Region' }));
    expect(onFilter).toHaveBeenCalledWith('Region');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Legends/ }));
    expect(screen.getByText('None available')).toBeTruthy();
  });

  it('renders the menu in a portal on document.body so the surface cannot clip it, flipped above a bottom zone', () => {
    const rect = (bottom: number, top: number) =>
      ({ left: 900, right: 940, top, bottom, width: 40, height: bottom - top, x: 900, y: top, toJSON: () => ({}) }) as DOMRect;
    const spyRect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('aria-label') === 'More options' ? rect(window.innerHeight - 4, window.innerHeight - 28) : rect(0, 0);
      });
    const spyHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(320);
    const { container } = render(<ZoneToolbar zone={zone()} onPatch={vi.fn()} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    const menu = screen.getByRole('menu');
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.position).toBe('fixed');
    expect(parseFloat(menu.style.top)).toBeLessThan(window.innerHeight - 28);
    expect(menu.textContent).toContain('Remove from Dashboard');
    spyRect.mockRestore();
    spyHeight.mockRestore();
  });

  it('the grip starts a pointer move for floating zones', () => {
    const onGrip = vi.fn();
    render(<ZoneToolbar zone={zone({ floating: true })} onPatch={vi.fn()} onRemove={vi.fn()} onGripPointerDown={onGrip} />);
    fireEvent.pointerDown(screen.getByTestId('zone-grip'));
    expect(onGrip).toHaveBeenCalled();
  });
});
