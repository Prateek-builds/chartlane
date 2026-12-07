// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import * as path from "node:path";
import { BackendProcess, resolveBackendCommand } from "./backend";
import { dialogFilters } from "./dialogs";
import type { DialogKind } from "./dialogs";
import { buildMenuTemplate } from "./menu";

interface RecentEntry {
  path: string;
  name: string;
}

const backend = new BackendProcess();
const supportedOpenExtensions = new Set([
  ".chartlane",
  ".chartlanex",
  ".twb",
  ".twbx",
  ".tds",
  ".tdsx",
]);

let mainWindow: BrowserWindow | null = null;
let backendPort: number | null = null;
let rendererReady = false;
let pendingOpenPaths: string[] = [];
let recentFiles: RecentEntry[] = [];
let signedIn = false;
let workOffline = false;
let dirty = false;
let baseWindowTitle = "ChartLane Desktop";
let closePromptVisible = false;
let quitting = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  initializeMainProcess();
}

function initializeMainProcess(): void {
  registerIpcHandlers();

  backend.onExit = (code, signal) => {
    if (quitting) return;
    const reason = code === null
      ? `signal ${signal ?? "unknown"}`
      : `code ${code}`;
    console.error(`ChartLane backend exited unexpectedly (${reason}).`);
  };

  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    receiveOpenPath(filePath, process.cwd());
  });

  app.on("second-instance", (_event, argv, workingDirectory) => {
    for (const argument of argv) {
      receiveOpenPath(argument, workingDirectory || process.cwd());
    }

    const win = mainWindow;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    } else {
      ensureMainWindow();
    }
  });

  app.on("activate", () => {
    ensureMainWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", () => {
    quitting = true;
  });

  app.on("will-quit", () => {
    backend.stop();
  });

  for (const argument of process.argv) {
    receiveOpenPath(argument, process.cwd());
  }

  void app.whenReady().then(startApplication).catch(handleStartupError);
}

