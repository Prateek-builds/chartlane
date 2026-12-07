// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomSqlDialog } from './CustomSqlDialog';

afterEach(cleanup);

describe('CustomSqlDialog on the current connection', () => {
  it('asks for no URL, previews the results and submits with useCurrent', async () => {
    const onSubmit = vi.fn();
    const onPreview = vi.fn().mockResolvedValue({ columns: [{ name: 'total', type: 'integer' }], rows: [[21]], truncated: false, ms: 1 });
    render(<CustomSqlDialog parameters={[]} currentConnection={{ name: 'shop' }} onPreview={onPreview} onSubmit={onSubmit} onClose={() => undefined} />);

    expect(screen.getByTestId('cs-current-connection')).toHaveTextContent('shop');
    expect(screen.queryByTestId('cs-url')).toBeNull();

    fireEvent.change(screen.getByTestId('cs-sql'), { target: { value: 'select 21 as total' } });
    fireEvent.click(screen.getByTestId('cs-preview'));
    await waitFor(() => expect(screen.getByTestId('cs-preview-grid')).toHaveTextContent('21'));
    expect(onPreview).toHaveBeenCalledWith('select 21 as total');

    fireEvent.click(screen.getByTestId('cs-submit'));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ sql: 'select 21 as total', useCurrent: true }));
  });

  it('shows a failing preview as an error and still asks for a URL without a current connection', async () => {
    const onPreview = vi.fn().mockRejectedValue(new Error('no such table'));
    const { rerender } = render(<CustomSqlDialog parameters={[]} currentConnection={{ name: 'shop' }} onPreview={onPreview} onSubmit={vi.fn()} onClose={() => undefined} />);
    fireEvent.change(screen.getByTestId('cs-sql'), { target: { value: 'select * from nope' } });
    fireEvent.click(screen.getByTestId('cs-preview'));
    await waitFor(() => expect(screen.getByTestId('cs-preview-error')).toHaveTextContent('no such table'));

    rerender(<CustomSqlDialog parameters={[]} onSubmit={vi.fn()} onClose={() => undefined} />);
    expect(screen.getByTestId('cs-url')).toBeInTheDocument();
    expect(screen.queryByTestId('cs-preview')).toBeNull();
  });
});
