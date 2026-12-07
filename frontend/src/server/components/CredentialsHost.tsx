// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { setCredentialsPrompter } from '../../api';
import { CredentialsPrompt } from '../../datasource/CredentialsPrompt';
import '../styles/credentialsHost.css';

export interface CredentialsHostProps {
  children: ReactNode;
}

interface ViewerCredentials {
  user: string;
  password: string;
}

interface PendingPrompt {
  id: number;
  key: string;
  promise: Promise<ViewerCredentials | null>;
  resolve: (credentials: ViewerCredentials | null) => void;
}

export function CredentialsHost({ children }: CredentialsHostProps) {
  const [visiblePrompt, setVisiblePrompt] = useState<PendingPrompt | null>(
    null,
  );
  const activePromptRef = useRef<PendingPrompt | null>(null);
  const queuedPromptsRef = useRef<PendingPrompt[]>([]);
  const nextPromptIdRef = useRef(0);
  const mountedRef = useRef(false);

  const finishPrompt = useCallback(
    (id: number, credentials: ViewerCredentials | null): void => {
      const active = activePromptRef.current;
      if (active === null || active.id !== id) {
        return;
      }

      const next = queuedPromptsRef.current.shift() ?? null;
      activePromptRef.current = next;
      active.resolve(credentials);

      if (mountedRef.current) {
        setVisiblePrompt(next);
      }
    },
    [],
  );

  const requestCredentials = useCallback(
    (key: string): Promise<ViewerCredentials | null> => {
      // A consumer can retain the callback after unmount. Such calls must not
      // create an invisible prompt whose promise can never be settled.
      if (!mountedRef.current) {
        return Promise.resolve(null);
      }

      const active = activePromptRef.current;
      if (active !== null && active.key === key) {
        return active.promise;
      }

      const queued = queuedPromptsRef.current.find(
        (prompt) => prompt.key === key,
      );
      if (queued !== undefined) {
        return queued.promise;
      }

      let resolve!: (credentials: ViewerCredentials | null) => void;
      const promise = new Promise<ViewerCredentials | null>(
        (resolvePromise) => {
          resolve = resolvePromise;
        },
      );

      nextPromptIdRef.current += 1;
      const pending: PendingPrompt = {
        id: nextPromptIdRef.current,
        key,
        promise,
        resolve,
      };

      if (activePromptRef.current === null) {
        activePromptRef.current = pending;
        setVisiblePrompt(pending);
      } else {
        // There is one dialog, so requests for other data sources wait their
        // turn rather than replacing an unrelated prompt.
        queuedPromptsRef.current.push(pending);
      }

      return promise;
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    setCredentialsPrompter(requestCredentials);

    return () => {
      mountedRef.current = false;
      setCredentialsPrompter(null);

      const active = activePromptRef.current;
      const queued = queuedPromptsRef.current;
      activePromptRef.current = null;
      queuedPromptsRef.current = [];

      // Do not leave query operations suspended if their host disappears.
      active?.resolve(null);
      for (const prompt of queued) {
        prompt.resolve(null);
      }
    };
  }, [requestCredentials]);

  return (
    <>
      {children}
      {visiblePrompt !== null && (
        <div
          className="srv-cred-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Credentials for ${visiblePrompt.key}`}
        >
          <CredentialsPrompt
            key={visiblePrompt.id}
            datasourceName={visiblePrompt.key}
            onSubmit={(user, password) => {
              finishPrompt(visiblePrompt.id, { user, password });
            }}
            onCancel={() => {
              finishPrompt(visiblePrompt.id, null);
            }}
          />
        </div>
      )}
    </>
  );
}

export default CredentialsHost;
