// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasError } from './CanvasError';

describe('CanvasError', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders an alert with the canvas error test id and class', () => {
    render(
      <CanvasError message="The selected field does not exist" onRetry={vi.fn()} />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('data-testid')).toBe('canvas-error');
    expect(alert.classList.contains('canvas-error')).toBe(true);
  });

  it('uses the data-source headline for connection problems case-insensitively', () => {
    render(
      <CanvasError
        message="Could Not REACH the SERVER: authentication failed"
        onRetry={vi.fn()}
      />,
    );

    const headline = screen.getByText('Unable to connect to the data source');
    expect(headline.tagName).toBe('STRONG');
    expect(screen.queryByText('Unable to complete the query')).toBeNull();
  });

  it('uses the query headline for other errors', () => {
    render(
      <CanvasError message="The selected field does not exist" onRetry={vi.fn()} />,
    );

    const headline = screen.getByText('Unable to complete the query');
    expect(headline.tagName).toBe('STRONG');
    expect(
      screen.queryByText('Unable to connect to the data source'),
    ).toBeNull();
  });

  it('hides details initially and toggles the full message', () => {
    const message = 'Detailed failure: field total is missing';
    render(<CanvasError message={message} onRetry={vi.fn()} />);

    const showToggle = screen.getByRole('button', { name: 'Show details' });
    expect(showToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(message).hasAttribute('hidden')).toBe(true);

    fireEvent.click(showToggle);

    const hideToggle = screen.getByRole('button', { name: 'Hide details' });
    expect(hideToggle.getAttribute('aria-expanded')).toBe('true');
    const details = screen.getByText(message);
    expect(details.hasAttribute('hidden')).toBe(false);
    expect(details.tagName).toBe('PRE');
    expect(details.classList.contains('canvas-error__details')).toBe(true);

    fireEvent.click(hideToggle);

    expect(screen.getByText(message).hasAttribute('hidden')).toBe(true);
    expect(
      screen
        .getByRole('button', { name: 'Show details' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('calls onRetry when the Retry button is clicked', () => {
    const onRetry = vi.fn();
    render(<CanvasError message="Query execution failed" onRetry={onRetry} />);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
