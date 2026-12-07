// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import '../styles/dialogs.css';

export type ToastKind = 'error' | 'success';

export interface ToastContextValue {
  show: (message: string, kind: ToastKind) => void;
}

interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

interface ToastItemProps extends Toast {
  onDismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

function ToastItem({ id, message, kind, onDismiss }: ToastItemProps) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onDismiss(id);
    }, 4000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [id, onDismiss]);

  return (
    <div
      className={`srv-toast srv-toast-${kind}`}
      role="status"
      aria-atomic="true"
      data-testid="toast"
    >
      {message}
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback((message: string, kind: ToastKind) => {
    const id = nextId.current;
    nextId.current += 1;
    setToasts((current) => [...current, { id, message, kind }]);
  }, []);

  const value = useMemo<ToastContextValue>(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="srv-toast-region">
        {toasts.map((toast) => (
          <ToastItem
            key={toast.id}
            id={toast.id}
            message={toast.message}
            kind={toast.kind}
            onDismiss={dismiss}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (context === null) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
