// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterAll, beforeAll, test } from 'vitest';
import { createServer } from './server.mjs';

let server;
let baseUrl;

beforeAll(async () => {
  server = createServer().listen(0);
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => new Promise((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
  if (server.closeAllConnections) server.closeAllConnections();
}));

async function api(path, options = {}) {
  const response = await fetch(baseUrl + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
  };
}

test('health reports ok and permissive CORS', async () => {
  const response = await api('/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true });
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
});

test('datasource fields expose the demo schema', async () => {
  const response = await api('/api/datasources/ds_retail/fields');
  assert.equal(response.status, 200);
  assert.equal(response.body.length, 10);
  assert.deepEqual(response.body[0], {
    name: 'Order Date',
    type: 'date',
    role: 'dimension',
    geo: null,
  });
});

test('query aggregates measures by dimensions', async () => {
  const response = await api('/api/query', {
    method: 'POST',
    body: JSON.stringify({
      workbook: { datasources: [], calcs: [], parameters: [] },
      sheet: {
        rows: [{ field: 'Region' }],
        columns: [{ field: 'Sales', agg: 'SUM' }],
      },
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.columns[0].name, 'Region');
  assert.equal(response.body.columns[1].name, 'SUM(Sales)');
  assert.equal(response.body.rows.length, 4);
  assert.ok(response.body.rows.every(row =>
    typeof row[0] === 'string' && typeof row[1] === 'number',
  ));
});

test('calc validation reports syntax errors and aggregate usage', async () => {
  for (const formula of ['', 'SUM([Sales]']) {
    const response = await api('/api/calc/validate', {
      method: 'POST',
      body: JSON.stringify({ formula }),
    });
    assert.equal(response.body.ok, false);
    assert.equal(typeof response.body.error.message, 'string');
    assert.equal(Number.isInteger(response.body.error.pos), true);
  }

  const aggregate = await api('/api/calc/validate', {
    method: 'POST',
    body: JSON.stringify({ formula: 'SUM([Sales]) / COUNT([Quantity])' }),
  });
  assert.deepEqual(aggregate.body, {
    ok: true,
    type: 'real',
    role: 'measure',
    isAggregate: true,
  });

  const plain = await api('/api/calc/validate', {
    method: 'POST',
    body: JSON.stringify({ formula: '[Sales] * 2' }),
  });
  assert.equal(plain.body.isAggregate, false);
});

test('workbooks can be stored, listed, and retrieved', async () => {
  const workbook = {
    name: 'demo',
    datasources: [],
    calcs: [],
    parameters: [],
    sheets: [],
  };

  const put = await api('/api/workbooks/demo', {
    method: 'PUT',
    body: JSON.stringify(workbook),
  });
  assert.equal(put.status, 200);

  const get = await api('/api/workbooks/demo');
  assert.equal(get.status, 200);
  assert.deepEqual(get.body, workbook);

  const list = await api('/api/workbooks');
  assert.deepEqual(list.body, ['demo']);
});
