// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import DataPane from './DataPane';
import { getFields, listDatasources } from '../api';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Field } from '../types';

vi.mock('../api', () => ({
  listDatasources: vi.fn(),
  getFields: vi.fn(),
}));

const listMock = vi.mocked(listDatasources);
const fieldsMock = vi.mocked(getFields);

const fields: Field[] = [
  { name: 'Region', type: 'string', role: 'dimension' },
  { name: 'Sales', type: 'real', role: 'measure' },
  { name: 'Order Date', type: 'date', role: 'dimension' },
  {
    name: 'Country',
    type: 'string',
    role: 'dimension',
    geo: 'country',
  },
];

function renderPane() {
  const props = {
    onEditCalc: vi.fn(),
    onNewCalc: vi.fn(),
    onNewParameter: vi.fn(),
  };
  render(<DataPane {...props} />);
  return props;
}

describe('DataPane', () => {
  beforeEach(() => {
    listMock.mockReset();
    fieldsMock.mockReset();
    listMock.mockResolvedValue([{ id: 'ds1', name: 'Sales' }]);
    fieldsMock.mockImplementation(async (id) => (id === 'ds1' ? fields : []));

    const workbook = emptyWorkbook('Test');
    workbook.datasources = [{ id: 'ds1', name: 'Sales' }];
    workbook.sheets['Sheet 1'] = {
      ...emptySheet('ds1'),
      title: 'Sheet 1',
    };
    workbook.order = ['Sheet 1'];
    workbook.calcs = [
      {
        datasource: 'ds1',
        name: 'Profit Ratio',
        formula: 'SUM([Profit]) / SUM([Sales])',
      },
      {
        datasource: 'ds1',
        name: 'Region Copy',
        formula: '[Region]',
      },
      {
        datasource: 'ds2',
        name: 'Other',
        formula: 'SUM([Value])',
      },
    ];
    workbook.parameters = [{ name: 'Top N', type: 'integer', value: 10 }];

    useStore.setState({
      workbook,
      activeTab: 'Sheet 1',
      fields: {},
      selectedFields: [],
    });
  });

  afterEach(() => cleanup());

  it('loads fields and merges calculations and special items by role', async () => {
    renderPane();

    expect(await screen.findByTestId('field-Region')).not.toBeNull();
    await waitFor(() => expect(useStore.getState().fields.ds1).toEqual(fields));

    expect(listMock).toHaveBeenCalledTimes(1);
    expect(fieldsMock).toHaveBeenCalledWith('ds1');
    expect(screen.getByTestId('field-Sales')).not.toBeNull();
    expect(screen.getByTestId('field-Profit Ratio').className).toContain(
      'continuous',
    );
    expect(screen.getByTestId('field-Region Copy').className).toContain(
      'discrete',
    );
    expect(screen.getByTestId('field-:Measure Names')).not.toBeNull();
    expect(screen.getByTestId('field-:Measure Values')).not.toBeNull();
    expect(screen.getByText('Top N')).not.toBeNull();
    expect(screen.queryByTestId('field-Other')).toBeNull();
  });

  it('filters by name and supports additive selection', async () => {
    renderPane();
    const region = await screen.findByTestId('field-Region');
    const sales = await screen.findByTestId('field-Sales');

    fireEvent.click(region);
    expect(useStore.getState().selectedFields).toEqual(['Region']);
    fireEvent.click(sales, { ctrlKey: true });
    expect(useStore.getState().selectedFields).toEqual(['Region', 'Sales']);
    fireEvent.click(region, { ctrlKey: true });
    expect(useStore.getState().selectedFields).toEqual(['Sales']);

    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search fields' }),
      { target: { value: 'profit' } },
    );
    expect(screen.queryByTestId('field-Sales')).toBeNull();
    expect(screen.getByTestId('field-Profit Ratio')).not.toBeNull();
  });

  it('starts native drags with a field payload', async () => {
    renderPane();
    const item = await screen.findByTestId('field-Sales');
    const setData = vi.fn();
    const dataTransfer = { setData, effectAllowed: 'none' };

    fireEvent.dragStart(item, { dataTransfer });

    expect(setData).toHaveBeenCalledTimes(1);
    const [mime, raw] = setData.mock.calls[0] ?? [];
    expect(mime).toBe('application/x-chartlane');
    expect(JSON.parse(raw as string)).toEqual({
      kind: 'field',
      source: 'data',
      field: fields[1],
    });
    expect(dataTransfer.effectAllowed).toBe('move');
    fireEvent.dragEnd(item);
  });

  it('opens calculated-field and parameter creation actions', async () => {
    const props = renderPane();
    await screen.findByTestId('field-Region');
    const add = screen.getByRole('button', { name: 'Add' });

    fireEvent.click(add);
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Create Calculated Field…' }),
    );
    expect(props.onNewCalc).toHaveBeenCalledTimes(1);

    fireEvent.click(add);
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Create Parameter…' }),
    );
    expect(props.onNewParameter).toHaveBeenCalledTimes(1);
  });

  it('edits and deletes calculations from the context menu', async () => {
    const props = renderPane();
    await screen.findByTestId('field-Region');
    const calc = screen.getByTestId('field-Profit Ratio');

    fireEvent.contextMenu(calc, { clientX: 40, clientY: 50 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(props.onEditCalc).toHaveBeenCalledWith(
      expect.objectContaining({
        datasource: 'ds1',
        name: 'Profit Ratio',
      }),
    );

    fireEvent.contextMenu(calc);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(
      useStore
        .getState()
        .workbook.calcs.some((item) => item.name === 'Profit Ratio'),
    ).toBe(false);
  });
});

