// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type DialogKind = "chartlane" | "tableau" | "data" | "chartlanex";

export interface DialogFilter {
  name: string;
  extensions: string[];
}

function allFilesFilter(): DialogFilter {
  return { name: "All Files", extensions: ["*"] };
}

export function dialogFilters(kind: DialogKind): DialogFilter[] {
  switch (kind) {
    case "tableau":
      return [
        {
          name: "Tableau Files",
          extensions: ["twb", "twbx", "tds", "tdsx"],
        },
        allFilesFilter(),
      ];
    case "data":
      return [
        {
          name: "Data Files",
          extensions: ["csv", "tsv", "json", "parquet", "xlsx", "duckdb"],
        },
        allFilesFilter(),
      ];
    case "chartlanex":
      return [
        {
          name: "ChartLane Packaged Workbooks",
          extensions: ["chartlanex"],
        },
        allFilesFilter(),
      ];
    case "chartlane":
    default:
      return [
        {
          name: "ChartLane Workbooks",
          extensions: ["chartlane", "chartlanex"],
        },
        allFilesFilter(),
      ];
  }
}
