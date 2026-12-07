// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { BackendProcess, resolveBackendCommand } from "../src/backend";
import type { BackendStartOptions } from "../src/backend";

class QuickBackend extends BackendProcess {
  protected override readyTimeoutMs = 30;
  protected override sigkillDelayMs = 30;
}

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly signals: string[] = [];
  private exited = false;

  constructor(private readonly exitOnTerm: boolean) {
    super();
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    if (this.exited) return false;
    this.signals.push(signal);
    if (signal === "SIGTERM" && this.exitOnTerm) {
      this.finish(null, "SIGTERM");
    }
    return true;
  }

  finish(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exited) return;
    this.exited = true;
    this.emit("exit", code, signal);
    this.emit("close", code, signal);
  }
}

interface SpawnCall {
  command: string;
  args: string[];
  options: unknown;
}

function harness(backend: BackendProcess, exitOnTerm = false) {
  const child = new FakeChild(exitOnTerm);
  const calls: SpawnCall[] = [];
  const fakeSpawn = ((
    command: string,
    args: readonly string[],
    options: unknown,
  ) => {
    calls.push({ command, args: [...args], options });
    return child as unknown as ChildProcess;
  }) as unknown as typeof spawn;
  return { backend, child, calls, fakeSpawn };
}

function start(
  h: ReturnType<typeof harness>,
  staticDir?: string,
): Promise<{ port: number }> {
  const options: BackendStartOptions = {
    pythonOrExe: "python3",
    args: ["-m", "chartlane.desktop.main"],
    home: "/tmp/chartlane-home",
    spawn: h.fakeSpawn,
  };
  if (staticDir !== undefined) options.staticDir = staticDir;
  return h.backend.start(options);
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

test("resolveBackendCommand resolves development and packaged commands", () => {
  assert.deepEqual(resolveBackendCommand({}, false, "/unused"), {
    pythonOrExe: "python3",
    args: ["-m", "chartlane.desktop.main"],
  });
  assert.deepEqual(
    resolveBackendCommand(
      { CHARTLANE_BACKEND_PYTHON: "/opt/python" },
      false,
      "/unused",
    ),
    {
      pythonOrExe: "/opt/python",
      args: ["-m", "chartlane.desktop.main"],
    },
  );

  const executable = process.platform === "win32"
    ? "chartlane-backend.exe"
    : "chartlane-backend";
  assert.deepEqual(resolveBackendCommand({}, true, "/res"), {
    pythonOrExe: path.join("/res", "backend", executable),
    args: [],
  });
});

test("start passes sidecar arguments and parses a split ready line", async () => {
  const h = harness(new BackendProcess());
  const pending = start(h, "/tmp/web");

  h.child.stdout.write("boot log\nCHARTLANE_READY {\"port\": 4");
  h.child.stdout.write("321}\r\n");
  assert.deepEqual(await pending, { port: 4321 });

  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].command, "python3");
  assert.deepEqual(h.calls[0].args, [
    "-m",
    "chartlane.desktop.main",
    "--port",
    "0",
    "--home",
    "/tmp/chartlane-home",
    "--static",
    "/tmp/web",
  ]);
  assert.deepEqual(h.calls[0].options, {
    stdio: ["pipe", "pipe", "pipe"],
  });

  let observed: [number | null, NodeJS.Signals | null] | undefined;
  h.backend.onExit = (code, signal) => {
    observed = [code, signal];
  };
  h.child.finish(0);
  assert.deepEqual(observed, [0, null]);
});

test("early exit rejects with the exit status and stderr tail", async () => {
  const h = harness(new BackendProcess());
  const pending = start(h);
  h.child.stderr.write("earlier output\n");
  h.child.stderr.write("traceback: backend boom\n");
  h.child.finish(7);

  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /code 7/);
    assert.match(error.message, /traceback: backend boom/);
    return true;
  });
});

test("startup timeout rejects and terminates the child", async () => {
  const h = harness(new QuickBackend());
  await assert.rejects(start(h), /timed out/);
  assert.deepEqual(h.child.signals, ["SIGTERM"]);
  h.child.finish(null, "SIGTERM");
});

test("stop escalates to SIGKILL when SIGTERM does not end the child", async () => {
  const h = harness(new QuickBackend());
  const pending = start(h);
  h.child.stdout.write("CHARTLANE_READY {\"port\": 9000}\n");
  await pending;

  h.backend.stop();
  assert.deepEqual(h.child.signals, ["SIGTERM"]);
  await delay(60);
  assert.deepEqual(h.child.signals, ["SIGTERM", "SIGKILL"]);
  h.child.finish(null, "SIGKILL");
});

test("a SIGTERM exit cancels the SIGKILL escalation", async () => {
  const h = harness(new QuickBackend(), true);
  const pending = start(h);
  h.child.stdout.write("CHARTLANE_READY {\"port\": 9001}\n");
  await pending;

  h.backend.stop();
  await delay(60);
  assert.deepEqual(h.child.signals, ["SIGTERM"]);
});
