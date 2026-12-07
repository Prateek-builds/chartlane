// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { _electron, expect, test } from "@playwright/test";
import type { ElectronApplication } from "@playwright/test";
import { jsonFetch, startTestServer, writeSalesCsv } from "./helpers";
import type { TestServer } from "./helpers";

let app: ElectronApplication | undefined;
let server: TestServer | undefined;

function expectSuccess(result: { status: number; body: unknown }): void {
  expect(result.status, `Request failed: ${JSON.stringify(result.body)}`).toBeGreaterThanOrEqual(200);
  expect(result.status).toBeLessThan(300);
}

test.afterAll(async () => {
  try {
    if (app) await app.close();
  } finally {
    if (server) await server.stop();
  }
});

test("desktop workbook save, open, and publish smoke test", async () => {
  test.setTimeout(120_000);
  test.skip(
    !process.env.CHARTLANE_BACKEND_PYTHON,
    "CHARTLANE_BACKEND_PYTHON must point to the backend Python interpreter",
  );

  const desktopDir = path.resolve(__dirname, "..");
  const repoRoot = path.resolve(__dirname, "..", "..");
  const home = mkdtempSync(path.join(tmpdir(), "chartlane-desktop-e2e-"));
  server = await startTestServer();
  const csvPath = writeSalesCsv(home);

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env.CHARTLANE_HOME = home;

  app = await _electron.launch({ args: ["."], cwd: desktopDir, env });
  const page = await app.firstWindow();

  await expect
    .poll(
      async () => {
        try {
          const status = await jsonFetch(page, "/api/desktop/status");
          return status.status >= 200 && status.status < 300;
        } catch {
          return false;
        }
      },
      { timeout: 60_000, intervals: [250, 500, 1_000] },
    )
    .toBe(true);

  const upload = await page.evaluate(async (csv: string) => {
    const form = new FormData();
    form.append("file", new Blob([csv], { type: "text/csv" }), "sales.csv");
    const response = await fetch("/api/datasources/upload", {
      method: "POST",
      body: form,
    });
    return { status: response.status, body: await response.json() };
  }, readFileSync(csvPath, "utf8"));
  expectSuccess(upload);

  const datasourceId = (upload.body.id ??
    upload.body.datasourceId ?? upload.body.datasource?.id) as string;
  expect(datasourceId).toBeTruthy();

  const workbook = JSON.parse(
    readFileSync(path.join(repoRoot, "demo", "workbooks", "sample.json"), "utf8"),
  );
  workbook.datasources = workbook.datasources.map(
    (source: Record<string, unknown>) => ({ ...source, id: datasourceId }),
  );
  for (const sheet of Object.values(workbook.sheets) as Array<{ datasource: string }>) {
    sheet.datasource = datasourceId;
  }
  for (const calc of workbook.calcs ?? []) {
    calc.datasource = datasourceId;
  }

  expectSuccess(await jsonFetch(page, "/api/workbooks/e2e", {
    method: "PUT",
    body: workbook,
  }));

  const workbookPath = path.join(home, "e2e.chartlane");
  expectSuccess(await jsonFetch(page, "/api/desktop/workbook/save", {
    method: "POST",
    body: { path: workbookPath, workbook },
  }));

  const opened = await jsonFetch(page, "/api/desktop/workbook/open", {
    method: "POST",
    body: { path: workbookPath },
  });
  expectSuccess(opened);
  expect(opened.body.workbook.name).toBe(workbook.name);

  const recents = await jsonFetch(page, "/api/desktop/recents");
  expectSuccess(recents);
  const recentItems = Array.isArray(recents.body)
    ? recents.body
    : recents.body.recents;
  expect(recentItems.some(
    (recent: { path: string }) => recent.path.endsWith("e2e.chartlane"),
  )).toBe(true);

  const signinRes = await fetch(`${server.url}/api/server/auth/signin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ChartLane-Client": "web" },
    body: JSON.stringify({ username: "admin", password: "admin", site: "default" }),
  });
  const cookie = (signinRes.headers.get("set-cookie") ?? "").split(";")[0];
  await fetch(`${server.url}/api/server/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ChartLane-Client": "web", Cookie: cookie },
    body: JSON.stringify({ name: "E2E Project" }),
  });

  expectSuccess(await jsonFetch(page, "/api/desktop/server/signin", {
    method: "POST",
    body: { url: server.url, user: "admin", password: "admin" },
  }));

  const projects = await jsonFetch(page, "/api/desktop/server/projects");
  expectSuccess(projects);
  const projectItems = Array.isArray(projects.body)
    ? projects.body
    : projects.body.projects ?? projects.body.items;
  expect(projectItems.length).toBeGreaterThan(0);

  const published = await jsonFetch(page, "/api/desktop/server/publish", {
    method: "POST",
    body: {
      kind: "workbooks",
      projectId: projectItems[0].id,
      name: "e2e",
      workbook,
      overwrite: true,
      extractMode: "live",
      embedCredentials: false,
    },
  });
  expectSuccess(published);

  const packagedPath = path.join(home, "e2e.chartlanex");
  const packaged = await jsonFetch(page, "/api/desktop/workbook/save-packaged", {
    method: "POST",
    body: { path: packagedPath, workbook },
  });
  expectSuccess(packaged);
  expect(packaged.body.extractCount).toBeGreaterThanOrEqual(0);
  const reopened = await jsonFetch(page, "/api/desktop/workbook/open", {
    method: "POST",
    body: { path: packagedPath },
  });
  expectSuccess(reopened);
  expect(reopened.body.kind).toBe("chartlanex");

  expectSuccess(await jsonFetch(page, "/api/desktop/extract/list"));
  const about = await jsonFetch(page, "/api/desktop/about");
  expectSuccess(about);
  expect(about.body.name).toBe("ChartLane Desktop");
  expectSuccess(await jsonFetch(page, "/api/desktop/preferences"));

  const shotsDir = path.join(__dirname, "shots");
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: path.join(shotsDir, "smoke.png"), fullPage: true });
});
