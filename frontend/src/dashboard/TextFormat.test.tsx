// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextFormat } from './TextFormat';
import type { Zone2 } from './spec2';

function makeZone(overrides: Partial<Zone2> = {}): Zone2 {
  return { type: 'text', ...overrides } as Zone2;
}

describe('TextFormat', () => {
  afterEach(() => {
    cleanup();
  });

  it('controls font size and emits an integer patch', () => {
    const onChange = vi.fn();
    render(
      <TextFormat
        zone={makeZone({ fontSize: 18 })}
        onChange={onChange}
      />,
    );

    const input = screen.getByRole('spinbutton', {
      name: 'Font size',
    }) as HTMLInputElement;

    expect(input.type).toBe('number');
    expect(input.min).toBe('6');
    expect(input.max).toBe('96');
    expect(input.step).toBe('1');
    expect(input.value).toBe('18');

    fireEvent.change(input, { target: { value: '24' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ fontSize: 24 });
  });

  it('clears the font size when the input is emptied', () => {
    const onChange = vi.fn();
    render(
      <TextFormat
        zone={makeZone({ fontSize: 18 })}
        onChange={onChange}
      />,
    );

    const input = screen.getByRole('spinbutton', { name: 'Font size' });
    fireEvent.change(input, { target: { value: '' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ fontSize: undefined });
  });

  it('reflects and toggles bold formatting', () => {
    const onChange = vi.fn();
    render(
      <TextFormat
        zone={makeZone({ bold: false })}
        onChange={onChange}
      />,
    );

    const button = screen.getByRole('button', { name: 'Bold' });
    expect(button.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(button);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ bold: true });
  });

  it('reflects and toggles italic formatting', () => {
    const onChange = vi.fn();
    render(
      <TextFormat
        zone={makeZone({ italic: true })}
        onChange={onChange}
      />,
    );

    const button = screen.getByRole('button', { name: 'Italic' });
    expect(button.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(button);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ italic: false });
  });

  it('controls the text colour and emits colour changes', () => {
    const onChange = vi.fn();
    render(
      <TextFormat
        zone={makeZone({ color: '#123456' })}
        onChange={onChange}
      />,
    );

    const input = screen.getByLabelText('Text colour') as HTMLInputElement;
    expect(input.type).toBe('color');
    expect(input.value).toBe('#123456');

    fireEvent.change(input, { target: { value: '#abcdef' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ color: '#abcdef' });
  });

  it('reflects the current alignment and emits each alignment selection', () => {
    const onChange = vi.fn();
    render(
      <TextFormat
        zone={makeZone({ align: 'center' })}
        onChange={onChange}
      />,
    );

    expect(screen.getByRole('group', { name: 'Text alignment' })).toBeTruthy();

    const left = screen.getByRole('button', { name: 'Align left' });
    const center = screen.getByRole('button', { name: 'Align center' });
    const right = screen.getByRole('button', { name: 'Align right' });

    expect(left.getAttribute('aria-pressed')).toBe('false');
    expect(center.getAttribute('aria-pressed')).toBe('true');
    expect(right.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(left);
    fireEvent.click(center);
    fireEvent.click(right);

    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenNthCalledWith(1, { align: 'left' });
    expect(onChange).toHaveBeenNthCalledWith(2, { align: 'center' });
    expect(onChange).toHaveBeenNthCalledWith(3, { align: 'right' });
  });
});
