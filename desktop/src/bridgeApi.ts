// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type IpcListener = (event: any, ...args: any[]) => void;

export interface BridgeIpc {
  invoke(channel: string, ...args: any[]): Promise<any>;
  send(channel: string, ...args: any[]): void;
  on(channel: string, listener: IpcListener): void;
  removeListener(channel: string, listener: IpcListener): void;
}

export interface ChartLaneDesktopBridge {
  readonly isDesktop: true;
  readonly apiBase: string;
  onMenu(callback: (action: string) => void): () => void;
  openFileDialog(kind: string): Promise<string | null>;
  saveFileDialog(defaultName: string, kind: string): Promise<string | null>;
  setTitle(title: string): void;
  setDirty(dirty: boolean): void;
  setState?(state: {
    recent: { path: string; name: string }[];
    signedIn: boolean;
    offline: boolean;
  }): void;
}

const MENU_CHANNEL = "chartlane:menu";
const OPEN_CHANNEL = "chartlane:dialog:open";
const SAVE_CHANNEL = "chartlane:dialog:save";
const TITLE_CHANNEL = "chartlane:title";
const DIRTY_CHANNEL = "chartlane:dirty";
const STATE_CHANNEL = "chartlane:state";

function selectedPath(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function createBridge(
  ipc: BridgeIpc,
  apiBase: string,
): ChartLaneDesktopBridge {
  return {
    isDesktop: true,
    apiBase,

    onMenu(callback: (action: string) => void): () => void {
      const listener = (_event: unknown, action: unknown): void => {
        if (typeof action === "string") {
          callback(action);
        }
      };

      ipc.on(MENU_CHANNEL, listener);
      let subscribed = true;

      return () => {
        if (subscribed) {
          subscribed = false;
          ipc.removeListener(MENU_CHANNEL, listener);
        }
      };
    },

    async openFileDialog(kind: string): Promise<string | null> {
      const result: unknown = await ipc.invoke(OPEN_CHANNEL, kind);
      return selectedPath(result);
    },

    async saveFileDialog(
      defaultName: string,
      kind: string,
    ): Promise<string | null> {
      const result: unknown = await ipc.invoke(
        SAVE_CHANNEL,
        defaultName,
        kind,
      );
      return selectedPath(result);
    },

    setTitle(title: string): void {
      ipc.send(TITLE_CHANNEL, title);
    },

    setDirty(dirty: boolean): void {
      ipc.send(DIRTY_CHANNEL, dirty);
    },

    setState(state: {
      recent: { path: string; name: string }[];
      signedIn: boolean;
      offline: boolean;
    }): void {
      ipc.send(STATE_CHANNEL, state);
    },
  };
}
