// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkMenu } from './MarkMenu';

const items = [
  { id: 'one', label: 'One' },
  { id: 'two', label: 'Two' },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('MarkMenu', () => {
  it('renders at the requested position and keeps the menu inside the window', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <MarkMenu
        x={12}
        y={24}
        items={items}
        onPick={onPick}
        onClose={onClose}
      />,
    );

    const menu = screen.getByTestId('mark-menu');
    expect(menu).toBe(screen.getByRole('menu'));
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.left).toBe('12px');
    expect(menu.style.top).toBe('24px');
    expect(menu.style.width).toBe('200px');
    expect(menu.style.height).toBe('64px');
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['One', 'Two']);

    rerender(
      <MarkMenu
        x={window.innerWidth - 100}
        y={window.innerHeight - 20}
        items={items}
        onPick={onPick}
        onClose={onClose}
      />,
    );

    expect(menu.style.left).toBe(`${window.innerWidth - 200 - 4}px`);
    expect(menu.style.top).toBe(
      `${window.innerHeight - (28 * items.length + 8) - 4}px`,
    );
  });

  it('picks an item and then closes', () => {
    const events: string[] = [];
    const onPick = vi.fn((id: string) => {
      events.push(`pick:${id}`);
    });
    const onClose = vi.fn(() => {
      events.push('close');
    });

    render(
      <MarkMenu
        x={0}
        y={0}
        items={items}
        onPick={onPick}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('menuitem', { name: 'Two' }));

    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('two');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['pick:two', 'close']);
  });

  it('closes when Escape is pressed', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();

    render(
      <MarkMenu
        x={0}
        y={0}
        items={items}
        onPick={onPick}
        onClose={onClose}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('closes on mousedown outside but not inside the menu', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();

    render(
      <>
        <button type="button" data-testid="outside">
          Outside
        </button>
        <MarkMenu
          x={0}
          y={0}
          items={items}
          onPick={onPick}
          onClose={onClose}
        />
      </>,
    );

    fireEvent.mouseDown(screen.getByRole('menuitem', { name: 'One' }));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('disables disabled items and does not pick them', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();

    render(
      <MarkMenu
        x={0}
        y={0}
        items={[{ id: 'disabled', label: 'Disabled', disabled: true }]}
        onPick={onPick}
        onClose={onClose}
      />,
    );

    const button = screen.getByRole('menuitem', {
      name: 'Disabled',
    }) as HTMLButtonElement;

    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('removes document listeners on unmount', () => {
    const addListener = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const onClose = vi.fn();

    const { unmount } = render(
      <MarkMenu
        x={0}
        y={0}
        items={items}
        onPick={vi.fn()}
        onClose={onClose}
      />,
    );

    const keydownRegistration = addListener.mock.calls.find(
      (call) => call[0] === 'keydown',
    );
    const mousedownRegistration = addListener.mock.calls.find(
      (call) => call[0] === 'mousedown',
    );

    expect(keydownRegistration).toBeDefined();
    expect(mousedownRegistration).toBeDefined();

    unmount();

    expect(removeListener.mock.calls).toContainEqual(keydownRegistration);
    expect(removeListener.mock.calls).toContainEqual(mousedownRegistration);

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
  });
});
