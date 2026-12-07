// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CustomSqlPanel from './CustomSqlPanel';
import type { PreviewResult } from './types';

const parameters = [{ name: 'Region' }, { name: 'Minimum' }];

const previewResult: PreviewResult = {
  columns: [{ name: 'NAME', type: 'VARCHAR' }],
  rows: [['Ada']],
  truncated: false,
  ms: 4,
};

function successfulPreview() {
  return vi.fn(async (_sql: string): Promise<PreviewResult> => previewResult);
}

afterEach(() => {
  cleanup();
});

describe('CustomSqlPanel', () => {
  it('disables OK for empty SQL and submits the entered SQL', () => {
    const onOk = vi.fn();
    render(
      <CustomSqlPanel
        parameters={parameters}
        preview={successfulPreview()}
        onOk={onOk}
        onClose={vi.fn()}
      />,
    );

    const okButton = screen.getByRole('button', { name: 'OK' });
    expect(okButton).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Preview Results' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('SQL'), {
      target: { value: 'SELECT 1' },
    });
    expect(okButton).toBeEnabled();

    fireEvent.click(okButton);
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(onOk).toHaveBeenCalledWith('SELECT 1');
  });

  it('flags unknown parameter references and prevents submission', () => {
    render(
      <CustomSqlPanel
        parameters={parameters}
        initialSql={
          'SELECT <Parameters.Region>, <Parameters.Missing>, <Parameters.Missing>'
        }
        preview={successfulPreview()}
        onOk={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const validation = screen.getByTestId('custom-sql-unknown-parameters');
    expect(validation).toHaveTextContent('<Parameters.Missing>');
    expect(validation).not.toHaveTextContent('<Parameters.Region>');
    expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('SQL'), {
      target: { value: 'SELECT <Parameters.Region>' },
    });
    expect(
      screen.queryByTestId('custom-sql-unknown-parameters'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
  });

  it('inserts a selected parameter at the textarea caret', async () => {
    render(
      <CustomSqlPanel
        parameters={parameters}
        initialSql="SELECT  FROM sales"
        preview={successfulPreview()}
        onOk={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const textarea = screen.getByLabelText('SQL') as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(7, 7);
    fireEvent.select(textarea);

    fireEvent.click(screen.getByRole('button', { name: 'Parameters' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Region' }));

    expect(textarea).toHaveValue('SELECT <Parameters.Region> FROM sales');
    const expectedCaret = 'SELECT '.length + '<Parameters.Region>'.length;
    await waitFor(() => expect(textarea.selectionStart).toBe(expectedCaret));
    expect(textarea.selectionEnd).toBe(expectedCaret);
    expect(document.activeElement).toBe(textarea);
  });

  it('previews the current SQL in a data grid', async () => {
    const preview = successfulPreview();
    render(
      <CustomSqlPanel
        parameters={parameters}
        initialSql="SELECT NAME FROM people"
        preview={preview}
        onOk={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preview Results' }));

    expect(await screen.findByText('Ada')).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith('SELECT NAME FROM people');
    expect(
      withinPreview().getByRole('columnheader', { name: /NAME/ }),
    ).toBeInTheDocument();
  });

  it('shows preview errors and re-enables the preview button', async () => {
    const preview = vi.fn(async (_sql: string): Promise<PreviewResult> => {
      throw new Error('Syntax error near FROM');
    });
    render(
      <CustomSqlPanel
        parameters={parameters}
        initialSql="SELECT FROM"
        preview={preview}
        onOk={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preview Results' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Syntax error near FROM',
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Preview Results' })).toBeEnabled(),
    );
  });

  it('closes without submitting when Cancel is clicked', () => {
    const onOk = vi.fn();
    const onClose = vi.fn();
    render(
      <CustomSqlPanel
        parameters={parameters}
        initialSql="SELECT 1"
        preview={successfulPreview()}
        onOk={onOk}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
  });
});

function withinPreview() {
  return {
    getByRole: (role: string, options?: { name?: RegExp }) =>
      screen.getByRole(role, options),
  };
}
