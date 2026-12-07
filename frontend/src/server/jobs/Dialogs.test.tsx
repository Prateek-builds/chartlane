// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serverApi } from '../serverApi';
import type { ScheduleRow, TaskRow } from '../jobsTypes';
import { ExportMenu } from '../components/ExportMenu';
import { AlertDialog } from './AlertDialog';
import { SubscribeDialog } from './SubscribeDialog';

vi.mock('../serverApi', () => ({
  serverApi: {
    schedules: vi.fn(),
    createTask: vi.fn(),
    customViews: vi.fn(),
    exportUrl: vi.fn(),
  },
}));

vi.mock('../components/Toast', () => {
  const show = vi.fn();
  return { useToast: () => ({ show }) };
});

vi.mock('../components/Dialog', () => ({
  Dialog: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => (
    <div role="dialog">
      {children}
      {footer}
    </div>
  ),
}));

const schedulesMock = vi.mocked(serverApi.schedules);
const createTaskMock = vi.mocked(serverApi.createTask);
const customViewsMock = vi.mocked(serverApi.customViews);
const exportUrlMock = vi.mocked(serverApi.exportUrl);

describe('job dialogs and export menu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    schedulesMock.mockResolvedValue([
      { id: 1, name: 'Daily', enabled: true } as ScheduleRow,
      { id: 2, name: 'Weekly', enabled: true } as ScheduleRow,
      { id: 3, name: 'Disabled', enabled: false } as ScheduleRow,
    ]);
    createTaskMock.mockResolvedValue({} as TaskRow);
    customViewsMock.mockResolvedValue([]);
    exportUrlMock.mockImplementation(
      (workbookId, view, format) => `mock:${workbookId}:${view}:${format}`,
    );
  });

  it('saves a subscription with the selected view, format and schedule', async () => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    render(
      <SubscribeDialog
        workbookId={42}
        views={[
          { name: 'Overview', kind: 'sheet' },
          { name: 'Detail', kind: 'sheet' },
        ]}
        defaultView="Overview"
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('subscribe-save')).toBeEnabled(),
    );
    fireEvent.change(screen.getByTestId('subscribe-view'), {
      target: { value: 'Detail' },
    });
    fireEvent.change(screen.getByTestId('subscribe-format'), {
      target: { value: 'pdf' },
    });
    fireEvent.change(screen.getByTestId('subscribe-schedule'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByTestId('subscribe-save'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createTaskMock).toHaveBeenCalledWith({
      kind: 'subscription',
      targetType: 'workbook',
      targetId: 42,
      scheduleId: 2,
      params: { view: 'Detail', format: 'pdf', subject: '' },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('filters custom views by view and sends the selected custom view id', async () => {
    customViewsMock.mockResolvedValue([
      {
        id: 7,
        workbookId: 42,
        ownerId: 3,
        name: 'East only',
        viewName: 'Overview',
        state: {
          filters: [{ field: 'Region', values: ['East'], exclude: false }],
        },
        shared: false,
        createdAt: '2025-01-01T00:00:00Z',
      },
      {
        id: 8,
        workbookId: 42,
        ownerId: 3,
        name: 'Detail west',
        viewName: 'Detail',
        state: {
          filters: [{ field: 'Region', values: ['West'], exclude: false }],
        },
        shared: true,
        createdAt: '2025-01-02T00:00:00Z',
      },
    ]);
    const onClose = vi.fn();
    render(
      <SubscribeDialog
        workbookId={42}
        views={[
          { name: 'Overview', kind: 'sheet' },
          { name: 'Detail', kind: 'sheet' },
        ]}
        defaultView="Overview"
        onClose={onClose}
      />,
    );

    const customView = screen.getByTestId(
      'subscribe-customview',
    ) as HTMLSelectElement;
    await waitFor(() =>
      expect(
        Array.from(customView.options).map((option) => option.text),
      ).toEqual(['None (original view)', 'East only']),
    );
    expect(customViewsMock).toHaveBeenCalledWith(42);
    expect(customView).toHaveValue('');

    fireEvent.change(screen.getByTestId('subscribe-view'), {
      target: { value: 'Detail' },
    });
    expect(
      Array.from(customView.options).map((option) => option.text),
    ).toEqual(['None (original view)', 'Detail west']);
    expect(customView).toHaveValue('');

    fireEvent.change(customView, { target: { value: '8' } });
    await waitFor(() =>
      expect(screen.getByTestId('subscribe-save')).toBeEnabled(),
    );
    fireEvent.click(screen.getByTestId('subscribe-save'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createTaskMock).toHaveBeenCalledWith({
      kind: 'subscription',
      targetType: 'workbook',
      targetId: 42,
      scheduleId: 1,
      params: {
        view: 'Detail',
        format: 'png',
        subject: '',
        customViewId: 8,
      },
    });
  });

  it('offers every format and enables data formats only for sheets', async () => {
    render(
      <SubscribeDialog
        workbookId={42}
        views={[
          { name: 'Overview', kind: 'sheet' },
          { name: 'Board', kind: 'dashboard' },
        ]}
        defaultView="Overview"
        onClose={vi.fn()}
      />,
    );

    const format = screen.getByTestId(
      'subscribe-format',
    ) as HTMLSelectElement;
    const option = (value: string) =>
      Array.from(format.options).find((item) => item.value === value);

    expect(
      Array.from(format.options).map((item) => [item.value, item.text]),
    ).toEqual([
      ['png', 'PNG image'],
      ['pdf', 'PDF'],
      ['pptx', 'PowerPoint (pptx)'],
      ['xlsx', 'Crosstab (Excel)'],
      ['csv', 'Data (CSV)'],
    ]);
    expect(option('xlsx')).toBeEnabled();
    expect(option('csv')).toBeEnabled();

    fireEvent.change(format, { target: { value: 'csv' } });
    expect(format).toHaveValue('csv');

    fireEvent.change(screen.getByTestId('subscribe-view'), {
      target: { value: 'Board' },
    });

    await waitFor(() => expect(format).toHaveValue('png'));
    expect(option('xlsx')).toBeDisabled();
    expect(option('csv')).toBeDisabled();
    expect(option('pptx')).toBeEnabled();

    fireEvent.change(screen.getByTestId('subscribe-view'), {
      target: { value: 'Overview' },
    });
    expect(option('xlsx')).toBeEnabled();
    expect(option('csv')).toBeEnabled();
  });

  it('saves a sheet subscription using a data format', async () => {
    const onClose = vi.fn();
    render(
      <SubscribeDialog
        workbookId={42}
        views={[{ name: 'Overview', kind: 'sheet' }]}
        defaultView="Overview"
        onClose={onClose}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('subscribe-save')).toBeEnabled(),
    );
    fireEvent.change(screen.getByTestId('subscribe-format'), {
      target: { value: 'xlsx' },
    });
    fireEvent.click(screen.getByTestId('subscribe-save'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createTaskMock).toHaveBeenCalledWith({
      kind: 'subscription',
      targetType: 'workbook',
      targetId: 42,
      scheduleId: 1,
      params: { view: 'Overview', format: 'xlsx', subject: '' },
    });
  });

  it('saves a data alert with its sheet, measure, operator and threshold', async () => {
    const onClose = vi.fn();
    render(
      <AlertDialog
        workbookId={42}
        sheets={['Sales', 'Profit']}
        onClose={onClose}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('alert-schedule')).toBeEnabled(),
    );
    fireEvent.change(screen.getByTestId('alert-sheet'), {
      target: { value: 'Profit' },
    });
    fireEvent.change(screen.getByTestId('alert-measure'), {
      target: { value: '  Revenue  ' },
    });
    fireEvent.change(screen.getByTestId('alert-agg'), {
      target: { value: 'AVG' },
    });
    fireEvent.change(screen.getByTestId('alert-op'), {
      target: { value: '>=' },
    });
    fireEvent.change(screen.getByTestId('alert-threshold'), {
      target: { value: '12.5' },
    });
    fireEvent.change(screen.getByTestId('alert-schedule'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByTestId('alert-save'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createTaskMock).toHaveBeenCalledWith({
      kind: 'data_alert',
      targetType: 'workbook',
      targetId: 42,
      scheduleId: 2,
      params: {
        sheet: 'Profit',
        measure: 'Revenue',
        agg: 'AVG',
        op: '>=',
        threshold: 12.5,
        cooldownMinutes: 60,
      },
    });
  });

  it('shows only image exports with ExportImage and builds their hrefs', () => {
    render(
      <ExportMenu
        workbookId={9}
        view="Overview"
        kind="sheet"
        capabilities={['ExportImage']}
      />,
    );
    fireEvent.click(screen.getByTestId('export-menu'));

    expect(screen.getByTestId('export-png')).toHaveAttribute(
      'href',
      'mock:9:Overview:png',
    );
    expect(screen.getByTestId('export-pdf')).toHaveAttribute(
      'href',
      'mock:9:Overview:pdf',
    );
    expect(screen.queryByTestId('export-xlsx')).not.toBeInTheDocument();
    expect(screen.queryByTestId('export-csv')).not.toBeInTheDocument();
  });

  it('shows only data exports with ExportData and builds their hrefs', () => {
    render(
      <ExportMenu
        workbookId={9}
        view="Overview"
        kind="sheet"
        capabilities={['ExportData']}
      />,
    );
    fireEvent.click(screen.getByTestId('export-menu'));

    expect(screen.getByTestId('export-xlsx')).toHaveAttribute(
      'href',
      'mock:9:Overview:xlsx',
    );
    expect(screen.getByTestId('export-csv')).toHaveAttribute(
      'href',
      'mock:9:Overview:csv',
    );
    expect(screen.queryByTestId('export-png')).not.toBeInTheDocument();
    expect(screen.queryByTestId('export-pdf')).not.toBeInTheDocument();
  });

  it('shows the underlying data export for sheets with ViewUnderlyingData', () => {
    render(
      <ExportMenu
        workbookId={9}
        view="Overview"
        kind="sheet"
        capabilities={['ViewUnderlyingData']}
      />,
    );
    fireEvent.click(screen.getByTestId('export-menu'));

    const underlying = screen.getByTestId('export-underlying');
    expect(underlying).toHaveTextContent('Underlying data (CSV)');
    expect(underlying).toHaveAttribute(
      'href',
      'mock:9:Overview:underlying',
    );
    expect(exportUrlMock).toHaveBeenCalledWith(9, 'Overview', 'underlying');
    expect(screen.queryByTestId('export-png')).not.toBeInTheDocument();
    expect(screen.queryByTestId('export-pdf')).not.toBeInTheDocument();
    expect(screen.queryByTestId('export-xlsx')).not.toBeInTheDocument();
    expect(screen.queryByTestId('export-csv')).not.toBeInTheDocument();
  });
});
