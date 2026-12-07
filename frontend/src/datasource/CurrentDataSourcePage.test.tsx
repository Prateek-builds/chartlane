// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CurrentDataSourcePage from './CurrentDataSourcePage';

afterEach(() => vi.restoreAllMocks());

vi.mock('../calc/CalcEditor', () => ({
  CalcEditor: (props: { open: boolean; datasource: string; initial?: { name: string; formula: string } }) =>
    props.open ? (
      <div data-testid="mock-calc-editor">
        {props.datasource}|{props.initial?.name}|{props.initial?.formula}
      </div>
    ) : null,
}));

describe('CurrentDataSourcePage', () => {
  it('shows the current source with its canvas and a preview grid, not the Connect chooser', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ columns: [{ name: 'Region', type: 'string' }, { name: 'Sales', type: 'real' }], rows: [['East', 100], ['West', 250.5]], truncated: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onDone = vi.fn();
    render(<CurrentDataSourcePage id="ds_sample_sales" name="Sample Sales" onDone={onDone} />);
    expect(screen.getByTestId('ds-name')).toHaveTextContent('Sample Sales');
    expect(screen.getByTestId('ds-canvas')).toBeInTheDocument();
    expect(screen.queryByText('Connect to Data')).toBeNull();
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    expect(fetchMock.mock.calls[0][0]).toContain('/api/datasources/ds_sample_sales/preview');
    screen.getByTestId('ds-go-worksheet').click();
    expect(onDone).toHaveBeenCalledWith({ id: 'ds_sample_sales', name: 'Sample Sales' });
  });

  it('shows the server message when there is no preview', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ detail: 'Datasource not found: x' }) }));
    render(<CurrentDataSourcePage id="x" name="X" onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText(/Datasource not found: x/)).toBeInTheDocument());
  });
});

describe('CurrentDataSourcePage with a workbook (published and connector sources)', () => {
  it('previews through the workbook and shows the rows in the grid', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ columns: [{ name: 'region', type: 'string' }], rows: [['East'], ['West']], truncated: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const workbook = { datasources: [{ id: 'ds1', name: 'Warehouse', published: { id: 7 } }] };
    render(<CurrentDataSourcePage id="ds1" name="Warehouse" workbook={workbook} workbookId={3} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('West')).toBeInTheDocument());
    expect(fetchMock.mock.calls[0][0]).toBe('/api/datasource-preview');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ datasource: 'ds1', workbookId: 3, limit: 100 });
    expect(screen.queryByTestId('ds-error-banner')).toBeNull();
  });

  it('shows a connector failure in ds-error-banner, never an empty grid', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ detail: 'Unable to connect to the PostgreSQL server "db.example".' }),
    }));
    render(<CurrentDataSourcePage id="ds1" name="Warehouse" workbook={{ datasources: [] }} onDone={() => undefined} />);
    const banner = await screen.findByTestId('ds-error-banner');
    expect(banner).toHaveTextContent('Unable to connect to the PostgreSQL server');
  });

  it('offers the credentials prompt when the source asks for the viewer\'s own login', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ detail: 'credentials_required: pub-7' }),
    }));
    render(<CurrentDataSourcePage id="ds1" name="Warehouse" workbook={{ datasources: [] }} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  });
});

describe('CurrentDataSourcePage chrome', () => {
  it('has Live/Extract, Filters, a Tables list and the grid like the builder page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ columns: [{ name: 'Region', type: 'string' }], rows: [['East']], truncated: false }) }));
    render(<CurrentDataSourcePage id="ds" name="Sample Sales" onDone={() => undefined} />);
    expect(screen.getByTestId('ds-mode-live')).toHaveTextContent('Live');
    expect(screen.getByTestId('ds-filters-button')).toBeInTheDocument();
    expect(screen.getByTestId('ds-tables-list')).toHaveTextContent('Sample Sales');
    expect(screen.getByTestId('ds-grid')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
  });
});


