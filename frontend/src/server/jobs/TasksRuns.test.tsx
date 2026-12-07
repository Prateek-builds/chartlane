// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RunsPage } from './RunsPage';
import { TasksPage } from './TasksPage';
import type { JobRun, JobStatus, TaskRow } from '../jobsTypes';

const api = vi.hoisted(() => ({
  tasks: vi.fn(),
  updateTask: vi.fn(),
  runTask: vi.fn(),
  deleteTask: vi.fn(),
  jobs: vi.fn(),
  cancelJob: vi.fn(),
}));
const toast = vi.hoisted(() => ({ show: vi.fn() }));

vi.mock('../serverApi', () => ({ serverApi: api }));
vi.mock('../components/Toast', () => ({ useToast: () => toast }));
vi.mock('../router', () => ({
  routeHref: vi.fn((name: string, params: { id: number }) => `#/${name}/${params.id}`),
}));
vi.mock('../components/ConfirmDialog', () => ({
  ConfirmDialog: ({ message, confirmLabel, onConfirm }: {
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) => (
    <div role="dialog" aria-modal="true">
      <p>{message}</p>
      <button type="button" onClick={onConfirm}>{confirmLabel}</button>
    </div>
  ),
}));
vi.mock('./TaskEditDialog', () => ({
  TaskEditDialog: ({ task }: {
    task: TaskRow;
    onClose: () => void;
    onSaved: () => void;
  }) => (
    <div role="dialog" aria-modal="true" data-testid="task-edit-dialog">
      Editing {task.targetName}
    </div>
  ),
}));

const task: TaskRow = {
  id: 1, kind: 'extract_refresh', targetType: 'datasource', targetId: 7,
  targetName: 'Sales extract', params: { mode: 'full' }, ownerId: 2,
  ownerName: 'Ada', scheduleId: 3, scheduleName: 'Nightly', enabled: true,
  lastStatus: 'succeeded', lastRunAt: null, nextRunAt: null,
  consecutiveFailures: 0,
};

function makeRun(id: number, status: JobStatus, error: string | null = null): JobRun {
  return {
    id, kind: 'extract_refresh', status, attempts: 1,
    runAt: '2025-01-01T00:00:00Z', startedAt: null, finishedAt: null,
    seconds: null, error, result: null, taskId: 1, scheduleId: 3, deadline: null,
  };
}

const queued = makeRun(1, 'queued');
const failed = makeRun(2, 'failed', 'Extract blew up');

beforeEach(() => {
  vi.clearAllMocks();
  Object.values(api).forEach((mock) => mock.mockReset());
  api.tasks.mockResolvedValue([task]);
  api.updateTask.mockResolvedValue({ ...task, enabled: false });
  api.runTask.mockResolvedValue(makeRun(3, 'queued'));
  api.deleteTask.mockResolvedValue(undefined);
  api.jobs.mockResolvedValue([queued, failed]);
  api.cancelJob.mockResolvedValue(makeRun(1, 'cancelled'));
});

describe('TasksPage', () => {
  it('renders task rows and calls run-now and enable toggle APIs', async () => {
    render(<TasksPage />);
    const row = await screen.findByTestId('task-row-1');
    expect(within(row).getByText('Extract refresh')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Sales extract' })).toBeInTheDocument();
    expect(api.tasks).toHaveBeenCalledWith({ mine: undefined });

    fireEvent.click(screen.getByTestId('task-run-1'));
    await waitFor(() => expect(api.runTask).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.getByTestId('task-run-1')).toBeEnabled());
    expect(toast.show).toHaveBeenCalledWith('Queued', 'success');
    expect(within(row).getByText('queued')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-enabled-1'));
    await waitFor(() => expect(api.updateTask).toHaveBeenCalledWith(1, { enabled: false }));
    await waitFor(() => expect(screen.getByTestId('task-enabled-1')).not.toBeChecked());
  });

  it('deletes a task only after confirmation', async () => {
    render(<TasksPage />);
    await screen.findByTestId('task-row-1');
    fireEvent.click(screen.getByTestId('task-delete-1'));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Sales extract');
    expect(api.deleteTask).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByTestId('task-row-1')).not.toBeInTheDocument());
    expect(api.deleteTask).toHaveBeenCalledWith(1);
    expect(toast.show).toHaveBeenCalledWith('Task deleted', 'success');
  });

  it('opens the task edit dialog when Edit is clicked', async () => {
    render(<TasksPage />);
    await screen.findByTestId('task-row-1');
    expect(screen.queryByTestId('task-edit-dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-edit-1'));

    const dialog = await screen.findByTestId('task-edit-dialog');
    expect(dialog).toHaveTextContent('Editing Sales extract');
  });
});

describe('RunsPage', () => {
  it('filters by status and reveals a failed run error', async () => {
    api.jobs.mockResolvedValueOnce([queued, failed]).mockResolvedValue([failed]);
    render(<RunsPage />);
    await screen.findByTestId('run-row-1');
    const failedRow = await screen.findByTestId('run-row-2');

    fireEvent.click(within(failedRow).getByRole('button', { name: 'Details' }));
    expect(screen.getByText('Extract blew up')).toBeVisible();
    fireEvent.change(screen.getByTestId('run-filter-status'), { target: { value: 'failed' } });

    await waitFor(() => {
      expect(api.jobs).toHaveBeenCalledWith({ status: 'failed', limit: 100 });
      expect(screen.queryByTestId('run-row-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('run-row-2')).toBeInTheDocument();
    });
  });

  it('cancels a queued run and reloads the table', async () => {
    render(<RunsPage />);
    await screen.findByTestId('run-row-1');
    await screen.findByTestId('run-row-2');
    expect(screen.queryByTestId('run-cancel-2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('run-cancel-1'));
    await waitFor(() => expect(api.cancelJob).toHaveBeenCalledWith(1));
    await waitFor(() => expect(api.jobs).toHaveBeenCalledTimes(2));
    expect(toast.show).toHaveBeenCalledWith('Job cancelled', 'success');
  });
});
