// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EditPublishedPage from './EditPublishedPage';
import type { ModelEditorProps } from './model/ModelEditor';
import type { Model } from './model/types';
import type {
  DatasourceDraftPublished,
  PublishedConnection,
} from './types2';

const mocks = vi.hoisted(() => ({
  fetchPublishedDraft: vi.fn(),
  publishRevision: vi.fn(),
  previewModel: vi.fn(),
  runExtractWithOptions: vi.fn(),
  previewData: vi.fn(),
  modelEditor: vi.fn(),
}));

vi.mock('./api2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api2')>();
  return {
    ...actual,
    fetchPublishedDraft: mocks.fetchPublishedDraft,
    publishRevision: mocks.publishRevision,
    previewModel: mocks.previewModel,
    runExtractWithOptions: mocks.runExtractWithOptions,
  };
});

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    previewData: mocks.previewData,
  };
});

vi.mock('./model/ModelEditor', () => ({
  default: function MockModelEditor(props: ModelEditorProps) {
    mocks.modelEditor(props);
    return (
      <div data-testid="model-editor">
        <button
          type="button"
          onClick={() => {
            const nextModel: Model = {
              ...props.model,
              relationships: props.model.relationships.map(
                (relationship, index) =>
                  index === 0
                    ? {
                        ...relationship,
                        cardinality: { from: 'one' as const, to: 'many' as const },
                      }
                    : relationship,
              ),
            };
            props.onChange(nextModel);
          }}
        >
          Change relationship
        </button>
      </div>
    );
  },
}));

function publishedConnection(): PublishedConnection {
  return {
    host: '',
    port: 0,
    database: '/tmp/model.duckdb',
    schema: '',
    identity: 'none',
    initialSql: '',
    options: {},
    credentials: 'embedded',
    hasCredentials: false,
    user: '',
  };
}

function makeModel(): Model {
  return {
    tables: [
      {
        id: 'pt_orders',
        name: 'orders',
        table: 'orders',
        connection: 'c1',
      },
      {
        id: 'pt_customers',
        name: 'customers',
        table: 'customers',
        connection: 'c1',
      },
    ],
    logical: [
      {
        id: 'lt_orders',
        name: 'Orders',
        physical: { root: 'pt_orders', joins: [], unions: [] },
      },
      {
        id: 'lt_customers',
        name: 'Customers',
        physical: { root: 'pt_customers', joins: [], unions: [] },
      },
    ],
    relationships: [
      {
        from: 'lt_orders',
        to: 'lt_customers',
        on: [{ left: 'customer_id', op: '=', right: 'id' }],
        cardinality: { from: 'many', to: 'one' },
      },
    ],
  };
}

function makeDraft(): DatasourceDraftPublished {
  return {
    id: 7,
    name: 'Orders model',
    projectId: 3,
    revision: 3,
    kind: 'duckdb',
    connection: publishedConnection(),
    table: '',
    customSql: '',
    parameters: [],
    mode: 'live',
    extract: { mode: 'full', key: '' },
    filters: [],
    model: makeModel(),
    connections: { c1: publishedConnection() },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.publishRevision.mockResolvedValue({ id: '7', revision: 4 });
  mocks.previewModel.mockResolvedValue({
    columns: [{ name: 'customer_id', type: 'INTEGER' }],
    rows: [],
    truncated: false,
  });
  mocks.previewData.mockResolvedValue({
    columns: [],
    rows: [],
    truncated: false,
  });
});

afterEach(() => {
  cleanup();
});

describe('EditPublishedPage model editing', () => {
  it('edits a relationship and publishes the model and connections', async () => {
    const loaded = makeDraft();
    const onDone = vi.fn();
    mocks.fetchPublishedDraft.mockResolvedValue(loaded);

    render(
      <EditPublishedPage
        id={7}
        onDone={onDone}
        onCancel={vi.fn()}
        parameters={[]}
      />,
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Model (relationships, joins, unions)',
      }),
    ).toBeTruthy();
    expect(screen.getByTestId('model-editor')).toBeTruthy();
    expect(screen.queryByTestId('ds-edit-data')).toBeNull();
    expect(screen.queryByTestId('ds-edit-table')).toBeNull();

    const publishButton = screen.getByTestId(
      'ds-edit-publish',
    ) as HTMLButtonElement;
    expect(publishButton.disabled).toBe(true);

    fireEvent.change(screen.getByTestId('ds-edit-comment'), {
      target: { value: 'relationship update' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Change relationship' }),
    );

    await waitFor(() => expect(publishButton.disabled).toBe(false));
    fireEvent.click(publishButton);

    await waitFor(() =>
      expect(mocks.publishRevision).toHaveBeenCalledTimes(1),
    );
    const call = mocks.publishRevision.mock.calls[0];
    expect(call?.[0]).toBe(7);
    expect(call?.[2]).toBe('relationship update');

    const sentDraft = call?.[1] as DatasourceDraftPublished;
    expect(sentDraft.connections).toEqual(loaded.connections);
    expect(sentDraft.model?.relationships[0]?.cardinality).toEqual({
      from: 'one',
      to: 'many',
    });
    expect(sentDraft.model?.relationships[0]?.on).toEqual([
      { left: 'customer_id', op: '=', right: 'id' },
    ]);
    expect(loaded.model?.relationships[0]?.cardinality).toEqual({
      from: 'many',
      to: 'one',
    });

    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith({ id: '7', revision: 4 }),
    );
  });

  it('uses the draft connections for model previews', async () => {
    const loaded = makeDraft();
    const model = loaded.model;
    if (!model) {
      throw new Error('The test draft must contain a model.');
    }
    mocks.fetchPublishedDraft.mockResolvedValue(loaded);

    render(
      <EditPublishedPage
        id={7}
        onDone={vi.fn()}
        onCancel={vi.fn()}
        parameters={[]}
      />,
    );

    await screen.findByTestId('model-editor');
    const calls = mocks.modelEditor.mock.calls;
    const props = calls[calls.length - 1]?.[0] as
      | ModelEditorProps
      | undefined;
    if (!props) {
      throw new Error('ModelEditor did not receive its props.');
    }

    await act(async () => {
      await props.previewModel(model, 'lt_orders');
    });

    expect(mocks.previewModel).toHaveBeenCalledWith({
      model,
      logicalId: 'lt_orders',
      limit: 100,
      connections: {
        c1: expect.objectContaining({
          kind: 'duckdb',
          database: '/tmp/model.duckdb',
          password: '',
          secretRef: '',
          identity: 'none',
        }),
      },
    });
  });
});