describe('CurrentDataSourcePage connection and filter controls', () => {
  const preview = { ok: true, json: async () => ({ columns: [{ name: 'Region', type: 'string' }], rows: [['East'], ['West']], truncated: false }) };

  it('Extract runs the extract build, records the refresh time, and offers Edit and Refresh', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        calls.push(url);
        if (url.includes('/api/connect/extract')) {
          return { ok: true, json: async () => ({ run: { status: 'success', rows: 2, rowsAdded: 2, mode: 'full', seconds: 0.1, finished: '2026-11-23T10:00:00+00:00' } }) };
        }
        return preview;
      }),
    );
    const onChange = vi.fn();
    const workbook = { datasources: [{ id: 'ds1', name: 'Shop', kind: 'duckdb', table: 'orders', connection: { database: 'x' } }] };
    const { rerender } = render(<CurrentDataSourcePage id="ds1" name="Shop" workbook={workbook} onChange={onChange} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    expect((screen.getByRole('radio', { name: 'Live' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Extract' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(calls.some((u) => u.includes('/api/connect/extract'))).toBe(true);
    expect(onChange.mock.calls[0][0]).toMatchObject({ mode: 'extract', lastRefresh: '2026-11-23T10:00:00+00:00' });
    rerender(
      <CurrentDataSourcePage
        id="ds1"
        name="Shop"
        workbook={{ datasources: [{ ...workbook.datasources[0], mode: 'extract', lastRefresh: '2026-11-23T10:00:00+00:00' }] }}
        onChange={onChange}
        onDone={() => undefined}
      />,
    );
    const line = await screen.findByTestId('ds-extract-line');
    expect(line).toHaveTextContent('Last refresh: ' + new Date('2026-11-23T10:00:00+00:00').toLocaleString());
    expect(line).not.toHaveTextContent('Invalid Date');
    expect(screen.getByTestId('ds-extract-edit')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Live' }));
    expect(onChange).toHaveBeenLastCalledWith({ mode: 'live' });
  });

  it('a published source cannot be switched to extract here', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preview));
    const workbook = { datasources: [{ id: 'ds1', name: 'W', published: { id: 7 } }] };
    render(<CurrentDataSourcePage id="ds1" name="W" workbook={workbook} onChange={() => undefined} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    expect(screen.getByRole('radio', { name: 'Extract' })).toBeDisabled();
  });

  it('Add… opens the filter dialog and saves the filter on the data source', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preview));
    const onChange = vi.fn();
    const workbook = { datasources: [{ id: 'ds1', name: 'W', published: { id: 7 } }] };
    render(<CurrentDataSourcePage id="ds1" name="W" workbook={workbook} onChange={onChange} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    expect(screen.getByText(/Data source filters: 0/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ds-filters-button'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add…' }));
    fireEvent.click(screen.getByLabelText('East'));
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onChange).toHaveBeenCalledWith({ filters: [expect.objectContaining({ kind: 'categorical', values: ['East'], context: true })] });
  });

  it('a built-in source is already an extract: Extract is selected, both radios switch, Edit… opens Create Extract', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preview));
    const workbook = { datasources: [{ id: 'ds_sample_sales', name: 'Sample Sales' }] };
    render(<CurrentDataSourcePage id="ds_sample_sales" name="Sample Sales" workbook={workbook} onChange={() => undefined} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    const extract = screen.getByRole('radio', { name: 'Extract' }) as HTMLInputElement;
    expect(extract.checked).toBe(true);
    expect(extract).not.toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Live' })).not.toBeDisabled();
    expect(screen.getByTestId('ds-extract-line')).toHaveTextContent('Already an extract');
    expect(screen.queryByTestId('ds-error-banner')).toBeNull();
    fireEvent.click(screen.getByTestId('ds-extract-edit'));
    expect(screen.getByRole('dialog', { name: /create extract/i })).toBeInTheDocument();
    expect(screen.getByText('Number of rows')).toBeInTheDocument();
    expect(screen.getByText('Aggregate data for visible dimensions')).toBeInTheDocument();
  });

  it('an uploaded file source (kind extract) is also already an extract', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preview));
    const workbook = { datasources: [{ id: 'ds_tiny', name: 'tiny', kind: 'extract', rows: 2 }] };
    render(<CurrentDataSourcePage id="ds_tiny" name="tiny" workbook={workbook} onChange={() => undefined} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    expect((screen.getByRole('radio', { name: 'Extract' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId('ds-extract-line')).toHaveTextContent('Already an extract');
  });

  it('turns the extract server errors into a plain message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) =>
        url.includes('/api/connect/extract') ? { ok: false, json: async () => ({ detail: 'datasource kind is required' }) } : preview,
      ),
    );
    const workbook = { datasources: [{ id: 'd', name: 'D', kind: 'duckdb', table: 't' }] };
    render(<CurrentDataSourcePage id="d" name="D" workbook={workbook} onChange={() => undefined} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('radio', { name: 'Extract' }));
    expect(await screen.findByTestId('ds-error-banner')).toHaveTextContent('no connection to extract from');
  });
});

