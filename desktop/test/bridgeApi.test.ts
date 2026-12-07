// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  BridgeIpc,
  IpcListener,
  createBridge,
} from "../src/bridgeApi";

interface Call {
  channel: string;
  args: any[];
}

class FakeIpc implements BridgeIpc {
  readonly invocations: Call[] = [];
  readonly sent: Call[] = [];
  readonly replies = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<IpcListener>>();

  async invoke(channel: string, ...args: any[]): Promise<any> {
    this.invocations.push({ channel, args });
    return this.replies.get(channel);
  }

  send(channel: string, ...args: any[]): void {
    this.sent.push({ channel, args });
  }

  on(channel: string, listener: IpcListener): void {
    let channelListeners = this.listeners.get(channel);
    if (!channelListeners) {
      channelListeners = new Set<IpcListener>();
      this.listeners.set(channel, channelListeners);
    }
    channelListeners.add(listener);
  }

  removeListener(channel: string, listener: IpcListener): void {
    const channelListeners = this.listeners.get(channel);
    if (!channelListeners) {
      return;
    }
    channelListeners.delete(listener);
    if (channelListeners.size === 0) {
      this.listeners.delete(channel);
    }
  }

  emit(channel: string, action: unknown): void {
    const channelListeners = this.listeners.get(channel);
    if (!channelListeners) {
      return;
    }
    for (const listener of Array.from(channelListeners)) {
      listener({ sender: "fake-main" }, action);
    }
  }

  listenerCount(channel: string): number {
    return this.listeners.get(channel)?.size ?? 0;
  }
}

test("exposes desktop identity and routes file dialogs", async () => {
  const ipc = new FakeIpc();
  const bridge = createBridge(ipc, "http://127.0.0.1:43127");

  assert.equal(bridge.isDesktop, true);
  assert.equal(bridge.apiBase, "http://127.0.0.1:43127");

  ipc.replies.set("chartlane:dialog:open", "/home/user/sales.chartlane");
  ipc.replies.set("chartlane:dialog:save", null);

  assert.equal(
    await bridge.openFileDialog("workbook"),
    "/home/user/sales.chartlane",
  );
  assert.equal(
    await bridge.saveFileDialog("sales.chartlanex", "packaged-workbook"),
    null,
  );

  assert.deepEqual(ipc.invocations, [
    { channel: "chartlane:dialog:open", args: ["workbook"] },
    {
      channel: "chartlane:dialog:save",
      args: ["sales.chartlanex", "packaged-workbook"],
    },
  ]);
});

test("normalizes invalid or empty dialog results to cancellation", async () => {
  const ipc = new FakeIpc();
  const bridge = createBridge(ipc, "http://127.0.0.1:1");

  ipc.replies.set("chartlane:dialog:open", 42);
  ipc.replies.set("chartlane:dialog:save", "");

  assert.equal(await bridge.openFileDialog("workbook"), null);
  assert.equal(await bridge.saveFileDialog("untitled.chartlane", "workbook"), null);
});

test("subscribes to menu actions and removes only its own listener", () => {
  const ipc = new FakeIpc();
  const bridge = createBridge(ipc, "http://127.0.0.1:1");
  const received: string[] = [];

  const unsubscribe = bridge.onMenu((action) => received.push(action));
  assert.equal(ipc.listenerCount("chartlane:menu"), 1);

  ipc.emit("chartlane:menu", "workbook-open");
  ipc.emit("chartlane:menu", 123);
  assert.deepEqual(received, ["workbook-open"]);

  unsubscribe();
  unsubscribe();
  assert.equal(ipc.listenerCount("chartlane:menu"), 0);

  ipc.emit("chartlane:menu", "workbook-save");
  assert.deepEqual(received, ["workbook-open"]);
});

test("sends title and dirty state without waiting for a reply", () => {
  const ipc = new FakeIpc();
  const bridge = createBridge(ipc, "http://127.0.0.1:1");

  bridge.setTitle("Sales — ChartLane");
  bridge.setDirty(true);
  bridge.setDirty(false);

  assert.deepEqual(ipc.sent, [
    { channel: "chartlane:title", args: ["Sales — ChartLane"] },
    { channel: "chartlane:dirty", args: [true] },
    { channel: "chartlane:dirty", args: [false] },
  ]);
  assert.deepEqual(ipc.invocations, []);
});

test("sends application state on the state channel", () => {
  const ipc = new FakeIpc();
  const bridge = createBridge(ipc, "http://127.0.0.1:1");
  const state = {
    recent: [
      { path: "/home/user/sales.chartlane", name: "Sales" },
      { path: "/home/user/forecast.chartlane", name: "Forecast" },
    ],
    signedIn: true,
    offline: false,
  };

  bridge.setState?.(state);

  assert.deepEqual(ipc.sent, [
    { channel: "chartlane:state", args: [state] },
  ]);
  assert.deepEqual(ipc.invocations, []);
});
