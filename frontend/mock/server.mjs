// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { createServer as createHttpServer } from 'node:http';
import { DATASOURCES, FIELDS, FUNCTIONS } from './data.mjs';
import { runQuery } from './query.mjs';

const AGGREGATE_CALL = /\b(?:SUM|AVG|MIN|MAX|COUNTD|COUNT|MEDIAN)\s*\(/i;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req) {
  const body = await readBody(req);
  return body.trim() ? JSON.parse(body) : {};
}

function validationError(message, pos) {
  return { ok: false, error: { message, pos } };
}

function validateFormula(formula) {
  const source = typeof formula === 'string' ? formula : '';
  if (!source.trim()) return validationError('Formula is empty', 0);

  const stack = [];
  const closing = { ')': '(', ']': '[' };
  let quote = null;

  for (let pos = 0; pos < source.length; pos++) {
    const char = source[pos];

    if (quote) {
      if (char === '\\') pos++;
      else if (char === quote) {
        if (source[pos + 1] === quote) pos++;
        else quote = null;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
    } else if (char === '(' || char === '[') {
      stack.push({ char, pos });
    } else if (char === ')' || char === ']') {
      const open = stack.pop();
      if (!open || open.char !== closing[char]) {
        return validationError(`Unmatched ${char}`, pos);
      }
    }
  }

  if (stack.length) {
    const open = stack[stack.length - 1];
    return validationError(`Unclosed ${open.char}`, open.pos);
  }

  return {
    ok: true,
    type: 'real',
    role: 'measure',
    isAggregate: AGGREGATE_CALL.test(source),
  };
}

export function createServer() {
  const workbooks = new Map();

  return createHttpServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      const method = req.method;

      if (method === 'GET' && path === '/api/health') {
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'GET' && path === '/api/datasources') {
        return sendJson(res, 200, DATASOURCES);
      }
      if (method === 'GET' && /^\/api\/datasources\/[^/]+\/fields$/.test(path)) {
        return sendJson(res, 200, FIELDS);
      }
      if (method === 'POST' &&
          (path === '/api/datasources/upload' || path === '/api/datasources/connect')) {
        await readBody(req);
        return sendJson(res, 200, DATASOURCES[0]);
      }
      if (method === 'POST' && path === '/api/query') {
        const body = await readJson(req);
        return sendJson(res, 200, runQuery(body?.sheet || {}));
      }
      if (method === 'POST' && path === '/api/datasource-preview') {
        // Rows of the first dimensions, narrowed by the categorical filters (the Data Source tab and View Data use this).
        const body = await readJson(req);
        const dims = FIELDS.filter((f) => f.role === 'dimension').slice(0, 4);
        const pills = dims.map((f) => ({ field: f.name, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }));
        const result = runQuery({ rows: pills });
        let rows = result.rows;
        for (const f of body?.filters || []) {
          const idx = dims.findIndex((d) => d.name === f?.field?.field);
          if (idx < 0 || f.kind !== 'categorical' || !(f.values || []).length) continue;
          const set = new Set((f.values || []).map(String));
          rows = rows.filter((row) => (set.has(String(row[idx])) ? !f.exclude : !!f.exclude));
        }
        return sendJson(res, 200, {
          columns: dims.map((d) => ({ name: d.name, type: d.type || 'string' })),
          rows: rows.slice(0, body?.limit || 100),
          truncated: rows.length > (body?.limit || 100),
        });
      }
      if (method === 'GET' && path === '/api/functions') {
        return sendJson(res, 200, FUNCTIONS);
      }
      if (method === 'POST' && path === '/api/calc/validate') {
        const body = await readJson(req);
        return sendJson(res, 200, validateFormula(body?.formula));
      }
      if (method === 'GET' && path === '/api/workbooks') {
        return sendJson(res, 200, [...workbooks.keys()].sort());
      }

      const workbookMatch = path.match(/^\/api\/workbooks\/([^/]+)$/);
      if (workbookMatch) {
        const name = decodeURIComponent(workbookMatch[1]);
        if (method === 'PUT') {
          const workbook = await readJson(req);
          workbooks.set(name, workbook);
          return sendJson(res, 200, workbook);
        }
        if (method === 'GET') {
          if (!workbooks.has(name)) {
            return sendJson(res, 404, { error: `Workbook not found: ${name}` });
          }
          return sendJson(res, 200, workbooks.get(name));
        }
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = error instanceof SyntaxError ? 400 : 500;
      return sendJson(res, status, { error: error.message || 'Request failed' });
    }
  });
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs')) {
  const port = Number(process.env.MOCK_PORT || 8761);
  createServer().listen(port, '127.0.0.1', () => {
    console.log(`ChartLane mock API listening on http://localhost:${port}`);
  });
}
