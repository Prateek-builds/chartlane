// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createViz } from "./index";

const EMBED_SRC =
  "https://chartlane.example/server#/embed/workbook-1/view-1";

interface SummaryData {
  columns: Array<{ name: string }>;
  data: unknown[][];
}

type VizElement = HTMLElement & {
  getSummaryDataAsync(): Promise<SummaryData>;
  setToken(token: string): void;
};

interface WireRequest {
  chartlane: number;
  id: string | number;
  method: string;
  args: unknown[];
}

interface FrameHarness {
  viz: VizElement;
  iframe: HTMLIFrameElement;
  src: string;
  origin: string;
  source: Window;
  postMessage: ReturnType<typeof vi.fn>;
}

function stubFrame(viz: VizElement): FrameHarness {
  const iframe = viz.querySelector("iframe");
  if (!iframe) {
    throw new Error("The chartlane-viz element did not create an iframe");
  }

  const src = iframe.getAttribute("src");
  if (!src) {
    throw new Error("The embedded iframe does not have a src");
  }

  const postMessage = vi.fn();
  const source = { postMessage } as unknown as Window;
  Object.defineProperty(iframe, "contentWindow", {
    configurable: true,
    value: source,
  });

  return {
    viz,
    iframe,
    src,
    origin: new URL(src, window.location.href).origin,
    source,
    postMessage,
  };
}

function mountViz(attributes: Record<string, string> = {}): FrameHarness {
  const viz = document.createElement("chartlane-viz") as VizElement;
  for (const [name, value] of Object.entries({
    src: EMBED_SRC,
    ...attributes,
  })) {
    viz.setAttribute(name, value);
  }
  document.body.appendChild(viz);
  return stubFrame(viz);
}

function sendMessage(
  harness: FrameHarness,
  data: unknown,
  origin = harness.origin,
  source: unknown = harness.source,
): void {
  const event = new MessageEvent("message", { data, origin });
  Object.defineProperty(event, "source", {
    configurable: true,
    value: source,
  });
  window.dispatchEvent(event);
}

function sendReady(harness: FrameHarness): void {
  sendMessage(harness, { chartlane: 1, event: "ready" });
}

function postedRequests(harness: FrameHarness): WireRequest[] {
  return harness.postMessage.mock.calls.map(
    (call) => call[0] as WireRequest,
  );
}

