// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { URL } from "node:url";
import type { Page } from "@playwright/test";

const SERVER_URL = "http://127.0.0.1:8761";
const STARTUP_TIMEOUT_MS = 30_000;

export interface TestServer {
  url: string;
  stop: () => Promise<void>;
}

export interface JsonFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface JsonFetchResult<T = any> {
  status: number;
  body: T;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function probeHealth(healthUrl: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;

    const finish = (healthy: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(healthy);
    };

    const request = httpGet(
      healthUrl,
      { timeout: Math.max(1, timeoutMs) },
      (response) => {
        const status = response.statusCode ?? 0;
        response.resume();
        finish(status >= 200 && status < 300);
      },
    );

    request.once("error", () => finish(false));
    request.once("timeout", () => {
      request.destroy();
      finish(false);
    });
  });
}

export async function startTestServer(): Promise<TestServer> {
  const home = mkdtempSync(path.join(tmpdir(), "chartlane-e2e-"));
  const repoRoot = path.resolve(__dirname, "..", "..");
  const backendDir = path.join(repoRoot, "backend");
  const databasePath = path.join(home, "server.db").replace(/\\/g, "/");
  const python = process.env.CHARTLANE_BACKEND_PYTHON || "python3";

  const child: ChildProcess = spawn(
    python,
    ["-m", "uvicorn", "chartlane.app:app", "--port", "8761"],
    {
      cwd: backendDir,
      env: {
        ...process.env,
        CHARTLANE_DEV: "1",
        CHARTLANE_HOME: home,
        CHARTLANE_DB_URL: `sqlite:///${databasePath}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let outputTail = "";
  let processError: Error | null = null;
  let exitReason: string | null = null;
  let processClosed = false;
  let notifyClosed!: () => void;

  const closedPromise = new Promise<void>((resolve) => {
    notifyClosed = resolve;
  });

  const appendOutput = (chunk: Buffer | string): void => {
    outputTail = (outputTail + chunk.toString()).slice(-8_000);
  };

  child.stdout?.on("data", appendOutput);
  child.stderr?.on("data", appendOutput);

  child.once("error", (error: Error) => {
    processError = error;
  });

  child.once(
    "exit",
    (code: number | null, signal: NodeJS.Signals | null) => {
      exitReason =
        code === null
          ? `signal ${signal ?? "unknown"}`
          : `code ${code}`;
    },
  );

  child.once(
    "close",
    (code: number | null, signal: NodeJS.Signals | null) => {
      if (exitReason === null) {
        exitReason =
          code === null
            ? `signal ${signal ?? "unknown"}`
            : `code ${code}`;
      }
      if (!processClosed) {
        processClosed = true;
        notifyClosed();
      }
    },
  );

  let stopPromise: Promise<void> | null = null;

  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;

    stopPromise = new Promise<void>((resolve) => {
      if (processClosed) {
        resolve();
        return;
      }

      let finished = false;
      let forceTimer: NodeJS.Timeout | null = null;
      let doneTimer: NodeJS.Timeout | null = null;

      const finish = (): void => {
        if (finished) return;
        finished = true;
        if (forceTimer) clearTimeout(forceTimer);
        if (doneTimer) clearTimeout(doneTimer);
        resolve();
      };

      void closedPromise.then(finish);

      forceTimer = setTimeout(() => {
        if (processClosed) return;
        try {
          child.kill("SIGKILL");
        } catch {
          // The process may already have exited.
        }
      }, 3_000);

      // Avoid hanging indefinitely if close is never emitted after a spawn error.
      doneTimer = setTimeout(finish, 5_000);

      try {
        child.kill("SIGTERM");
      } catch {
        finish();
      }
    });

    return stopPromise;
  };

  try {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    const healthUrl = `${SERVER_URL}/api/health`;

    while (Date.now() < deadline) {
      if (processError) {
        throw new Error(
          `Failed to start the test server: ${processError.message}`,
        );
      }
      if (exitReason !== null) {
        throw new Error(
          `Test server exited before becoming healthy (${exitReason})`,
        );
      }

      const remaining = deadline - Date.now();
      const healthy = await probeHealth(
        healthUrl,
        Math.min(1_000, remaining),
      );

      if (
        healthy &&
        processError === null &&
        exitReason === null &&
        !processClosed
      ) {
        return { url: SERVER_URL, stop };
      }

      const delayRemaining = deadline - Date.now();
      if (delayRemaining > 0) {
        await delay(Math.min(200, delayRemaining));
      }
    }

    throw new Error(`Timed out after 30s waiting for ${healthUrl}`);
  } catch (error) {
    await stop();
    const message = error instanceof Error ? error.message : String(error);
    const tail = outputTail.trim();
    throw new Error(
      tail ? `${message}\nServer output:\n${tail}` : message,
    );
  }
}

export function writeSalesCsv(dir: string): string {
  mkdirSync(dir, { recursive: true });

  const csvPath = path.join(dir, "sales.csv");
  const csv = [
    "Region,Product,Sales,Profit",
    "East,Widget,1200,300",
    "East,Gadget,800,160",
    "West,Widget,1500,450",
    "West,Gadget,900,180",
    "North,Widget,1100,275",
    "North,Gadget,700,140",
    "South,Widget,1300,390",
    "South,Gadget,1000,250",
    "",
  ].join("\n");

  writeFileSync(csvPath, csv, "utf8");
  return csvPath;
}

export function apiBaseFromApp(page: Page): string {
  return new URL(page.url()).origin;
}

export async function jsonFetch<T = any>(
  page: Page,
  path: string,
  init: JsonFetchInit = {},
): Promise<JsonFetchResult<T>> {
  const result = await page.evaluate(
    async ({ requestPath, requestInit }) => {
      const headers: Record<string, string> = {
        ...(requestInit.headers ?? {}),
      };
      let body: string | null = null;

      if (requestInit.body !== undefined) {
        body =
          typeof requestInit.body === "string"
            ? requestInit.body
            : JSON.stringify(requestInit.body) ?? null;

        const hasContentType = Object.keys(headers).some(
          (name) => name.toLowerCase() === "content-type",
        );
        if (!hasContentType) {
          headers["Content-Type"] = "application/json";
        }
      }

      const response = await fetch(requestPath, {
        method: requestInit.method ?? "GET",
        headers,
        body,
      });

      const text = await response.text();
      let responseBody: unknown = null;

      if (text.length > 0) {
        try {
          responseBody = JSON.parse(text) as unknown;
        } catch {
          responseBody = text;
        }
      }

      return { status: response.status, body: responseBody };
    },
    { requestPath: path, requestInit: init },
  );

  return {
    status: result.status,
    body: result.body as T,
  };
}