describe('CurrentDataSourcePage column menu: Aliases, Create Calculated Field, Split', () => {
  const preview = { ok: true, json: async () => ({ columns: [{ name: 'Region', type: 'string' }], rows: [['East'], ['West']], truncated: false }) };
    async function open(onChange = vi.fn(), onAddCalc = vi.fn()) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(preview));
      const workbook = { datasources: [{ id: 'ds1', name: 'W', published: { id: 7 } }] };
      render(<CurrentDataSourcePage id="ds1" name="W" workbook={workbook} onChange={onChange} onAddCalc={onAddCalc} onDone={() => undefined} />);
      await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
      fireEvent.contextMenu(screen.getByText('Region'));
      return { onChange, onAddCalc };
    }

    it('Aliases… saves value aliases on the data source fields', async () => {
      const { onChange } = await open();
      fireEvent.click(screen.getByTestId('dg-aliases'));
      fireEvent.change(screen.getByLabelText('Alias for East'), { target: { value: 'Eastern' } });
      fireEvent.click(screen.getByRole('button', { name: 'OK' }));
      expect(onChange).toHaveBeenCalledWith({ fields: { Region: { aliases: { East: 'Eastern' } } } });
    });

    it('Create Calculated Field… opens the calculation editor with a name and a formula', async () => {
      await open();
      fireEvent.click(screen.getByTestId('dg-calc'));
      const editor = await screen.findByTestId('mock-calc-editor');
      expect(editor).toHaveTextContent('Region (calculation)');
      expect(editor).toHaveTextContent('[Region]');
    });

    it('Split adds one calculation per part', async () => {
      const { onAddCalc } = await open();
      fireEvent.click(screen.getByTestId('dg-split'));
      fireEvent.click(screen.getByRole('button', { name: 'OK' }));
      expect(onAddCalc).toHaveBeenCalledWith({ datasource: 'ds1', name: 'Region - Split 1', formula: 'SPLIT([Region], ",", 1)' });
      expect(onAddCalc).toHaveBeenCalledWith({ datasource: 'ds1', name: 'Region - Split 2', formula: 'SPLIT([Region], ",", 2)' });
    });
  });