function embedQuery(src: string): URLSearchParams {
  const url = new URL(src, window.location.href);
  const questionMark = url.hash.indexOf("?");
  if (questionMark >= 0) {
    return new URLSearchParams(url.hash.slice(questionMark + 1));
  }
  return new URLSearchParams(url.search);
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ChartLane embed library", () => {
  it("exposes window.ChartLaneEmbed and createViz builds the iframe src", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const globalApi = (
      window as unknown as {
        ChartLaneEmbed?: { createViz?: typeof createViz };
      }
    ).ChartLaneEmbed;
    expect(globalApi).toBeDefined();
    expect(globalApi?.createViz).toBe(createViz);

    const viz = createViz(host, {
      src:
        "https://chartlane.example/server#/embed/workbook-1/view-1?Region=West",
      toolbar: "bottom",
      hideTabs: true,
      device: "phone",
    }) as unknown as VizElement;

    expect(viz.tagName.toLowerCase()).toBe("chartlane-viz");
    expect(host.querySelector("chartlane-viz")).toBe(viz);

    const harness = stubFrame(viz);
    const params = embedQuery(harness.src);
    expect(params.get("Region")).toBe("West");
    expect(params.get(":toolbar")).toBe("bottom");
    expect(params.get(":tabs")).toBe("no");
    expect(params.get(":device")).toBe("phone");
  });

  it("ignores handshake and response messages from the wrong origin or source", async () => {
    const harness = mountViz();
    const pending = harness.viz.getSummaryDataAsync();

    sendMessage(
      harness,
      { chartlane: 1, event: "ready" },
      "https://attacker.example",
    );
    sendMessage(
      harness,
      { chartlane: 1, event: "ready" },
      harness.origin,
      window,
    );
    expect(harness.postMessage).not.toHaveBeenCalled();

    sendReady(harness);
    expect(harness.postMessage).toHaveBeenCalledTimes(1);
    const request = postedRequests(harness)[0];

    sendMessage(
      harness,
      {
        chartlane: 1,
        id: request.id,
        result: { columns: [], data: [["wrong origin"]] },
      },
      "https://attacker.example",
    );
    sendMessage(
      harness,
      {
        chartlane: 1,
        id: request.id,
        result: { columns: [], data: [["wrong source"]] },
      },
      harness.origin,
      window,
    );

    const expected: SummaryData = {
      columns: [{ name: "Region" }],
      data: [["West"]],
    };
    sendMessage(harness, {
      chartlane: 1,
      id: request.id,
      result: expected,
    });

    await expect(pending).resolves.toEqual(expected);
  });

  it("correlates requests with responses and rejects frame errors", async () => {
    const harness = mountViz();
    sendReady(harness);

    const pending = harness.viz.getSummaryDataAsync();
    expect(harness.postMessage).toHaveBeenCalledTimes(1);

    const request = postedRequests(harness)[0];
    expect(request).toMatchObject({ chartlane: 1, args: [] });
    expect(request.id).toBeDefined();
    expect(request.method).toContain("getSummaryData");
    expect(harness.postMessage.mock.calls[0][1]).toBe(harness.origin);

    const summary: SummaryData = {
      columns: [{ name: "Sales" }],
      data: [[42]],
    };
    sendMessage(harness, {
      chartlane: 1,
      id: request.id,
      result: summary,
    });
    await expect(pending).resolves.toEqual(summary);

    const failed = harness.viz.getSummaryDataAsync();
    const failureAssertion = expect(failed).rejects.toThrow("frame failure");
    const errorRequest = postedRequests(harness)[1];
    expect(errorRequest.id).not.toBe(request.id);

    sendMessage(harness, {
      chartlane: 1,
      id: errorRequest.id,
      error: "frame failure",
    });
    await failureAssertion;
  });

  it("rejects a pending request when its timeout expires", async () => {
    vi.useFakeTimers();
    const harness = mountViz();
    sendReady(harness);

    const pending = harness.viz.getSummaryDataAsync();
    const rejection = expect(pending).rejects.toThrow(/timed out|timeout/i);

    await vi.runAllTimersAsync();
    await rejection;
    expect(harness.postMessage).toHaveBeenCalledTimes(1);
  });

  it("queues requests until the frame announces ready", async () => {
    const harness = mountViz();
    const queued = harness.viz.getSummaryDataAsync();

    expect(harness.postMessage).not.toHaveBeenCalled();
    sendReady(harness);
    expect(harness.postMessage).toHaveBeenCalledTimes(1);

    const request = postedRequests(harness)[0];
    const summary: SummaryData = {
      columns: [{ name: "Category" }],
      data: [["Furniture"]],
    };
    sendMessage(harness, {
      chartlane: 1,
      id: request.id,
      result: summary,
    });

    await expect(queued).resolves.toEqual(summary);
  });

  it("dispatches frame events as CustomEvents after validating the sender", () => {
    const harness = mountViz();
    sendReady(harness);

    const filterChanged = vi.fn();
    const firstInteractive = vi.fn();
    harness.viz.addEventListener("filterchanged", filterChanged);
    harness.viz.addEventListener("firstinteractive", firstInteractive);

    const detail = { field: "Region", values: ["West"] };
    sendMessage(
      harness,
      { chartlane: 1, event: "filterchanged", data: detail },
      "https://attacker.example",
    );
    sendMessage(
      harness,
      { chartlane: 1, event: "filterchanged", data: detail },
      harness.origin,
      window,
    );
    expect(filterChanged).not.toHaveBeenCalled();

    sendMessage(harness, {
      chartlane: 1,
      event: "filterchanged",
      data: detail,
    });
    expect(filterChanged).toHaveBeenCalledTimes(1);

    const event = filterChanged.mock.calls[0][0] as CustomEvent;
    expect(event).toBeInstanceOf(CustomEvent);
    expect(event.type).toBe("filterchanged");
    expect(event.detail).toEqual(detail);

    sendMessage(harness, { chartlane: 1, event: "firstinteractive" });
    expect(firstInteractive).toHaveBeenCalledTimes(1);
    expect(firstInteractive.mock.calls[0][0]).toBeInstanceOf(CustomEvent);
  });

  it("authenticates both attribute tokens and tokens passed to setToken", () => {
    const harness = mountViz({ token: "attribute-token" });
    expect(harness.src).not.toContain("attribute-token");
    expect(harness.postMessage).not.toHaveBeenCalled();

    sendReady(harness);
    const initialRequests = postedRequests(harness);
    expect(initialRequests).toHaveLength(1);
    expect(initialRequests[0]).toMatchObject({
      chartlane: 1,
      method: "authenticate",
      args: ["attribute-token"],
    });
    expect(initialRequests[0].id).toBeDefined();

    sendMessage(harness, {
      chartlane: 1,
      id: initialRequests[0].id,
      result: null,
    });

    harness.postMessage.mockClear();
    harness.viz.setToken("replacement-token");

    const replacementRequests = postedRequests(harness);
    expect(replacementRequests).toHaveLength(1);
    expect(replacementRequests[0]).toMatchObject({
      chartlane: 1,
      method: "authenticate",
      args: ["replacement-token"],
    });
    expect(harness.postMessage.mock.calls[0][1]).toBe(harness.origin);

    sendMessage(harness, {
      chartlane: 1,
      id: replacementRequests[0].id,
      result: null,
    });
  });
});
