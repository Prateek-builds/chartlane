// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/** Shape of `window.chartlaneDesktop` injected by the ChartLane Desktop preload script.
 * Kept in the frontend so the web build never reads files outside `frontend/`;
 * desktop/src/bridgeApi.ts declares a structurally identical interface. */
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
