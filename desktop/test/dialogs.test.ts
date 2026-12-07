// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import assert from "node:assert/strict";
import { test } from "node:test";
import { dialogFilters } from "../src/dialogs";
import type { DialogKind } from "../src/dialogs";

test("ChartLane dialogs accept native and packaged workbooks", () => {
  assert.deepStrictEqual(dialogFilters("chartlane"), [
    {
      name: "ChartLane Workbooks",
      extensions: ["chartlane", "chartlanex"],
    },
    { name: "All Files", extensions: ["*"] },
  ]);
});

test("packaged-workbook dialogs restrict the primary filter to chartlanex", () => {
  assert.deepStrictEqual(dialogFilters("chartlanex"), [
    {
      name: "ChartLane Packaged Workbooks",
      extensions: ["chartlanex"],
    },
    { name: "All Files", extensions: ["*"] },
  ]);
});

test("Tableau import dialogs accept every supported import extension", () => {
  assert.deepStrictEqual(dialogFilters("tableau"), [
    {
      name: "Tableau Files",
      extensions: ["twb", "twbx", "tds", "tdsx"],
    },
    { name: "All Files", extensions: ["*"] },
  ]);
});

test("data dialogs expose supported data-file extensions", () => {
  assert.deepStrictEqual(dialogFilters("data"), [
    {
      name: "Data Files",
      extensions: ["csv", "tsv", "json", "parquet", "xlsx", "duckdb"],
    },
    { name: "All Files", extensions: ["*"] },
  ]);
});

test("filters are valid Electron filters and are returned as fresh values", () => {
  const kinds: DialogKind[] = ["chartlane", "tableau", "data", "chartlanex"];

  for (const kind of kinds) {
    const first = dialogFilters(kind);
    const second = dialogFilters(kind);

    assert.notStrictEqual(first, second);
    assert.deepStrictEqual(first, second);
    assert.ok(first.length > 0);

    for (const filter of first) {
      assert.ok(filter.name.trim().length > 0);
      assert.ok(filter.extensions.length > 0);
      for (const extension of filter.extensions) {
        assert.ok(
          extension === "*" || /^[a-z0-9]+$/.test(extension),
          `Invalid extension for ${kind}: ${extension}`,
        );
      }
    }

    first[0].extensions.push("mutated");
    assert.ok(!second[0].extensions.includes("mutated"));
    assert.ok(!dialogFilters(kind)[0].extensions.includes("mutated"));
  }
});
