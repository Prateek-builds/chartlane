// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ModelPreview from './ModelPreview';
import type { PreviewResult } from './ModelPreview';

const preview: PreviewResult = {
  columns: [
    { name: 'id', type: 'INTEGER' },
    { name: 'label', type: 'VARCHAR' },
  ],
  rows: [
    [1, 'One'],
    [2, null],
  ],
  truncated: true,
};

describe('ModelPreview', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders the combined result through DataGrid', () => {
    render(<ModelPreview preview={preview} loading={false} />);

    const table = screen.getByRole('table', { name: 'Data preview' });
    expect(within(table).getByText('id')).toBeInTheDocument();
    expect(within(table).getByText('label')).toBeInTheDocument();
    expect(within(table).getByText('One')).toBeInTheDocument();
    expect(within(table).getByText('—')).toBeInTheDocument();
    expect(screen.getByTestId('model-preview')).toHaveTextContent('2 rows');
    expect(screen.getByTestId('data-grid-truncated')).toHaveTextContent(
      'Preview truncated',
    );
  });

  it('shows the loading state even before the first result', () => {
    render(<ModelPreview preview={null} loading />);

    expect(screen.getByTestId('data-grid-loading')).toHaveTextContent(
      'Loading preview',
    );
    expect(screen.queryByTestId('model-preview-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-preview')).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('gives an error precedence over an existing result', () => {
    render(
      <ModelPreview
        preview={preview}
        loading={false}
        error="The connection is unavailable"
      />,
    );

    expect(screen.getByTestId('data-grid-error')).toHaveTextContent(
      'The connection is unavailable',
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByTestId('data-grid-truncated')).not.toBeInTheDocument();
  });

  it('explains why an empty model has no grid', () => {
    render(<ModelPreview preview={null} loading={false} error={null} />);

    expect(screen.getByTestId('model-preview-empty')).toHaveTextContent(
      'Add a table',
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
