// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { contextBridge, ipcRenderer } from "electron";
import { createBridge } from "./bridgeApi";

function resolveApiBase(): string {
  const fromUrl = new URLSearchParams(window.location.search).get("apiBase");
  if (fromUrl) {
    return fromUrl;
  }

  const fromEnvironment = process.env.CHARTLANE_API_BASE;
  if (fromEnvironment) {
    return fromEnvironment;
  }

  // Production windows are loaded from the sidecar, so their origin is the API.
  return window.location.origin;
}

contextBridge.exposeInMainWorld(
  "chartlaneDesktop",
  createBridge(ipcRenderer, resolveApiBase()),
);
