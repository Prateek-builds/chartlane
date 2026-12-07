// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { ToastProvider, useToast } from './Toast';

vi.mock('../serverApi', () => ({ serverApi: {} }));

const noop = () => undefined;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function FocusHarness({ open }: { open: boolean }) {
  return (
    <>
      <button type="button">Trigger</button>
      {open ? (
        <Dialog title="Details" onClose={noop}>
          Body
        </Dialog>
      ) : null}
    </>
  );
}

function ToastHarness() {
  const { show } = useToast();
  return (
    <button type="button" onClick={() => show('Saved', 'success')}>
      Notify
    </button>
  );
}

it('labels and focuses the dialog, then restores focus', () => {
  const { rerender } = render(<FocusHarness open={false} />);
  const trigger = screen.getByRole('button', { name: 'Trigger' });
  trigger.focus();

  rerender(<FocusHarness open />);
  const dialog = screen.getByRole('dialog', { name: 'Details' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(dialog).toHaveAttribute('aria-labelledby');
  expect(dialog).toHaveFocus();

  rerender(<FocusHarness open={false} />);
  expect(trigger).toHaveFocus();
});

it('closes on Escape and backdrop clicks, but not content clicks', () => {
  const onClose = vi.fn();
  const { container } = render(
    <Dialog title="Close me" onClose={onClose} wide footer={<span>Footer</span>}>
      Body
    </Dialog>,
  );
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveClass('srv-dialog-wide');
  expect(screen.getByText('Footer')).toBeInTheDocument();

  fireEvent.click(dialog);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);

  const backdrop = container.querySelector('.srv-dialog-backdrop');
  expect(backdrop).not.toBeNull();
  if (backdrop !== null) {
    fireEvent.click(backdrop);
  }
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('wires confirmation actions and applies danger styling', () => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      title="Delete workbook"
      message="This cannot be undone."
      confirmLabel="Delete"
      danger
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );

  const confirm = screen.getByTestId('confirm-ok');
  expect(confirm).toHaveClass('srv-btn-danger');
  fireEvent.click(confirm);
  fireEvent.click(screen.getByTestId('confirm-cancel'));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onCancel).toHaveBeenCalledTimes(1);
});

it('shows a status toast and removes it after four seconds', () => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <ToastHarness />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Notify' }));

  const toast = screen.getByTestId('toast');
  expect(toast).toHaveAttribute('role', 'status');
  expect(toast).toHaveTextContent('Saved');
  expect(toast).toHaveClass('srv-toast-success');

  act(() => {
    vi.advanceTimersByTime(3999);
  });
  expect(screen.getByTestId('toast')).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
});
