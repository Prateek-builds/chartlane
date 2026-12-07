// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it, vi } from 'vitest';
import {
  datasourceKeyFromError,
  isCredentialsRequired,
  withCredentialsPrompt,
} from './credentials';

interface TestCredentials {
  user: string;
  password: string;
}

function errorWithStatus(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

function saveMock() {
  return vi.fn(
    async (
      _key: string,
      _user: string,
      _password: string,
    ): Promise<void> => {},
  );
}

function promptMock(
  credentials: TestCredentials | null = {
    user: 'alice',
    password: 'viewer-secret',
  },
) {
  return vi.fn(
    async (_key: string): Promise<TestCredentials | null> => credentials,
  );
}

describe('credentials error detection', () => {
  it('recognizes the plain Error thrown by api.ts', () => {
    const error = new Error('credentials_required: ds_sales');

    expect(isCredentialsRequired(error)).toBe(true);
    expect(datasourceKeyFromError(error)).toBe('ds_sales');
  });

  it('enforces HTTP 403 when status metadata is available', () => {
    expect(
      isCredentialsRequired(
        errorWithStatus('credentials_required: ds_sales', 403),
      ),
    ).toBe(true);
    expect(
      isCredentialsRequired(
        errorWithStatus('credentials_required: ds_sales', 401),
      ),
    ).toBe(false);
    expect(
      datasourceKeyFromError(
        errorWithStatus('credentials_required: ds_sales', 500),
      ),
    ).toBe('');
  });

  it('supports an HTTP error object with a detail field', () => {
    const error = {
      status: 403,
      detail: 'credentials_required: pub-17',
    };

    expect(isCredentialsRequired(error)).toBe(true);
    expect(datasourceKeyFromError(error)).toBe('pub-17');
  });

  it('extracts a trimmed key and rejects unrelated details', () => {
    expect(
      datasourceKeyFromError(
        new Error('credentials_required:   pub-17  '),
      ),
    ).toBe('pub-17');
    expect(datasourceKeyFromError(new Error('Forbidden'))).toBe('');
    expect(
      isCredentialsRequired(new Error('credentials_required_but_not_this')),
    ).toBe(false);
    expect(isCredentialsRequired('credentials_required: ds_sales')).toBe(
      false,
    );
  });
});

describe('withCredentialsPrompt', () => {
  it('returns the initial result without prompting', async () => {
    const run = vi.fn(async (): Promise<string> => 'initial result');
    const prompt = promptMock();
    const save = saveMock();

    await expect(withCredentialsPrompt(run, prompt, save)).resolves.toBe(
      'initial result',
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(prompt).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('prompts, saves, and retries once after credentials are required', async () => {
    const required = new Error('credentials_required: ds_sales');
    let attempts = 0;
    const run = vi.fn(async (): Promise<string> => {
      attempts += 1;
      if (attempts === 1) {
        throw required;
      }
      return 'retried result';
    });
    const prompt = promptMock({
      user: 'viewer',
      password: 'viewer-secret',
    });
    const save = saveMock();

    await expect(withCredentialsPrompt(run, prompt, save)).resolves.toBe(
      'retried result',
    );
    expect(prompt).toHaveBeenCalledWith('ds_sales');
    expect(save).toHaveBeenCalledWith(
      'ds_sales',
      'viewer',
      'viewer-secret',
    );
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('rethrows the original error when the viewer cancels', async () => {
    const required = new Error('credentials_required: pub-8');
    const run = vi.fn(async (): Promise<string> => {
      throw required;
    });
    const prompt = promptMock(null);
    const save = saveMock();

    await expect(withCredentialsPrompt(run, prompt, save)).rejects.toBe(
      required,
    );
    expect(prompt).toHaveBeenCalledWith('pub-8');
    expect(save).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not prompt again when the retry still requires credentials', async () => {
    const required = new Error('credentials_required: ds_sales');
    const run = vi.fn(async (): Promise<string> => {
      throw required;
    });
    const prompt = promptMock();
    const save = saveMock();

    await expect(withCredentialsPrompt(run, prompt, save)).rejects.toBe(
      required,
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('propagates unrelated errors without prompting', async () => {
    const failure = new Error('Query failed');
    const run = vi.fn(async (): Promise<string> => {
      throw failure;
    });
    const prompt = promptMock();
    const save = saveMock();

    await expect(withCredentialsPrompt(run, prompt, save)).rejects.toBe(
      failure,
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not retry when saving credentials fails', async () => {
    const required = new Error('credentials_required: ds_sales');
    const saveFailure = new Error('Credential storage unavailable');
    const run = vi.fn(async (): Promise<string> => {
      throw required;
    });
    const prompt = promptMock();
    const save = vi.fn(
      async (
        _key: string,
        _user: string,
        _password: string,
      ): Promise<void> => {
        throw saveFailure;
      },
    );

    await expect(withCredentialsPrompt(run, prompt, save)).rejects.toBe(
      saveFailure,
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