describe('DataPane data source menu', () => {
  beforeEach(() => {
    listMock.mockReset();
    fieldsMock.mockReset();
    listMock.mockResolvedValue([]);
    fieldsMock.mockResolvedValue([]);
    const workbook = emptyWorkbook('Menu');
    workbook.datasources = [
      { id: 'ds1', name: 'Sample Sales' },
      { id: 'ds2', name: 'Other' },
    ];
    workbook.sheets['Sheet 1'] = { ...emptySheet('ds1'), title: 'Sheet 1' };
    workbook.order = ['Sheet 1'];
    useStore.setState({ workbook, activeTab: 'Sheet 1', fields: {}, selectedFields: [] });
  });

  afterEach(() => cleanup());

  it('right-click on the selector lists the data source actions', async () => {
    renderPane();
    fireEvent.contextMenu(await screen.findByLabelText('Data source'));
    const menu = screen.getByRole('menu', { name: 'Data source actions' });
    for (const label of [
      'Edit Data Source…',
      'Replace Data Source…',
      'Duplicate Data Source',
      'Copy Data Source',
      'Paste Data Source',
      'Add to Saved Data Sources / Publish to Server…',
      'Refresh',
      'Close',
    ]) {
      expect(menu).toHaveTextContent(label);
    }
  });

  it('Duplicate Data Source adds "Sample Sales (copy)" next to the original in the selector', async () => {
    renderPane();
    fireEvent.contextMenu(await screen.findByLabelText('Data source'));
    fireEvent.click(screen.getByTestId('ds-menu-duplicate'));
    const names = Array.from(screen.getByLabelText('Data source').querySelectorAll('option')).map((o) => o.textContent);
    expect(names).toEqual(['Sample Sales', 'Other', 'Sample Sales (copy)']);
    expect(useStore.getState().workbook.datasources).toHaveLength(3);
  });

  it('Replace Data Source moves the sheet to the chosen source', async () => {
    renderPane();
    fireEvent.click(await screen.findByTestId('dp-source-menu'));
    fireEvent.click(screen.getByTestId('ds-menu-replace'));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(useStore.getState().workbook.sheets['Sheet 1'].datasource).toBe('ds2');
  });

  it('Edit Data Source… opens the Data Source tab for the selected source', async () => {
    const onEditSource = vi.fn();
    render(<DataPane onEditCalc={vi.fn()} onNewCalc={vi.fn()} onNewParameter={vi.fn()} onEditSource={onEditSource} />);
    fireEvent.contextMenu(await screen.findByLabelText('Data source'));
    fireEvent.click(screen.getByTestId('ds-menu-edit'));
    expect(onEditSource).toHaveBeenCalledWith('ds1');
  });

  it('Rename Data Source renames it in the selector', async () => {
    renderPane();
    fireEvent.contextMenu(await screen.findByLabelText('Data source'));
    fireEvent.click(screen.getByTestId('ds-menu-rename'));
    fireEvent.change(screen.getByLabelText('Data source name'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(useStore.getState().workbook.datasources[0].name).toBe('Renamed');
  });

  it('blending: use another source as secondary, then Edit Blend Relationships', async () => {
    fieldsMock.mockImplementation(async () => [{ name: 'Region', type: 'string', role: 'dimension' }]);
    renderPane();
    fireEvent.change(await screen.findByLabelText('Data source'), { target: { value: 'ds2' } });
    await waitFor(() => expect(useStore.getState().fields.ds2).toBeTruthy());
    await waitFor(() => expect(useStore.getState().fields.ds1).toBeTruthy());
    fireEvent.contextMenu(screen.getByLabelText('Data source'));
    fireEvent.click(screen.getByTestId('ds-menu-blend-add'));
    const blend = useStore.getState().workbook.sheets['Sheet 1'].blend!;
    expect(blend.secondaries[0].datasource).toBe('ds2');
    expect(blend.secondaries[0].links[0]).toMatchObject({ primaryField: 'Region', secondaryField: 'Region', active: true });
    fireEvent.contextMenu(screen.getByLabelText('Data source'));
    fireEvent.click(screen.getByTestId('ds-menu-blend-edit'));
    fireEvent.click(screen.getByLabelText('Link 1 active'));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(useStore.getState().workbook.sheets['Sheet 1'].blend!.secondaries[0].links[0].active).toBe(false);
  });
});
