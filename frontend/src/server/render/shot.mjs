// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const FLAGS = new Set(['--url', '--cookie', '--format', '--out', '--timeout', '--scale', '--chromium']);

class RenderPageError extends Error {}

function parseArgs(argv) {
  const values = {};

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!FLAGS.has(flag)) {
      throw new Error(`Unknown argument: ${flag}`);
    }
    if (index + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    values[flag.slice(2)] = argv[index + 1];
    index += 1;
  }

  for (const name of ['url', 'cookie', 'format', 'out', 'timeout']) {
    if (values[name] === undefined) {
      throw new Error(`Missing required argument: --${name}`);
    }
  }

  if (values.format !== 'png' && values.format !== 'pdf') {
    throw new Error('--format must be png or pdf');
  }

  const timeout = Number(values.timeout);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error('--timeout must be a positive number of milliseconds');
  }

  const scale = values.scale === undefined ? 2 : Number(values.scale);
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error('--scale must be a positive number');
  }

  return {
    url: values.url,
    cookie: values.cookie,
    format: values.format,
    out: values.out,
    timeout,
    scale,
    chromium: values.chromium,
  };
}

async function render(options) {
  let browser;

  try {
    const origin = new URL(options.url).origin;

    browser = await chromium.launch(options.chromium ? { headless: true, executablePath: options.chromium } : { headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: options.scale,
    });

    await context.addCookies([
      {
        name: 'chartlane_session',
        value: options.cookie,
        url: origin,
        httpOnly: true,
      },
    ]);

    const page = await context.newPage();
    await page.goto(options.url);

    const readyElement = await page.waitForSelector(
      '[data-render-ready="true"]',
      { timeout: options.timeout },
    );
    const renderError = await readyElement.getAttribute('data-render-error');
    if (renderError !== null) {
      throw new RenderPageError(renderError);
    }

    const renderRoot = page.locator('[data-testid="render-root"]');
    let bytes;

    if (options.format === 'png') {
      // no actionability/stability wait: charts keep re-laying out, a clip of the element's box is enough
      const box = await renderRoot.boundingBox();
      if (!box) throw new Error('render root has no size');
      bytes = await page.screenshot({
        type: 'png',
        animations: 'disabled',
        fullPage: true,
        clip: { x: box.x, y: box.y, width: box.width, height: Math.max(box.height, 1) },
      });
    } else {
      const scrollHeight = await renderRoot.evaluate(
        (element) => element.scrollHeight,
      );
      bytes = await page.pdf({
        printBackground: true,
        width: '1280px',
        height: `${scrollHeight + 40}px`,
      });
    }

    await writeFile(options.out, bytes);
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

try {
  await render(parseArgs(process.argv.slice(2)));
  process.exitCode = 0;
} catch (error) {
  const message =
    error && typeof error.message === 'string'
      ? error.message
      : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = error instanceof RenderPageError ? 2 : 1;
}
