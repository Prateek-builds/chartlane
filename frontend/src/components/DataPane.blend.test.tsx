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
import { fetchWorkbookFields } from '../authoringApi';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { Field, Workbook } from '../types';

vi.mock('../api', () => ({
  connectDatasource: vi.fn(),
  listDatasources: vi.fn(),
  getFields: vi.fn(),
}));

vi.mock('../authoringApi', () => ({
  fetchWorkbookFields: vi.fn(),
}));

const listMock = vi.mocked(listDatasources);
const fieldsMock = vi.mocked(getFields);
const workbookFieldsMock = vi.mocked(fetchWorkbookFields);

const blendFields: Field[] = [
  { name: 'Region', type: 'string', role: 'dimension' },
  { name: 'Sales', type: 'real', role: 'measure' },
];

const relationshipFields: Field[] = [
  {
    name: 'Order Region',
    type: 'string',
    role: 'dimension',
    source: 'Orders',
  },
  {
    name: 'Return Region',
    type: 'string',
    role: 'dimension',
    source: 'Returns',
  },
  {
    name: 'Sales',
    type: 'real',
    role: 'measure',
    source: 'Orders',
  },
];

function renderPane() {
  render(
    <DataPane
      onEditCalc={vi.fn()}
      onNewCalc={vi.fn()}
      onNewParameter={vi.fn()}
    />,
  );
}

function blendedWorkbook(): Workbook {
  const workbook = emptyWorkbook('Blend');
  workbook.datasources = [
    { id: 'ds_a', name: 'Primary' },
    { id: 'ds_b', name: 'Secondary' },
  ];
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds_a'),
    title: 'Sheet 1',
    blend: {
      primary: 'ds_a',
      secondaries: [
        {
          datasource: 'ds_b',
          links: [
            {
              primaryField: 'Region',
              secondaryField: 'Region',
              active: true,
            },
          ],
        },
      ],
    },
  };
  workbook.order = ['Sheet 1'];
  return workbook;
}

function installWorkbook(workbook: Workbook, fields: Field[]) {
  listMock.mockResolvedValue(workbook.datasources);
  fieldsMock.mockResolvedValue(fields);
  workbookFieldsMock.mockResolvedValue(fields);

  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    fields: {},
    selectedFields: [],
  });
}

describe('DataPane blending and logical-table folders', () => {
  beforeEach(() => {
    listMock.mockReset();
    fieldsMock.mockReset();
    workbookFieldsMock.mockReset();
  });

  afterEach(() => cleanup());

  it('shows the primary tick and a link icon on a linked primary field', async () => {
    installWorkbook(blendedWorkbook(), blendFields);
    renderPane();

    expect(await screen.findByTestId('dp-ds-tick-primary')).not.toBeNull();
    expect(screen.queryByTestId('dp-ds-tick-secondary')).toBeNull();
    expect(await screen.findByTestId('field-Region')).not.toBeNull();
    expect(screen.getByTestId('link-icon-Region')).not.toBeNull();
  });

  it('shows the secondary tick and toggles a secondary link in the store', async () => {
    installWorkbook(blendedWorkbook(), blendFields);
    renderPane();

    await screen.findByTestId('link-icon-Region');

    // Keep the sheet on its primary source and select ds_b in the pane. A
    // source becomes secondary when it is viewed alongside the sheet source.
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Data source' }),
      { target: { value: 'ds_b' } },
    );

    expect(await screen.findByTestId('dp-ds-tick-secondary')).not.toBeNull();
    expect(screen.queryByTestId('dp-ds-tick-primary')).toBeNull();

    const link = await screen.findByTestId('link-icon-Region');
    const currentLink = () =>
      useStore
        .getState()
        .workbook.sheets['Sheet 1'].blend?.secondaries.find(
          (secondary) => secondary.datasource === 'ds_b',
        )
        ?.links.find((candidate) => candidate.secondaryField === 'Region');

    expect(currentLink()?.active).toBe(true);
    fireEvent.click(link);

    await waitFor(() => expect(currentLink()?.active).toBe(false));
  });

  it('groups sourced fields into folders when the datasource has relationships', async () => {
    const workbook = emptyWorkbook('Relationships');
    workbook.datasources = [
      {
        id: 'ds_rel',
        name: 'Orders and Returns',
        model: {
          relationships: [
            {
              from: 'Orders',
              to: 'Returns',
              on: [{ left: 'Region', op: '=', right: 'Region' }],
            },
          ],
        },
      },
    ];
    workbook.sheets['Sheet 1'] = {
      ...emptySheet('ds_rel'),
      title: 'Sheet 1',
    };
    workbook.order = ['Sheet 1'];

    installWorkbook(workbook, relationshipFields);
    renderPane();

    // Folder test IDs are scoped to their rendered sections rather than being
    // globally unique: Orders appears under both Dimensions and Measures.
    const ordersFolders = await screen.findAllByTestId('dp-folder-Orders');
    expect(ordersFolders.length).toBeGreaterThan(0);
    expect(await screen.findByTestId('dp-folder-Returns')).not.toBeNull();
  });
});
