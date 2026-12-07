// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { serverApi } from '../serverApi';
import type { ScheduleRow, TaskRow } from '../jobsTypes';
import { TaskEditDialog } from './TaskEditDialog';

vi.mock('../serverApi', () => ({
  serverApi: {
    schedules: vi.fn(),
    updateTask: vi.fn(),
  },
}));

const schedulesMock = vi.mocked(serverApi.schedules);
const updateTaskMock = vi.mocked(serverApi.updateTask);

const scheduleRows: ScheduleRow[] = [
  {
    id: 7,
    name: 'Daily at 09:00',
    frequency: 'daily',
    timezone: 'UTC',
    timeOfDay: '09:00',
    minute: 0,
    intervalHours: 1,
    weekdays: null,
    dayOfMonth: 1,
    deadlineUtc: null,
    enabled: true,
    nextRunAt: null,
    lastRunAt: null,
    taskCount: 1,
  },
  {
    id: 8,
    name: 'Hourly',
    frequency: 'hourly',
    timezone: 'UTC',
    timeOfDay: '00:00',
    minute: 15,
    intervalHours: 1,
    weekdays: null,
    dayOfMonth: 1,
    deadlineUtc: null,
    enabled: true,
    nextRunAt: null,
    lastRunAt: null,
    taskCount: 0,
  },
];

function makeAlertTask(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 42,
    kind: 'data_alert',
    targetType: 'workbook',
    targetId: 5,
    targetName: 'Sales workbook',
    params: {
      sheet: 'Overview',
      measure: 'Sales',
      agg: 'SUM',
      op: '>',
      threshold: 10,
      cooldownMinutes: 30,
      recipients: ['analyst@example.com'],
      customSetting: { keep: true },
    },
    ownerId: 3,
    ownerName: 'Alex Analyst',
    scheduleId: 7,
    scheduleName: 'Daily at 09:00',
    enabled: true,
    lastStatus: 'succeeded',
    lastRunAt: '2025-01-01T09:00:00Z',
    nextRunAt: '2025-01-02T09:00:00Z',
    consecutiveFailures: 0,
    ...overrides,
  };
}

function renderEditor(task: TaskRow) {
  const onClose = vi.fn();
  const onSaved = vi.fn();

  render(
    <ToastProvider>
      <TaskEditDialog task={task} onClose={onClose} onSaved={onSaved} />
    </ToastProvider>,
  );

  return { onClose, onSaved };
}

describe('TaskEditDialog', () => {
  beforeEach(() => {
    schedulesMock.mockReset();
    updateTaskMock.mockReset();
    schedulesMock.mockResolvedValue(scheduleRows);
  });

  it('pre-fills alert fields, schedule, and enabled state from the task', async () => {
    const task = makeAlertTask({
      params: {
        sheet: 'Regional sales',
        measure: 'Profit',
        agg: 'AVG',
        op: '>=',
        threshold: 12.5,
        cooldownMinutes: 45,
        unknownSetting: 'preserved',
      },
      enabled: false,
    });

    renderEditor(task);

    await screen.findByRole('option', { name: 'Hourly' });

    expect(screen.getByTestId('task-edit-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('task-edit-sheet')).toHaveValue(
      'Regional sales',
    );
    expect(screen.getByTestId('task-edit-measure')).toHaveValue('Profit');
    expect(screen.getByTestId('task-edit-agg')).toHaveValue('AVG');
    expect(screen.getByTestId('task-edit-op')).toHaveValue('>=');
    expect(
      (screen.getByTestId('task-edit-threshold') as HTMLInputElement).value,
    ).toBe('12.5');
    expect(
      (screen.getByTestId('task-edit-cooldown') as HTMLInputElement).value,
    ).toBe('45');
    expect(screen.getByTestId('task-edit-schedule')).toHaveValue('7');
    expect(screen.getByTestId('task-edit-enabled')).not.toBeChecked();
  });

  it('saves merged alert params with numeric values and a null schedule', async () => {
    const task = makeAlertTask();
    updateTaskMock.mockResolvedValue(task);
    const { onClose, onSaved } = renderEditor(task);

    await screen.findByRole('option', { name: 'Hourly' });

    fireEvent.change(screen.getByTestId('task-edit-threshold'), {
      target: { value: '99.5' },
    });
    fireEvent.change(screen.getByTestId('task-edit-schedule'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByTestId('task-edit-enabled'));
    fireEvent.click(screen.getByTestId('task-edit-save'));

    await waitFor(() => {
      expect(updateTaskMock).toHaveBeenCalledTimes(1);
    });

    expect(updateTaskMock).toHaveBeenCalledWith(42, {
      params: {
        ...task.params,
        sheet: 'Overview',
        measure: 'Sales',
        agg: 'SUM',
        op: '>',
        threshold: 99.5,
        cooldownMinutes: 30,
      },
      scheduleId: null,
      enabled: false,
    });

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('toast')).toHaveTextContent('Saved');
  });
});
