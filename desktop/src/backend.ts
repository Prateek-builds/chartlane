// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import * as path from "node:path";

export interface BackendCommand {
  pythonOrExe: string;
  args: string[];
}

export interface BackendStartOptions {
  pythonOrExe: string;
  args: string[];
  home: string;
  staticDir?: string;
  spawn?: typeof spawn;
}

export function resolveBackendCommand(
  env: NodeJS.ProcessEnv,
  isPackaged: boolean,
  resourcesPath: string,
): BackendCommand {
  if (isPackaged) {
    const executable = process.platform === "win32" ? "chartlane-backend.exe" : "chartlane-backend";
    return {
      pythonOrExe: path.join(resourcesPath, "backend", executable),
      args: [],
    };
  }
  return {
    pythonOrExe: env.CHARTLANE_BACKEND_PYTHON || "python3",
    args: ["-m", "chartlane.desktop.main"],
  };
}

export class BackendProcess {
  onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;

  protected readyTimeoutMs = 20_000;
  protected sigkillDelayMs = 3_000;

  private child: ChildProcess | null = null;
  private killTimer: NodeJS.Timeout | null = null;
  private stopRequested = false;

  start(opts: BackendStartOptions): Promise<{ port: number }> {
    if (this.child) {
      return Promise.reject(new Error("Backend process is already running"));
    }

    const args = [...opts.args, "--port", "0", "--home", opts.home];
    if (opts.staticDir !== undefined) {
      args.push("--static", opts.staticDir);
    }

    const launch = opts.spawn ?? spawn;
    let child: ChildProcess;
    try {
      // A piped stdin remains open while Electron is alive, allowing the sidecar
      // to use stdin EOF as an additional shutdown signal.
      child = launch(opts.pythonOrExe, args, {
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      return Promise.reject(error);
    }

    this.child = child;
    this.stopRequested = false;

    return new Promise((resolve, reject) => {
      let stdoutBuffer = "";
      let stderrTail = "";
      let settled = false;
      let exited = false;
      let readyTimer: NodeJS.Timeout | null = null;

      const withStderr = (message: string): Error => {
        const tail = stderrTail.trim();
        return new Error(tail ? `${message}\nstderr:\n${tail}` : message);
      };

      const clearReadyTimer = (): void => {
        if (readyTimer) {
          clearTimeout(readyTimer);
          readyTimer = null;
        }
      };

      const fail = (message: string, terminate: boolean): void => {
        if (settled || exited) return;
        settled = true;
        clearReadyTimer();
        reject(withStderr(message));
        if (terminate) this.stop();
      };

      const consumeLine = (line: string): void => {
        if (settled || exited) return;
        const match = /^CHARTLANE_READY[ \t]+(.+)$/.exec(line);
        if (!match) return;
        try {
          const payload = JSON.parse(match[1]) as { port?: unknown };
          const port = payload.port;
          if (
            typeof port !== "number" ||
            !Number.isInteger(port) ||
            port < 1 ||
            port > 65_535
          ) {
            throw new Error("invalid port");
          }
          settled = true;
          clearReadyTimer();
          resolve({ port });
        } catch {
          fail(`Invalid CHARTLANE_READY line: ${line}`, true);
        }
      };

      const handleExit = (
        code: number | null,
        signal: NodeJS.Signals | null,
      ): void => {
        if (exited) return;
        exited = true;
        clearReadyTimer();

        if (this.child === child) {
          this.child = null;
          this.stopRequested = false;
          if (this.killTimer) {
            clearTimeout(this.killTimer);
            this.killTimer = null;
          }
        }

        if (!settled) {
          settled = true;
          const reason = code === null
            ? `signal ${signal ?? "unknown"}`
            : `code ${code}`;
          reject(withStderr(`Backend exited before ready (${reason})`));
        }
        this.onExit?.(code, signal);
      };

      readyTimer = setTimeout(() => {
        fail("Backend startup timed out waiting for CHARTLANE_READY", true);
      }, this.readyTimeoutMs);

      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdoutBuffer += chunk.toString();
        let newline = stdoutBuffer.indexOf("\n");
        while (newline !== -1) {
          const line = stdoutBuffer.slice(0, newline).replace(/\r$/, "");
          stdoutBuffer = stdoutBuffer.slice(newline + 1);
          consumeLine(line);
          newline = stdoutBuffer.indexOf("\n");
        }
      });

      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-4_000);
      });

      child.once("error", (error: Error) => {
        fail(`Backend process error: ${error.message}`, true);
      });
      child.once("exit", handleExit);
      // close is a fallback for spawn failures, where exit is not guaranteed.
      child.once("close", handleExit);
    });
  }

  stop(): void {
    const child = this.child;
    if (!child || this.stopRequested) return;
    this.stopRequested = true;

    try {
      child.kill("SIGTERM");
    } catch {
      // The process may already have disappeared; exit/close performs cleanup.
    }
    if (this.child !== child) return;

    this.killTimer = setTimeout(() => {
      this.killTimer = null;
      if (this.child !== child) return;
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore a race with normal process termination.
      }
    }, this.sigkillDelayMs);
  }
}
