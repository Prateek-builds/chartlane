// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Zone2 } from './spec2';
import { ObjectDialog } from './ObjectDialog';

const z = (type: string, extra: Partial<Zone2> = {}): Zone2 =>
  ({ id: 'o1', type, x: 0, y: 0, w: 0, h: 0, floating: false, ...extra }) as Zone2;
const props = { sheets: ['Sheet 1', 'Sheet 2'], dashboards: ['Dash'], zones: [z('container', { id: 'c1' })] };

describe('ObjectDialog', () => {
  it('image: URL, fit, alt text and link', () => {
    const onSave = vi.fn();
    render(<ObjectDialog zone={z('image')} {...props} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Edit Image' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Image URL'), { target: { value: 'https://x/y.png' } });
    fireEvent.change(screen.getByLabelText('Alt text'), { target: { value: 'Logo' } });
    fireEvent.change(screen.getByLabelText('Link URL'), { target: { value: 'https://example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ src: 'https://x/y.png', alt: 'Logo', target: { url: 'https://example.com' } }));
  });

  it('web page: URL with a blocked-by-site note', () => {
    const onSave = vi.fn();
    render(<ObjectDialog zone={z('web')} {...props} onSave={onSave} onCancel={vi.fn()} />);
    expect(screen.getByText(/do not allow being shown/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Web page URL'), { target: { value: 'https://example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith({ url: 'https://example.com' });
  });

  it('navigation button: label, tooltip and a sheet destination; or show/hide a container', () => {
    const onSave = vi.fn();
    render(<ObjectDialog zone={z('button')} {...props} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Button text'), { target: { value: 'Go' } });
    fireEvent.change(screen.getByLabelText('Destination type'), { target: { value: 'sheet' } });
    fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'Sheet 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ label: 'Go', target: { sheet: 'Sheet 2' } }));
    fireEvent.change(screen.getByLabelText('Destination type'), { target: { value: 'toggle' } });
    fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'c1' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ toggles: 'c1' }));
  });

  it('download button: format and label; Cancel does not save', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(<ObjectDialog zone={z('download')} {...props} onSave={onSave} onCancel={onCancel} />);
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'pdf' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ format: 'pdf' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});