describe('CurrentDataSourcePage split and calculated columns', () => {
  const names = { ok: true, json: async () => ({ columns: [{ name: 'Customer Name', type: 'string' }], rows: [['Claire Gute'], ['Darrin Van Huff'], ['Sean Miller']], truncated: false }) };

  async function open(onAddCalc = vi.fn()) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(names));
    const workbook = { datasources: [{ id: 'ds1', name: 'W', published: { id: 7 } }] };
    render(<CurrentDataSourcePage id="ds1" name="W" workbook={workbook} onChange={() => undefined} onAddCalc={onAddCalc} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('Claire Gute')).toBeInTheDocument());
    fireEvent.contextMenu(screen.getByText('Customer Name'));
    return onAddCalc;
  }

  it('Split detects the separator and creates one field per part', async () => {
    const onAddCalc = await open();
    fireEvent.click(screen.getByTestId('dg-split'));
    expect(onAddCalc).toHaveBeenCalledWith({ datasource: 'ds1', name: 'Customer Name - Split 1', formula: 'SPLIT([Customer Name], " ", 1)' });
    expect(onAddCalc).toHaveBeenCalledWith({ datasource: 'ds1', name: 'Customer Name - Split 2', formula: 'SPLIT([Customer Name], " ", 2)' });
    expect(onAddCalc).toHaveBeenCalledWith({ datasource: 'ds1', name: 'Customer Name - Split 3', formula: 'SPLIT([Customer Name], " ", 3)' });
  });

  it('Custom Split… pre-selects the detected separator and splits off the last N fields', async () => {
    const onAddCalc = await open();
    fireEvent.click(screen.getByTestId('dg-customsplit'));
    expect(screen.getByTestId('split-detected')).toHaveTextContent('Detected separator: space');
    expect((screen.getByLabelText('Separator') as HTMLInputElement).value).toBe(' ');
    fireEvent.change(screen.getByLabelText('Split off'), { target: { value: 'last' } });
    fireEvent.change(screen.getByLabelText('N fields'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(onAddCalc).toHaveBeenCalledTimes(1);
    expect(onAddCalc).toHaveBeenCalledWith({ datasource: 'ds1', name: 'Customer Name - Split 1', formula: 'SPLIT([Customer Name], " ", -1)' });
  });

  it('calculated columns from the preview are drawn with the calculation marker and listed in Metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          columns: [{ name: 'Customer Name', type: 'string' }, { name: 'Customer Name - Split 1', type: 'string', calc: true }],
          rows: [['Claire Gute', 'Claire']],
          truncated: false,
        }),
      }),
    );
    render(<CurrentDataSourcePage id="ds1" name="W" workbook={{ datasources: [{ id: 'ds1', name: 'W', published: { id: 7 } }] }} onChange={() => undefined} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('Claire')).toBeInTheDocument());
    expect(screen.getByTestId('dg-header-Customer Name - Split 1')).toHaveTextContent('=Abc');
    fireEvent.click(screen.getByTestId('dg-view-metadata'));
    expect(screen.getByTestId('dg-metadata')).toHaveTextContent('= Customer Name - Split 1');
  });
});

describe('CurrentDataSourcePage Pivot', () => {
  const rows = { columns: [{ name: 'Region', type: 'string' }, { name: 'Sales', type: 'real' }, { name: 'Qty', type: 'integer' }], rows: [['East', 1, 2]], truncated: false };
  function stub() {
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () =>
          url.endsWith('/relation') ? { relation: '"sample_sales"' } : url.endsWith('/query') ? { id: 'ds_pivot', name: 'W (Pivot)', kind: 'extract', rows: 2 } : rows,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('is disabled for one column and, with two Cmd-clicked columns, makes a new source from the unpivoted ones plus names and values', async () => {
    const fetchMock = stub();
    const onAddSource = vi.fn();
    const workbook = { datasources: [{ id: 'ds_w', name: 'W', kind: 'extract' }] };
    render(<CurrentDataSourcePage id="ds_w" name="W" workbook={workbook} onAddSource={onAddSource} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText('Sales'));
    expect(screen.getByTestId('dg-pivot')).toBeDisabled();
    fireEvent.mouseDown(document.body);

    fireEvent.click(screen.getByText('Sales'), { metaKey: true });
    fireEvent.click(screen.getByText('Qty'), { metaKey: true });
    fireEvent.contextMenu(screen.getByText('Qty'));
    expect(screen.getByTestId('dg-pivot')).toBeEnabled();
    fireEvent.click(screen.getByTestId('dg-pivot'));

    await waitFor(() => expect(onAddSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'ds_pivot' })));
    const query = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/query'));
    const sql = JSON.parse(query![1].body).sql as string;
    expect(sql).toBe(
      `SELECT "Region", 'Sales' AS "Pivot Field Names", "Sales" AS "Pivot Field Values" FROM "sample_sales" UNION ALL ` +
        `SELECT "Region", 'Qty' AS "Pivot Field Names", "Qty" AS "Pivot Field Values" FROM "sample_sales"`,
    );
    expect(JSON.parse(query![1].body).name).toBe('W (Pivot)');
  });

  it('is not offered for a source with a connection of its own (it pivots in Relationships)', async () => {
    stub();
    const workbook = { datasources: [{ id: 'ds_c', name: 'C', kind: 'duckdb' }] };
    render(<CurrentDataSourcePage id="ds_c" name="C" workbook={workbook} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    fireEvent.contextMenu(screen.getByText('Sales'));
    expect(screen.queryByTestId('dg-pivot')).toBeNull();
  });
});
