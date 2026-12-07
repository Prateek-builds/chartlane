// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { Dialog } from './Dialog';

export interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button
            type="button"
            className="srv-btn srv-btn-quiet"
            data-testid="confirm-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'srv-btn srv-btn-danger' : 'srv-btn srv-btn-primary'}
            data-testid="confirm-ok"
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="srv-confirm-message">{message}</p>
    </Dialog>
  );
}
