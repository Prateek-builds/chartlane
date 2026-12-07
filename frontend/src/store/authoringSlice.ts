// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { StoreApi } from 'zustand';
import type {
  AxisSpec,
  BinDef,
  Datasource,
  FieldMeta,
  ForecastSpec,
  GroupDef,
  Hierarchy,
  LabelOptions,
  Marks,
  Pill,
  ReferenceLine,
  SetDef,
  SheetSpec,
  Totals,
  TrendLineSpec,
  Workbook,
} from '../types';
import { commit } from './sheetSlice';
import type { SheetStore } from './sheetSlice';

export type AuthoringActions = {
  setFieldMeta: (ds: string, field: string, patch: Partial<FieldMeta>) => void;
  setAlias: (
    ds: string,
    field: string,
    member: string,
    alias: string | null,
  ) => void;
  upsertHierarchy: (ds: string, hierarchy: Hierarchy, oldName?: string) => void;
  removeHierarchy: (ds: string, name: string) => void;
  upsertGroup: (ds: string, group: GroupDef, oldName?: string) => void;
  removeGroup: (ds: string, name: string) => void;
  upsertSet: (ds: string, set: SetDef, oldName?: string) => void;
  removeSet: (ds: string, name: string) => void;
  upsertBin: (ds: string, bin: BinDef, oldName?: string) => void;
  removeBin: (ds: string, name: string) => void;
  patchMarks: (patch: Partial<Marks>) => void;
  patchLabelOptions: (patch: Partial<LabelOptions>) => void;
  setMarksCard: (name: string, patch: Partial<Marks> | null) => void;
  setAxis: (key: string, patch: Partial<AxisSpec>) => void;
  patchTotals: (patch: Partial<Totals>) => void;
  setFormatPane: (area: string, patch: object) => void;
  setFit: (fit: SheetSpec['fit']) => void;
  setShowEmpty: (
    patch: Partial<NonNullable<SheetSpec['showEmpty']>>,
  ) => void;
  setPages: (pill: Pill | null) => void;
  patchPagesUi: (
    patch: Partial<NonNullable<SheetSpec['pagesUi']>>,
  ) => void;
  upsertTrendLine: (spec: TrendLineSpec) => void;
  removeTrendLine: (id: string) => void;
  setForecast: (f: ForecastSpec | null) => void;
  upsertReferenceLine: (line: ReferenceLine) => void;
  removeReferenceLine: (id: string) => void;
  replaceSheet: (sheet: SheetSpec) => void;
  setWorkbookTheme: (patch: NonNullable<Workbook['theme']>) => void;
};

type SetState = StoreApi<SheetStore>['setState'];
type GetState = StoreApi<SheetStore>['getState'];
type FormatPane = NonNullable<SheetSpec['formatPanes']>[string];

function upsertNamed<T extends { name: string }>(
  current: T[] | undefined,
  value: T,
  oldName?: string,
): T[] {
  const items = [...(current ?? [])];
  const name = oldName ?? value.name;
  const index = items.findIndex((item) => item.name === name);

  if (index >= 0) items[index] = value;
  else items.push(value);

  return items;
}

