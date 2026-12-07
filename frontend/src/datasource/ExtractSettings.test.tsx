// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ExtractSettingsDialog, {
  type ExtractSettingsProps,
} from './ExtractSettings';
import type { ExtractSettings as ExtractSettingsData } from './types';
import type { ExtractOptions } from './types2';

const defaultColumns = [
  { name: 'order_id', type: 'INTEGER' },
  { name: 'created_at', type: 'TIMESTAMP' },
  { name: 'total', type: 'DOUBLE' },
];

function createProps(
  overrides: Partial<ExtractSettingsProps> = {},
): ExtractSettingsProps {
  const onChange = vi.fn((_settings: ExtractSettingsData): void => {});
  const onUpdateNow = vi.fn(
    (_settings: ExtractSettingsData): Promise<void> => Promise.resolve(),
  );
  const onClose = vi.fn((): void => {});

  return {
    columns: defaultColumns,
    settings: { mode: 'full', key: '' },
    onChange,
    onUpdateNow,
    onClose,
    ...overrides,
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolvePromise: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: () => resolvePromise(),
  };
}

describe('ExtractSettings', () => {
  afterEach(() => {
    cleanup();
  });

  it('hides the key column for full refreshes and closes with OK or Cancel', () => {
    const props = createProps();
    render(<ExtractSettingsDialog {...props} />);

    expect(screen.getByRole('radio', { name: 'Full refresh' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'Incremental' }),
    ).not.toBeChecked();
    expect(screen.queryByLabelText('Key column')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
    expect(props.onUpdateNow).not.toHaveBeenCalled();
  });

  it('prefers an id-like column when incremental mode is selected', () => {
    const props = createProps({
      columns: [
        { name: 'created_at', type: 'TIMESTAMP' },
        { name: 'order_id', type: 'INTEGER' },
        { name: 'total', type: 'DOUBLE' },
      ],
    });
    render(<ExtractSettingsDialog {...props} />);

    fireEvent.click(screen.getByRole('radio', { name: 'Incremental' }));

    expect(props.onChange).toHaveBeenCalledWith({
      mode: 'incremental',
      key: 'order_id',
    });
  });

  it('uses a date column as the default and commits it when OK is clicked', () => {
    const props = createProps({
      columns: [
        { name: 'total', type: 'DOUBLE' },
        { name: 'created_at', type: 'TIMESTAMP' },
      ],
      settings: { mode: 'incremental', key: '' },
    });
    render(<ExtractSettingsDialog {...props} />);

    expect(screen.getByLabelText('Key column')).toHaveValue('created_at');
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    expect(props.onChange).toHaveBeenCalledWith({
      mode: 'incremental',
      key: 'created_at',
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('requires a key and reports key and mode changes', () => {
    const props = createProps({
      columns: [
        { name: 'name', type: 'TEXT' },
        { name: 'total', type: 'DOUBLE' },
      ],
      settings: { mode: 'incremental', key: '' },
    });
    const { rerender } = render(<ExtractSettingsDialog {...props} />);

    const select = screen.getByLabelText('Key column');
    expect(select).toHaveValue('');
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeDisabled();
    expect(screen.getByTestId('extract-key-required')).toHaveTextContent(
      'Choose a key column',
    );

    fireEvent.change(select, { target: { value: 'total' } });
    expect(props.onChange).toHaveBeenCalledWith({
      mode: 'incremental',
      key: 'total',
    });

    rerender(
      <ExtractSettingsDialog
        {...props}
        settings={{ mode: 'incremental', key: 'total' }}
      />,
    );
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeEnabled();

    fireEvent.click(screen.getByRole('radio', { name: 'Full refresh' }));
    expect(props.onChange).toHaveBeenLastCalledWith({ mode: 'full', key: '' });
  });

  it('disables controls while an update is running and then restores them', async () => {
    const update = deferred();
    const onUpdateNow = vi.fn(
      (_settings: ExtractSettingsData): Promise<void> => update.promise,
    );
    const props = createProps({
      settings: { mode: 'incremental', key: 'order_id' },
      onUpdateNow,
    });
    render(<ExtractSettingsDialog {...props} />);

    const updateButton = screen.getByTestId('extract-update-now');
    fireEvent.click(updateButton);

    expect(onUpdateNow).toHaveBeenCalledWith({
      mode: 'incremental',
      key: 'order_id',
    });
    expect(updateButton).toBeDisabled();
    expect(updateButton).toHaveAttribute('aria-busy', 'true');
    expect(updateButton).toHaveTextContent('Updating…');
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Full refresh' })).toBeDisabled();
    expect(screen.getByLabelText('Key column')).toBeDisabled();

    await act(async () => {
      update.resolve();
      await update.promise;
    });

    await waitFor(() => expect(updateButton).toBeEnabled());
    expect(updateButton).toHaveTextContent('Update now');
    expect(updateButton).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
    expect(screen.queryByTestId('extract-update-error')).not.toBeInTheDocument();
  });

  it('shows an update error and allows another update after failure', async () => {
    const onUpdateNow = vi.fn(
      (_settings: ExtractSettingsData): Promise<void> =>
        Promise.reject(new Error('The extract could not be refreshed')),
    );
    const props = createProps({ onUpdateNow });
    render(<ExtractSettingsDialog {...props} />);

    const updateButton = screen.getByTestId('extract-update-now');
    fireEvent.click(updateButton);

    const error = await screen.findByTestId('extract-update-error');
    expect(error).toHaveAttribute('role', 'alert');
    expect(error).toHaveTextContent('The extract could not be refreshed');
    await waitFor(() => expect(updateButton).toBeEnabled());
    expect(updateButton).toHaveTextContent('Update now');
  });

  it('formats the last successful run with grouped rows and seconds', () => {
    const props = createProps({
      lastRun: { status: 'success', rows: 1200, seconds: 3.2 },
    });
    render(<ExtractSettingsDialog {...props} />);

    expect(screen.getByTestId('extract-last-run-summary')).toHaveTextContent(
      'success, 1,200 rows, 3.2 s',
    );
    expect(screen.getByTestId('extract-last-run')).toHaveTextContent(
      'Last run: success, 1,200 rows, 3.2 s',
    );
  });

  it('shows an error attached to the last run', () => {
    const props = createProps({
      lastRun: {
        status: 'failed',
        rows: 0,
        seconds: 0.4,
        error: 'The incremental key is no longer available',
      },
    });
    render(<ExtractSettingsDialog {...props} />);

    expect(screen.getByTestId('extract-last-run-summary')).toHaveTextContent(
      'failed, 0 rows, 0.4 s',
    );
    expect(screen.getByTestId('extract-last-run-error')).toHaveTextContent(
      'The incremental key is no longer available',
    );
  });

  it('embeds extract options and forwards option changes', () => {
    const onOptionsChange = vi.fn((_options: ExtractOptions): void => {});
    const props = createProps({
      options: {},
      onOptionsChange,
      visibleDimensions: ['created_at'],
      visibleMeasures: ['total'],
      usedFields: ['order_id', 'total'],
    });
    render(<ExtractSettingsDialog {...props} />);

    expect(screen.getByTestId('extract-options')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('extract-options-aggregate'));
    expect(onOptionsChange).toHaveBeenCalledWith({
      aggregate: {
        enabled: true,
        dimensions: ['created_at'],
        measures: { total: 'SUM' },
      },
    });

    fireEvent.click(screen.getByTestId('extract-options-hide-unused'));
    expect(onOptionsChange).toHaveBeenLastCalledWith({
      hideUnused: true,
      usedFields: ['order_id', 'total'],
    });
  });

  it('shows file actions only when a data source id is supplied', () => {
    const props = createProps({ datasourceId: 'ds_123' });
    const { rerender } = render(<ExtractSettingsDialog {...props} />);

    expect(screen.getByTestId('extract-file-actions')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Refresh from file…' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Append data from file…' }),
    ).toBeInTheDocument();

    rerender(<ExtractSettingsDialog {...props} datasourceId={undefined} />);
    expect(screen.queryByTestId('extract-file-actions')).not.toBeInTheDocument();
  });
});
