// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Zone2 } from './spec2';
import { EditTextDialog } from './EditTextDialog';
import { fillTextTokens } from './ZoneObjects';

const zone = { id: 't1', type: 'text', text: 'Hello', x: 0, y: 0, w: 1, h: 1, floating: false } as Zone2;

describe('EditTextDialog', () => {
  it('edits text and formatting and saves with OK', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<EditTextDialog zone={zone} onSave={onSave} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Edit Text' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Text content'), { target: { value: 'Sales overview' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Underline' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ text: 'Sales overview', bold: true, underline: true }));
    expect(onClose).toHaveBeenCalled();
  });

  it('inserts the Tableau name tokens and Cancel saves nothing', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<EditTextDialog zone={zone} onSave={onSave} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Insert'), { target: { value: '<Dashboard Name>' } });
    expect((screen.getByLabelText('Text content') as HTMLTextAreaElement).value).toContain('<Dashboard Name>');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('fills the tokens when rendering', () => {
    expect(fillTextTokens('<Dashboard Name> / <Sheet Name>', { 'Dashboard Name': 'Overview', 'Sheet Name': 'Sales' })).toBe('Overview / Sales');
    expect(fillTextTokens('<Page Name>', undefined)).toBe('<Page Name>');
  });
});
