// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import { CredentialsPrompt } from './CredentialsPrompt';
import type { ViewerCredentials } from './credentials';

interface PendingCredentialsRequest {
  id: number;
  key: string;
  resolve(credentials: ViewerCredentials | null): void;
}

let prompter: ((key: string) => Promise<ViewerCredentials | null>) | null = null;

export function askCredentials(
  key: string,
): Promise<ViewerCredentials | null> {
  const prompt = prompter;
  if (prompt === null) {
    return Promise.resolve(null);
  }

  return prompt(key);
}

export function CredentialsHost() {
  const [active, setActive] = useState<PendingCredentialsRequest | null>(null);
  const activeRef = useRef<PendingCredentialsRequest | null>(null);
  const queueRef = useRef<PendingCredentialsRequest[]>([]);
  const nextRequestIdRef = useRef(0);

  useEffect(() => {
    const requestCredentials = (
      key: string,
    ): Promise<ViewerCredentials | null> =>
      new Promise<ViewerCredentials | null>((resolve) => {
        nextRequestIdRef.current += 1;
        const request: PendingCredentialsRequest = {
          id: nextRequestIdRef.current,
          key,
          resolve,
        };

        if (activeRef.current === null) {
          activeRef.current = request;
          setActive(request);
        } else {
          queueRef.current.push(request);
        }
      });

    prompter = requestCredentials;

    return () => {
      if (prompter === requestCredentials) {
        prompter = null;
      }

      // Do not leave callers waiting if the editor unmounts with prompts open.
      const activeRequest = activeRef.current;
      activeRef.current = null;
      if (activeRequest !== null) {
        activeRequest.resolve(null);
      }

      const queuedRequests = queueRef.current.splice(0);
      for (const request of queuedRequests) {
        request.resolve(null);
      }
    };
  }, []);

  function complete(
    request: PendingCredentialsRequest,
    credentials: ViewerCredentials | null,
  ): void {
    // Ignore events from a prompt that has already been completed or unmounted.
    if (activeRef.current !== request) {
      return;
    }

    request.resolve(credentials);

    const nextRequest = queueRef.current.shift() ?? null;
    activeRef.current = nextRequest;
    setActive(nextRequest);
  }

  if (active === null) {
    return null;
  }

  return (
    <CredentialsPrompt
      key={active.id}
      datasourceName={active.key}
      onSubmit={(user, password) => {
        complete(active, { user, password });
      }}
      onCancel={() => {
        complete(active, null);
      }}
    />
  );
}