async function startApplication(): Promise<void> {
  const command = resolveBackendCommand(
    process.env,
    app.isPackaged,
    process.resourcesPath,
  );
  if (!app.isPackaged) {
    const backendDir = path.resolve(app.getAppPath(), "..", "backend");
    process.env.PYTHONPATH = [backendDir, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  }
  const home = path.join(app.getPath("userData"), "chartlane-home");
  const staticDir = app.isPackaged
    ? path.join(process.resourcesPath, "web")
    : path.resolve(app.getAppPath(), "..", "frontend", "dist");

  const { port } = await backend.start({
    pythonOrExe: command.pythonOrExe,
    args: command.args,
    home,
    staticDir,
  });

  backendPort = port;
  rebuildMenu();
  await createMainWindow(port);
  checkForUpdates();
}

async function createMainWindow(port: number): Promise<void> {
  if (mainWindow && !mainWindow.isDestroyed()) return;

  const origin = `http://127.0.0.1:${port}`;
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    title: "ChartLane Desktop",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--chartlane-api=${origin}`],
    },
  });

  mainWindow = win;
  rendererReady = false;
  dirty = false;
  closePromptVisible = false;
  baseWindowTitle = "ChartLane Desktop";

  win.webContents.on("did-finish-load", () => {
    if (mainWindow !== win || win.isDestroyed()) return;
    rendererReady = true;
    flushPendingOpenPaths();
  });

  win.on("close", (event) => {
    if (!dirty) return;
    event.preventDefault();
    void promptForClose(win);
  });

  win.once("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
      rendererReady = false;
      dirty = false;
      closePromptVisible = false;
      baseWindowTitle = "ChartLane Desktop";
    }
  });

  await win.loadURL(`${origin}/`);
}

function ensureMainWindow(): void {
  if (!app.isReady() || backendPort === null) return;
  if (mainWindow && !mainWindow.isDestroyed()) return;

  void createMainWindow(backendPort).catch((error: unknown) => {
    console.error("Unable to recreate the ChartLane Desktop window:", error);
  });
}

function rebuildMenu(): void {
  const template = buildMenuTemplate(sendMenuAction, process.platform, {
    recent: recentFiles,
    signedIn,
  });

  const dataMenu = template.find((item) => item.label === "Data");
  if (dataMenu && Array.isArray(dataMenu.submenu)) {
    const offlineItem = dataMenu.submenu.find(
      (item) => item.label === "Work Offline",
    );
    if (offlineItem) {
      offlineItem.checked = workOffline;
    }
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function sendMenuAction(action: string): void {
  const win = mainWindow;
  if (win && !win.isDestroyed()) {
    win.webContents.send("chartlane:menu", action);
  }
}

function registerIpcHandlers(): void {
  ipcMain.on("chartlane:state", (_event, value: unknown) => {
    updateDesktopState(value);
  });

  ipcMain.handle(
    "chartlane:dialog:open",
    async (_event, rawKind: unknown): Promise<string | null> => {
      const kind = normalizeDialogKind(rawKind);
      const parent = mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : null;
      const result = parent
        ? await dialog.showOpenDialog(parent, {
            properties: ["openFile"],
            filters: dialogFilters(kind),
          })
        : await dialog.showOpenDialog({
            properties: ["openFile"],
            filters: dialogFilters(kind),
          });

      if (result.canceled) return null;
      return result.filePaths[0] ?? null;
    },
  );

  ipcMain.handle(
    "chartlane:dialog:save",
    async (
      _event,
      rawDefaultName: unknown,
      rawKind: unknown,
    ): Promise<string | null> => {
      const kind = normalizeDialogKind(rawKind);
      const extension = kind === "chartlanex" ? "chartlanex" : "chartlane";
      const defaultPath =
        typeof rawDefaultName === "string" &&
        rawDefaultName.trim().length > 0
          ? rawDefaultName
          : `Untitled.${extension}`;
      const parent = mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : null;
      const result = parent
        ? await dialog.showSaveDialog(parent, {
            defaultPath,
            filters: dialogFilters(kind),
          })
        : await dialog.showSaveDialog({
            defaultPath,
            filters: dialogFilters(kind),
          });

      return result.canceled ? null : result.filePath ?? null;
    },
  );

  ipcMain.on("chartlane:title", (_event, value: unknown) => {
    const name = typeof value === "string" ? value.trim() : "";
    baseWindowTitle = name.length > 0
      ? `${name} - ChartLane Desktop`
      : "ChartLane Desktop";
    applyWindowTitle();
  });

  ipcMain.on("chartlane:dirty", (_event, value: unknown) => {
    dirty = value === true;
    applyWindowTitle();
  });
}

function updateDesktopState(value: unknown): void {
  if (typeof value !== "object" || value === null) return;

  const state = value as {
    recent?: unknown;
    signedIn?: unknown;
    offline?: unknown;
  };

  if (Array.isArray(state.recent)) {
    const nextRecent: RecentEntry[] = [];
    for (const item of state.recent) {
      if (typeof item !== "object" || item === null) continue;
      const entry = item as { path?: unknown; name?: unknown };
      if (typeof entry.path !== "string" || entry.path.length === 0) {
        continue;
      }
      const name =
        typeof entry.name === "string" && entry.name.length > 0
          ? entry.name
          : path.basename(entry.path);
      nextRecent.push({ path: entry.path, name });
    }
    recentFiles = nextRecent.slice(0, 15);
  }

  if (typeof state.signedIn === "boolean") {
    signedIn = state.signedIn;
  }
  if (typeof state.offline === "boolean") {
    workOffline = state.offline;
  }

  rebuildMenu();
}

function normalizeDialogKind(value: unknown): DialogKind {
  if (
    value === "chartlane" ||
    value === "tableau" ||
    value === "data" ||
    value === "chartlanex"
  ) {
    return value;
  }
  return "chartlane";
}

function applyWindowTitle(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;

  if (process.platform === "darwin") {
    win.setDocumentEdited(dirty);
    win.setTitle(baseWindowTitle);
  } else {
    win.setTitle(dirty ? `${baseWindowTitle} *` : baseWindowTitle);
  }
}

async function promptForClose(win: BrowserWindow): Promise<void> {
  if (closePromptVisible || win.isDestroyed()) return;
  closePromptVisible = true;

  try {
    const result = await dialog.showMessageBox(win, {
      type: "warning",
      title: "Unsaved Changes",
      message: "Save changes before closing?",
      detail: "Your workbook has unsaved changes.",
      buttons: ["Save", "Discard", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });

    if (win.isDestroyed()) return;

    if (result.response === 0) {
      quitting = false;
      win.webContents.send("chartlane:menu", "file:save");
    } else if (result.response === 1) {
      dirty = false;
      if (process.platform === "darwin") {
        win.setDocumentEdited(false);
      }
      win.close();
    } else {
      quitting = false;
    }
  } catch (error) {
    quitting = false;
    console.error("Unable to show the unsaved-changes dialog:", error);
  } finally {
    closePromptVisible = false;
  }
}

function showAboutDialog(): void {
  const options = {
    type: "info" as const,
    title: "About ChartLane",
    message: "ChartLane Desktop",
    detail: `Version ${app.getVersion()}`,
    buttons: ["OK"],
  };
  const win = mainWindow;
  const result = win && !win.isDestroyed()
    ? dialog.showMessageBox(win, options)
    : dialog.showMessageBox(options);

  void result.catch((error: unknown) => {
    console.error("Unable to show the About dialog:", error);
  });
}

function receiveOpenPath(filePath: string, baseDirectory: string): void {
  const normalized = normalizeOpenPath(filePath, baseDirectory);
  if (!normalized) return;

  const win = mainWindow;
  if (win && !win.isDestroyed() && rendererReady) {
    win.webContents.send("chartlane:menu", `file:open-path:${normalized}`);
    return;
  }

  if (!pendingOpenPaths.includes(normalized)) {
    pendingOpenPaths.push(normalized);
  }

  if (!mainWindow && backendPort !== null && app.isReady()) {
    ensureMainWindow();
  }
}

function normalizeOpenPath(
  filePath: string,
  baseDirectory: string,
): string | null {
  if (!filePath || filePath.startsWith("--")) return null;
  if (
    !supportedOpenExtensions.has(path.extname(filePath).toLowerCase())
  ) {
    return null;
  }

  return path.isAbsolute(filePath)
    ? path.normalize(filePath)
    : path.resolve(baseDirectory || process.cwd(), filePath);
}

function flushPendingOpenPaths(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed() || !rendererReady) return;

  const paths = pendingOpenPaths;
  pendingOpenPaths = [];
  for (const filePath of paths) {
    win.webContents.send("chartlane:menu", `file:open-path:${filePath}`);
  }
}

function handleStartupError(error: unknown): void {
  console.error("Unable to start ChartLane Desktop:", error);
  quitting = true;
  backend.stop();

  const message = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox(
    "ChartLane Desktop could not start",
    `The local backend could not be started.\n\n${message}`,
  );
  app.quit();
}

function checkForUpdates(): void {
  console.log("Automatic update checks are not enabled in this build.");
}
