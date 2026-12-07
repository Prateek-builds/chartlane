// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PublishedPicker from './PublishedPicker';
import type { listPublished } from './api';

const listMock = vi.fn();

function listProperty(): typeof listPublished {
  return listMock as unknown as typeof listPublished;
}

async function advanceTimers(milliseconds: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(milliseconds);
    await Promise.resolve();
  });
}

function changeQuery(value: string): void {
  fireEvent.change(screen.getByTestId('ds-published-search'), {
    target: { value },
  });
}

describe('PublishedPicker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('debounces search requests by 250 milliseconds', async () => {
    listMock.mockResolvedValue({ items: [], total: 0 });
    const onPick = vi.fn();
    const onClose = vi.fn();

    render(
      <PublishedPicker
        onPick={onPick}
        onClose={onClose}
        list={listProperty()}
      />,
    );

    changeQuery('s');
    await advanceTimers(249);
    expect(listMock).not.toHaveBeenCalled();

    changeQuery('sales');
    await advanceTimers(249);
    expect(listMock).not.toHaveBeenCalled();

    await advanceTimers(1);
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(listMock).toHaveBeenCalledWith('sales');
  });

  it('shows the name, project and certified badge and picks a row', async () => {
    listMock.mockResolvedValue({
      items: [
        {
          id: 7,
          name: 'Sales warehouse',
          project: 'Revenue',
          certified: true,
        },
        {
          id: 'ds_marketing',
          name: 'Marketing extract',
          project: 'Growth',
          certified: false,
        },
      ],
      total: 2,
    });
    const onPick = vi.fn();
    const onClose = vi.fn();

    render(
      <PublishedPicker
        onPick={onPick}
        onClose={onClose}
        list={listProperty()}
      />,
    );

    expect(screen.getByTestId('ds-published-loading')).toBeInTheDocument();
    await advanceTimers(250);

    expect(listMock).toHaveBeenCalledWith('');
    const rows = screen.getAllByTestId('ds-published-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Sales warehouse');
    expect(rows[0]).toHaveTextContent('Revenue');
    expect(within(rows[0]).getByText('Certified')).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Marketing extract');
    expect(rows[1]).toHaveTextContent('Growth');
    expect(within(rows[1]).queryByText('Certified')).not.toBeInTheDocument();

    fireEvent.click(rows[0]);
    expect(onPick).toHaveBeenCalledWith({ id: 7, name: 'Sales warehouse' });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('ds-published-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows an empty state when no published data sources match', async () => {
    listMock.mockResolvedValue({ items: [], total: 0 });

    render(
      <PublishedPicker
        onPick={vi.fn()}
        onClose={vi.fn()}
        list={listProperty()}
      />,
    );
    await advanceTimers(250);

    expect(screen.getByTestId('ds-published-empty')).toHaveTextContent(
      'No published data sources found',
    );
    expect(screen.queryByTestId('ds-published-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-published-error')).not.toBeInTheDocument();
  });

  it('shows the request error without rendering stale results', async () => {
    listMock.mockRejectedValue(new Error('Published repository is offline'));

    render(
      <PublishedPicker
        onPick={vi.fn()}
        onClose={vi.fn()}
        list={listProperty()}
      />,
    );
    await advanceTimers(250);

    const error = screen.getByTestId('ds-published-error');
    expect(error).toHaveTextContent('Unable to load published data sources');
    expect(error).toHaveTextContent('Published repository is offline');
    expect(screen.queryByTestId('ds-published-loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-published-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-published-empty')).not.toBeInTheDocument();
  });
});