export function createAuthoringSlice(
  set: SetState,
  get: GetState,
): AuthoringActions {
  const editDatasource = (
    id: string,
    mutator: (datasource: Datasource) => void,
  ): void => {
    // A source the workbook has not listed yet (new workbook on a registered source) gets an entry on first edit.
    if (!id) return;
    commit(set, get, (workbook) => {
      let datasource = workbook.datasources.find((item) => item.id === id);
      if (!datasource) {
        datasource = { id, name: id };
        workbook.datasources.push(datasource);
      }
      mutator(datasource);
    });
  };

  const editSheet = (mutator: (sheet: SheetSpec) => void): void => {
    const tab = get().activeTab;
    if (!get().workbook.sheets[tab]) return;

    commit(set, get, (workbook) => {
      const sheet = workbook.sheets[tab];
      if (sheet) mutator(sheet);
    });
  };

  return {
    setFieldMeta: (ds, field, patch) =>
      editDatasource(ds, (datasource) => {
        const fields = datasource.fields ?? {};
        const meta: FieldMeta = { ...(fields[field] ?? {}), ...patch };

        if (meta.aliases && Object.keys(meta.aliases).length === 0) {
          delete meta.aliases;
        }

        fields[field] = meta;
        datasource.fields = fields;
      }),

    setAlias: (ds, field, member, alias) =>
      editDatasource(ds, (datasource) => {
        const fields = datasource.fields ?? {};
        const current = fields[field];

        if (alias === null || alias === '') {
          if (!current?.aliases) return;

          const aliases = { ...current.aliases };
          delete aliases[member];

          const meta = { ...current };
          if (Object.keys(aliases).length === 0) delete meta.aliases;
          else meta.aliases = aliases;

          fields[field] = meta;
          datasource.fields = fields;
          return;
        }

        const meta: FieldMeta = { ...(current ?? {}) };
        meta.aliases = { ...(current?.aliases ?? {}), [member]: alias };
        fields[field] = meta;
        datasource.fields = fields;
      }),

    upsertHierarchy: (ds, hierarchy, oldName) =>
      editDatasource(ds, (datasource) => {
        datasource.hierarchies = upsertNamed(
          datasource.hierarchies,
          hierarchy,
          oldName,
        );
      }),

    removeHierarchy: (ds, name) =>
      editDatasource(ds, (datasource) => {
        if (datasource.hierarchies) {
          datasource.hierarchies = datasource.hierarchies.filter(
            (hierarchy) => hierarchy.name !== name,
          );
        }
      }),

    upsertGroup: (ds, group, oldName) =>
      editDatasource(ds, (datasource) => {
        datasource.groups = upsertNamed(datasource.groups, group, oldName);
      }),

    removeGroup: (ds, name) =>
      editDatasource(ds, (datasource) => {
        if (datasource.groups) {
          datasource.groups = datasource.groups.filter(
            (group) => group.name !== name,
          );
        }
      }),

    upsertSet: (ds, setDefinition, oldName) =>
      editDatasource(ds, (datasource) => {
        datasource.sets = upsertNamed(
          datasource.sets,
          setDefinition,
          oldName,
        );
      }),

    removeSet: (ds, name) =>
      editDatasource(ds, (datasource) => {
        if (datasource.sets) {
          datasource.sets = datasource.sets.filter(
            (setDefinition) => setDefinition.name !== name,
          );
        }
      }),

    upsertBin: (ds, bin, oldName) =>
      editDatasource(ds, (datasource) => {
        datasource.bins = upsertNamed(datasource.bins, bin, oldName);
      }),

    removeBin: (ds, name) =>
      editDatasource(ds, (datasource) => {
        if (datasource.bins) {
          datasource.bins = datasource.bins.filter((bin) => bin.name !== name);
        }
      }),

    patchMarks: (patch) =>
      editSheet((sheet) => {
        sheet.marks = { ...sheet.marks, ...patch };
      }),

    patchLabelOptions: (patch) =>
      editSheet((sheet) => {
        sheet.marks.labelOptions = {
          ...(sheet.marks.labelOptions ?? {}),
          ...patch,
        };
      }),

    setMarksCard: (name, patch) =>
      editSheet((sheet) => {
        if (patch === null) {
          if (sheet.marksCards) delete sheet.marksCards[name];
          return;
        }

        const cards = sheet.marksCards ?? {};
        cards[name] = { ...(cards[name] ?? {}), ...patch };
        sheet.marksCards = cards;
      }),

    setAxis: (key, patch) =>
      editSheet((sheet) => {
        const axes = sheet.axes ?? {};
        axes[key] = { ...(axes[key] ?? {}), ...patch };
        sheet.axes = axes;
      }),

    patchTotals: (patch) =>
      editSheet((sheet) => {
        sheet.totals = { ...sheet.totals, ...patch };
      }),

    setFormatPane: (area, patch) =>
      editSheet((sheet) => {
        const panes = sheet.formatPanes ?? {};
        // The Lines section edits whole settings (a cleared line must really go), the others merge.
        panes[area] = area === 'lines'
          ? (patch as Partial<FormatPane>)
          : {
              ...(panes[area] ?? {}),
              ...(patch as Partial<FormatPane>),
            };
        sheet.formatPanes = panes;
      }),

    setFit: (fit) =>
      editSheet((sheet) => {
        sheet.fit = fit;
      }),

    setShowEmpty: (patch) =>
      editSheet((sheet) => {
        sheet.showEmpty = { ...(sheet.showEmpty ?? {}), ...patch };
      }),

    setPages: (pill) =>
      editSheet((sheet) => {
        sheet.pages = pill;
      }),

    patchPagesUi: (patch) =>
      editSheet((sheet) => {
        const current = sheet.pagesUi ?? {};
        const next: NonNullable<SheetSpec['pagesUi']> = {
          ...current,
          ...patch,
        };

        if (patch.history) {
          next.history = {
            ...(current.history ?? {}),
            ...patch.history,
          };
        }

        sheet.pagesUi = next;
      }),

    upsertTrendLine: (spec) =>
      editSheet((sheet) => {
        const lines = sheet.trendLines ?? [];
        const index = lines.findIndex((line) => line.id === spec.id);

        if (index >= 0) lines[index] = spec;
        else lines.push(spec);

        sheet.trendLines = lines;
      }),

    removeTrendLine: (id) =>
      editSheet((sheet) => {
        if (sheet.trendLines) {
          sheet.trendLines = sheet.trendLines.filter(
            (line) => line.id !== id,
          );
        }
      }),

    setForecast: (f) =>
      editSheet((sheet) => {
        sheet.forecast = f;
      }),

    upsertReferenceLine: (line) =>
      editSheet((sheet) => {
        const lines = sheet.referenceLines ?? [];
        const index = lines.findIndex((item) => item.id === line.id);

        if (index >= 0) lines[index] = line;
        else lines.push(line);

        sheet.referenceLines = lines;
      }),

    removeReferenceLine: (id) =>
      editSheet((sheet) => {
        if (sheet.referenceLines) {
          sheet.referenceLines = sheet.referenceLines.filter(
            (line) => line.id !== id,
          );
        }
      }),

    replaceSheet: (sheet) => {
      const tab = get().activeTab;
      if (!get().workbook.sheets[tab]) return;

      commit(set, get, (workbook) => {
        workbook.sheets[tab] = sheet;
      });
    },

    setWorkbookTheme: (patch) => {
      commit(set, get, (workbook) => {
        if (Object.keys(patch).length === 0) {
          delete workbook.theme;
          return;
        }

        workbook.theme = { ...(workbook.theme ?? {}), ...patch };
      });
    },
  };
}
