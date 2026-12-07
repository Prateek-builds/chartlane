// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const render = vi.fn();
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render }) }));
vi.mock('./App', () => ({ default: () => null }));
vi.mock('./server/ServerApp', () => ({ ServerApp: () => null }));
vi.mock('./migrate/MigrateApp', () => ({ MigrateApp: () => null }));

async function load(path: string) {
  window.history.pushState({}, '', path);
  document.body.innerHTML = '<div id="root"></div>';
  vi.resetModules();
  await import('./main');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('main routing', () => {
  beforeEach(() => render.mockClear());
  afterEach(() => window.history.pushState({}, '', '/'));

  it('renders the migration dashboard under /migrate', async () => {
    await load('/migrate');
    const { MigrateApp } = await import('./migrate/MigrateApp');
    expect(render).toHaveBeenCalledTimes(1);
    expect((render.mock.calls[0][0] as { type: unknown }).type).toBe(MigrateApp);
  });

  it('still renders the server and editor apps', async () => {
    await load('/server');
    const { ServerApp } = await import('./server/ServerApp');
    expect((render.mock.calls[0][0] as { type: unknown }).type).toBe(ServerApp);
    render.mockClear();
    await load('/');
    const App = (await import('./App')).default;
    expect((render.mock.calls[0][0] as { type: unknown }).type).toBe(App);
  });
});
