// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewToolbar } from './ViewToolbar';

afterEach(() => {
  cleanup();
});

const leftActions = [
  { testId: 'vt-undo', label: 'Undo', handler: 'onUndo' },
  { testId: 'vt-redo', label: 'Redo', handler: 'onRedo' },
  { testId: 'vt-revert', label: 'Revert', handler: 'onRevert' },
  { testId: 'vt-refresh', label: 'Refresh', handler: 'onRefresh' },
  { testId: 'vt-pause', label: 'Pause', handler: 'onTogglePause' },
] as const;

describe('ViewToolbar', () => {
  it('disables the five left icon buttons when their handlers are missing', () => {
    render(<ViewToolbar />);

    for (const { testId, label } of leftActions) {
      const button = screen.getByTestId(testId) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-label')).toBe(label);
      expect(button.getAttribute('title')).toBe(label);
    }
  });

  it('enables the left icon buttons with handlers and calls the right handler', () => {
    const handlers = {
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onRevert: vi.fn(),
      onRefresh: vi.fn(),
      onTogglePause: vi.fn(),
    };

    render(<ViewToolbar {...handlers} />);

    for (const { testId, handler } of leftActions) {
      const button = screen.getByTestId(testId) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      fireEvent.click(button);
      expect(handlers[handler]).toHaveBeenCalledTimes(1);
    }
  });

  it('lists five download formats and downloads a PDF before closing the menu', () => {
    const onDownload = vi.fn();
    render(<ViewToolbar onDownload={onDownload} />);

    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByTestId('vt-download'));

    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Image',
      'Data',
      'Crosstab',
      'PDF',
      'PowerPoint',
    ]);

    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF' }));

    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload).toHaveBeenCalledWith('pdf');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes the Download menu on Escape and on an outside click', () => {
    render(<ViewToolbar onDownload={vi.fn()} />);
    const downloadButton = screen.getByTestId('vt-download');

    fireEvent.click(downloadButton);
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(downloadButton);
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows the comment count badge', () => {
    render(<ViewToolbar onToggleComments={vi.fn()} commentCount={3} />);

    const commentsButton = screen.getByTestId('vt-comments');
    const badge = within(commentsButton).getByText('3');
    expect(badge.classList.contains('srv-vt-badge')).toBe(true);
  });

  it('shows Original by default and uses a supplied custom view name', () => {
    const { rerender } = render(<ViewToolbar />);
    expect(screen.getByTestId('vt-customviews').textContent).toContain(
      'View: Original',
    );

    const onCustomViews = vi.fn();
    rerender(
      <ViewToolbar customViewName="My view" onCustomViews={onCustomViews} />,
    );

    const customViewsButton = screen.getByTestId('vt-customviews');
    expect(customViewsButton.textContent).toContain('View: My view');
    fireEvent.click(customViewsButton);
    expect(onCustomViews).toHaveBeenCalledTimes(1);
  });

  it('uses the dark blue toolbar background and the specified height', () => {
    const css = readFileSync('src/server/styles/viewtoolbar.css', 'utf8');

    expect(css).toContain('#2a5775');
    expect(css).toContain('height: 40px');
  });

  it('offers Tableau Workbook in the Download menu only with the ExportXml right', () => {
    const onDownload = vi.fn();
    const { rerender } = render(<ViewToolbar onDownload={onDownload} />);
    fireEvent.click(screen.getByTestId('vt-download'));
    expect(screen.queryByTestId('vt-download-workbook')).toBeNull();

    rerender(<ViewToolbar onDownload={onDownload} canDownloadWorkbook />);
    expect(screen.getByTestId('vt-download-workbook')).toHaveTextContent('Tableau Workbook (.twbx)');
    fireEvent.click(screen.getByTestId('vt-download-workbook'));
    expect(onDownload).toHaveBeenCalledWith('workbook');
  });

  it('keeps the old behaviour without menu handlers: the View button opens the panel', () => {
    const onCustomViews = vi.fn();
    render(<ViewToolbar onCustomViews={onCustomViews} />);
    fireEvent.click(screen.getByTestId('vt-customviews'));
    expect(onCustomViews).toHaveBeenCalled();
    expect(screen.queryByTestId('vt-customviews-menu')).toBeNull();
  });
});
