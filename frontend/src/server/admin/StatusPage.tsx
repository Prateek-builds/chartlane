// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDateTime } from '../format';
import { serverApi } from '../serverApi';
import type { ServerStatus } from '../admin';
import '../styles/status.css';

const REFRESH_MS = 10_000;

function duration(seconds: number | null): string {
  if (seconds === null) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min`;
  return `${seconds} s`;
}

function time(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value.endsWith('Z') ? value : `${value}Z`);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(date);
}

function Badge({ ok, children, testId }: { ok: boolean; children: ReactNode; testId?: string }) {
  return (
    <span className={`srv-status-badge ${ok ? 'srv-status-badge-ok' : 'srv-status-badge-warn'}`} data-testid={testId}>
      {children}
    </span>
  );
}

function Stat({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return (
    <div className="srv-status-stat">
      <span className="srv-status-stat-label">{label}</span>
      <span className="srv-status-stat-value" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

export function StatusPage() {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.resolve()
      .then(() => serverApi.serverStatus())
      .then((next) => {
        setStatus(next);
        setError(null);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not load the server status'));
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error !== null && status === null) {
    return <p className="srv-error" role="alert" data-testid="status-error">{error}</p>;
  }
  if (status === null) {
    return <p className="srv-muted" role="status">Loading the server status…</p>;
  }

  const { health, process, jobs, workers, content } = status;
  const healthy = health.database === 'ok' && !health.draining;
  const stuck = jobs.overdue > 0 && workers.active.length === 0;

  return (
    <div className="srv-status-page" data-testid="status-page">
      <div className="srv-status-header">
        <h1 className="srv-admin-heading">Server status</h1>
        <span className="srv-muted">
          Updated {time(status.generatedAt)} · refreshes every 10 s{' '}
          <button type="button" className="srv-btn srv-btn-quiet" data-testid="status-refresh" onClick={load}>
            Refresh
          </button>
        </span>
      </div>

      <section className="srv-status-card" aria-labelledby="status-health">
        <h2 id="status-health">Health</h2>
        <div className="srv-status-badges">
          <Badge ok={healthy} testId="status-health-overall">{healthy ? 'Healthy' : 'Needs attention'}</Badge>
          <Badge ok={health.database === 'ok'}>Database {health.database === 'ok' ? `ok (${health.databaseKind})` : health.database}</Badge>
          <Badge ok={!health.draining}>{health.draining ? 'Draining' : 'Accepting requests'}</Badge>
          <Badge ok={health.smtpConfigured}>Mail {health.smtpConfigured ? 'configured' : 'not configured'}</Badge>
          <Badge ok={health.renderAvailable}>Rendering {health.renderAvailable ? 'available' : 'not available'}</Badge>
          <Badge ok={health.hyper}>Hyper extracts {health.hyper ? 'available' : 'not available'}</Badge>
        </div>
      </section>

      <section className="srv-status-card" aria-labelledby="status-jobs">
        <h2 id="status-jobs">Background jobs</h2>
        <div className="srv-status-stats">
          <Stat label="Queued" value={jobs.counts.queued ?? 0} testId="status-jobs-queued" />
          <Stat label="Running" value={jobs.counts.running ?? 0} testId="status-jobs-running" />
          <Stat label="Succeeded (24 h)" value={jobs.last24h.succeeded} />
          <Stat label="Failed (24 h)" value={jobs.last24h.failed} testId="status-jobs-failed" />
          <Stat label="Overdue" value={jobs.overdue} testId="status-jobs-overdue" />
          <Stat label="Oldest queued" value={duration(jobs.oldestQueuedAgeSeconds)} />
        </div>
        {stuck && (
          <p className="srv-error" role="alert" data-testid="status-no-worker">
            Jobs are overdue and no worker is running. Start a worker (python -m chartlane.jobs.worker).
          </p>
        )}
        {jobs.recentFailures.length > 0 && (
          <table className="srv-status-table" data-testid="status-failures">
            <caption>Recent failures</caption>
            <thead>
              <tr><th scope="col">Job</th><th scope="col">Kind</th><th scope="col">Finished</th><th scope="col">Error</th></tr>
            </thead>
            <tbody>
              {jobs.recentFailures.map((job) => (
                <tr key={job.id}>
                  <td>#{job.id}</td>
                  <td>{job.kind}</td>
                  <td>{time(job.finishedAt)}</td>
                  <td>{job.error || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="srv-status-card" aria-labelledby="status-workers">
        <h2 id="status-workers">Workers</h2>
        {workers.active.length === 0 ? (
          <p className="srv-muted" data-testid="status-workers-none">
            No worker is running a job right now. Last job finished: {time(workers.lastJobFinishedAt)}.
          </p>
        ) : (
          <table className="srv-status-table" data-testid="status-workers">
            <thead>
              <tr><th scope="col">Worker</th><th scope="col">Running jobs</th><th scope="col">Lease until</th></tr>
            </thead>
            <tbody>
              {workers.active.map((worker) => (
                <tr key={worker.id}>
                  <td>{worker.id}</td>
                  <td>{worker.runningJobs}</td>
                  <td>{time(worker.leaseUntil)}{worker.leaseExpired ? ' (expired)' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="srv-status-card" aria-labelledby="status-process">
        <h2 id="status-process">Process</h2>
        <div className="srv-status-stats">
          <Stat label="Uptime" value={duration(process.uptimeSeconds)} testId="status-uptime" />
          <Stat label="Memory (peak)" value={`${process.maxRssMb} MB`} />
          <Stat label="Threads" value={process.threads} />
          <Stat label="CPUs" value={process.cpuCount ?? '—'} />
          <Stat label="Load average" value={process.loadAverage ? process.loadAverage.join(' / ') : '—'} />
          <Stat label="Python" value={process.python} />
          <Stat label="PID" value={process.pid} />
        </div>
      </section>

      <section className="srv-status-card" aria-labelledby="status-content">
        <h2 id="status-content">Content</h2>
        <div className="srv-status-stats">
          {Object.entries(content).map(([name, count]) => (
            <Stat key={name} label={name.charAt(0).toUpperCase() + name.slice(1)} value={count} />
          ))}
        </div>
      </section>
    </div>
  );
}
