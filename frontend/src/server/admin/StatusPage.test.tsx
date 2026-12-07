// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerStatus } from '../admin';

const api = vi.hoisted(() => ({ serverStatus: vi.fn() }));
vi.mock('../serverApi', () => ({ serverApi: api }));

import { StatusPage } from './StatusPage';

function status(over: Partial<ServerStatus> = {}): ServerStatus {
  return {
    generatedAt: '2026-11-24T10:00:00',
    health: { database: 'ok', databaseKind: 'sqlite', draining: false, smtpConfigured: false, renderAvailable: true, thumbnails: false, hyper: false },
    process: { pid: 42, python: '3.9.6', platform: 'macOS', uptimeSeconds: 3700, maxRssMb: 210.5, threads: 9, cpuCount: 8, loadAverage: [0.5, 0.4, 0.3] },
    jobs: { counts: { queued: 3, running: 1, succeeded: 20, failed: 2 }, last24h: { succeeded: 20, failed: 2 }, oldestQueuedAgeSeconds: 1800, overdue: 3, runningByKind: { mail: 1 }, recentFailures: [{ id: 5, kind: 'mail', error: 'SMTP is not configured', finishedAt: '2026-11-24T09:00:00' }] },
    workers: { active: [], lastJobFinishedAt: '2026-11-24T09:00:00' },
    content: { users: 7, workbooks: 3 },
    ...over,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('StatusPage', () => {
  it('shows health, jobs, failures and a warning when jobs are overdue without a worker', async () => {
    api.serverStatus.mockResolvedValue(status());
    render(<StatusPage />);
    expect(await screen.findByTestId('status-page')).toBeInTheDocument();
    expect(screen.getByTestId('status-health-overall')).toHaveTextContent('Healthy');
    expect(screen.getByTestId('status-jobs-queued')).toHaveTextContent('3');
    expect(screen.getByTestId('status-jobs-overdue')).toHaveTextContent('3');
    expect(screen.getByTestId('status-failures')).toHaveTextContent('SMTP is not configured');
    expect(screen.getByTestId('status-no-worker')).toHaveTextContent('no worker is running');
    expect(screen.getByTestId('status-workers-none')).toBeInTheDocument();
    expect(screen.getByTestId('status-uptime')).toHaveTextContent('1 h 1 min');
  });

  it('lists running workers and flags an unhealthy database', async () => {
    api.serverStatus.mockResolvedValue(
      status({
        health: { database: 'OperationalError', databaseKind: 'postgresql', draining: false, smtpConfigured: true, renderAvailable: true, thumbnails: true, hyper: true },
        workers: { active: [{ id: 'worker-1', runningJobs: 2, leaseUntil: '2026-11-24T10:01:00', leaseExpired: false }], lastJobFinishedAt: null },
      }),
    );
    render(<StatusPage />);
    await waitFor(() => expect(screen.getByTestId('status-health-overall')).toHaveTextContent('Needs attention'));
    expect(screen.getByTestId('status-workers')).toHaveTextContent('worker-1');
    expect(screen.queryByTestId('status-no-worker')).not.toBeInTheDocument();
  });

  it('shows an error when the status cannot be loaded', async () => {
    api.serverStatus.mockRejectedValue(new Error('Administrator required'));
    render(<StatusPage />);
    expect(await screen.findByTestId('status-error')).toHaveTextContent('Administrator required');
  });
});
