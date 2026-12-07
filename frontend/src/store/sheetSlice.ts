// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { StoreApi } from 'zustand';
import { emptySheet } from '../types';
import type {
  Field,
  FormatSpec,
  MarkType,
  Pill,
  SheetSpec,
  SortSpec,
  Totals,
  Workbook,
} from '../types';

export interface CoreState {
  workbook: Workbook;
  activeTab: string;
  fields: Record<string, Field[]>;
  selectedFields: string[];
  parameterValues: Record<string, unknown>;
  saved: boolean;
  past: Workbook[];
  future: Workbook[];
}

export type PillShelf =
  | 'rows'
  | 'columns'
  | 'color'
  | 'size'
  | 'shape'
  | 'angle'
  | 'path'
  | 'label'
  | 'detail'
  | 'tooltip'
  | 'measureValues';

export type SheetActions = {
  setWorkbook: (wb: Workbook) => void;
  setActiveTab: (name: string) => void;
  setFields: (ds: string, fields: Field[]) => void;
  setSelectedFields: (fields: string[]) => void;
  setParameterValue: (name: string, value: unknown) => void;
  undo: () => void;
  redo: () => void;
  newSheet: () => void;
  duplicateSheet: (name: string) => void;
  renameTab: (oldName: string, newName: string) => void;
  deleteTab: (name: string) => void;
  addPill: (shelf: PillShelf, pill: Pill, index?: number) => void;
  movePill: (
    fromShelf: PillShelf,
    fromIndex: number,
    toShelf: PillShelf,
    toIndex: number,
  ) => void;
  removePill: (shelf: PillShelf, index: number) => void;
  updatePill: (shelf: PillShelf, index: number, patch: Partial<Pill>) => void;
  swapRowsColumns: () => void;
  setMarkType: (type: MarkType) => void;
  setSort: (entry: SortSpec) => void;
  toggleTotals: (key: keyof Totals) => void;
  setDualAxis: (value: boolean) => void;
  setFormat: (field: string, fmt: FormatSpec) => void;
  setTitle: (title: string) => void;
};

export type SheetStore = CoreState & SheetActions;

type SetState = StoreApi<SheetStore>['setState'];
type GetState = StoreApi<SheetStore>['getState'];
type SingleShelf = 'color' | 'size' | 'shape' | 'angle' | 'path';

export function commit(
  set: SetState,
  get: GetState,
  mutator: (wb: Workbook) => void,
): void {
  const state = get();
  const workbook = structuredClone(state.workbook);
  mutator(workbook);

  set({
    workbook,
    past: [...state.past, state.workbook].slice(-100),
    future: [],
    saved: false,
  });
}

function isSingleShelf(shelf: PillShelf): shelf is SingleShelf {
  return shelf === 'color' || shelf === 'size' || shelf === 'shape' || shelf === 'angle' || shelf === 'path';
}

function pillList(sheet: SheetSpec, shelf: PillShelf): Pill[] | null {
  switch (shelf) {
    case 'rows':
      return sheet.rows;
    case 'columns':
      return sheet.columns;
    case 'measureValues':
      return sheet.measureValues;
    case 'label':
    case 'detail':
    case 'tooltip':
      return sheet.marks[shelf];
    default:
      return null;
  }
}

function insertPill(
  sheet: SheetSpec,
  shelf: PillShelf,
  pill: Pill,
  index?: number,
): void {
  if (isSingleShelf(shelf)) {
    sheet.marks[shelf] = pill;
    return;
  }

  const list = pillList(sheet, shelf);
  if (!list) return;
  const at = index === undefined
    ? list.length
    : Math.max(0, Math.min(index, list.length));
  list.splice(at, 0, pill);
}

function takePill(sheet: SheetSpec, shelf: PillShelf, index: number): Pill | null {
  if (isSingleShelf(shelf)) {
    if (index !== 0) return null;
    const pill = sheet.marks[shelf] ?? null;
    sheet.marks[shelf] = null;
    return pill;
  }

  const list = pillList(sheet, shelf);
  if (!list || index < 0 || index >= list.length) return null;
  return list.splice(index, 1)[0] ?? null;
}

function tabExists(wb: Workbook, name: string): boolean {
  return Boolean(wb.sheets[name] || wb.dashboards[name] || wb.order.includes(name));
}

export function createSheetSlice(set: SetState, get: GetState): SheetActions {
  const editSheet = (mutator: (sheet: SheetSpec) => void): void => {
    const tab = get().activeTab;
    if (!get().workbook.sheets[tab]) return;

    commit(set, get, (wb) => {
      const sheet = wb.sheets[tab];
      if (sheet) mutator(sheet);
    });
  };

  return {
    setWorkbook: (wb) => set({ workbook: wb, past: [], future: [], saved: true }),
    setActiveTab: (name) => set({ activeTab: name }),
    setFields: (ds, fields) =>
      set((state) => ({ fields: { ...state.fields, [ds]: fields } })),
    setSelectedFields: (fields) => set({ selectedFields: fields }),
    setParameterValue: (name, value) =>
      set((state) => ({
        parameterValues: { ...state.parameterValues, [name]: value },
      })),

    undo: () => {
      const state = get();
      const previous = state.past[state.past.length - 1];
      if (!previous) return;

      set({
        workbook: previous,
        past: state.past.slice(0, -1),
        future: [state.workbook, ...state.future],
        saved: false,
      });
    },

    redo: () => {
      const state = get();
      const next = state.future[0];
      if (!next) return;

      set({
        workbook: next,
        past: [...state.past, state.workbook].slice(-100),
        future: state.future.slice(1),
        saved: false,
      });
    },

    newSheet: () => {
      const state = get();
      let n = 1;
      while (tabExists(state.workbook, `Sheet ${n}`)) n += 1;
      const name = `Sheet ${n}`;
      const datasource =
        state.workbook.sheets[state.activeTab]?.datasource ??
        state.workbook.datasources[0]?.id ??
        Object.values(state.workbook.sheets)[0]?.datasource ??
        '';

      commit(set, get, (wb) => {
        wb.sheets[name] = { ...emptySheet(datasource), title: name };
        wb.order.push(name);
      });
      set({ activeTab: name });
    },

    duplicateSheet: (name) => {
      const state = get();
      if (!state.workbook.sheets[name]) return;

      // Tableau names a duplicate "Sheet 1 (2)", then "(3)" ...
      let n = 2;
      let copyName = `${name} (${n})`;
      while (tabExists(state.workbook, copyName)) {
        n += 1;
        copyName = `${name} (${n})`;
      }

      commit(set, get, (wb) => {
        const source = wb.sheets[name];
        if (!source) return;
        const copy = structuredClone(source);
        copy.title = copyName;
        wb.sheets[copyName] = copy;
        wb.order.push(copyName);
      });
      set({ activeTab: copyName });
    },

    renameTab: (oldName, newName) => {
      const state = get();
      const wb = state.workbook;
      if (
        oldName === newName ||
        !newName.trim() ||
        tabExists(wb, newName) ||
        (!wb.sheets[oldName] && !wb.dashboards[oldName])
      ) {
        return;
      }

      const isSheet = Boolean(wb.sheets[oldName]);
      commit(set, get, (next) => {
        if (isSheet) {
          const sheet = next.sheets[oldName];
          if (sheet) {
            delete next.sheets[oldName];
            next.sheets[newName] = sheet;
            sheet.title = newName;

            for (const dashboard of Object.values(next.dashboards)) {
              for (const zone of dashboard.zones) {
                if (zone.sheet === oldName) zone.sheet = newName;
              }
              for (const action of dashboard.actions) {
                action.source = action.source.map((name) =>
                  name === oldName ? newName : name,
                );
                action.targets = action.targets.map((name) =>
                  name === oldName ? newName : name,
                );
              }
            }
          }
        } else {
          const dashboard = next.dashboards[oldName];
          if (dashboard) {
            delete next.dashboards[oldName];
            next.dashboards[newName] = dashboard;
          }
        }

        next.order = next.order.map((name) => (name === oldName ? newName : name));
      });

      if (state.activeTab === oldName) set({ activeTab: newName });
    },

    deleteTab: (name) => {
      const state = get();
      if (!state.workbook.sheets[name] && !state.workbook.dashboards[name]) return;
      const oldIndex = state.workbook.order.indexOf(name);

      commit(set, get, (wb) => {
        delete wb.sheets[name];
        delete wb.dashboards[name];
        wb.order = wb.order.filter((tab) => tab !== name);
      });

      if (state.activeTab === name) {
        const order = get().workbook.order;
        const position = oldIndex < 0 ? 0 : Math.min(oldIndex, order.length - 1);
        set({ activeTab: order[position] ?? '' });
      }
    },

    addPill: (shelf, pill, index) =>
      editSheet((sheet) => {
        insertPill(sheet, shelf, pill, index);
        if (pill.field === ':Measure Values' && sheet.measureValues.length === 0) {
          const fs = get().fields[sheet.datasource] ?? [];
          sheet.measureValues = fs
            .filter((f) => f.role === 'measure')
            .map((f) => ({ field: f.name, agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null }) as Pill);
        }
      }),

    movePill: (fromShelf, fromIndex, toShelf, toIndex) =>
      editSheet((sheet) => {
        const pill = takePill(sheet, fromShelf, fromIndex);
        if (pill) insertPill(sheet, toShelf, pill, toIndex);
      }),

    removePill: (shelf, index) =>
      editSheet((sheet) => {
        takePill(sheet, shelf, index);
      }),

    updatePill: (shelf, index, patch) =>
      editSheet((sheet) => {
        if (isSingleShelf(shelf)) {
          if (index !== 0) return;
          const current = sheet.marks[shelf];
          if (current) sheet.marks[shelf] = { ...current, ...patch };
          return;
        }

        const list = pillList(sheet, shelf);
        const current = list?.[index];
        if (list && current) list[index] = { ...current, ...patch };
      }),

    swapRowsColumns: () =>
      editSheet((sheet) => {
        [sheet.rows, sheet.columns] = [sheet.columns, sheet.rows];
      }),

    setMarkType: (type) =>
      editSheet((sheet) => {
        sheet.marks.type = type;
      }),

    setSort: (entry) =>
      editSheet((sheet) => {
        const index = sheet.sort.findIndex((sort) => sort.field === entry.field);
        if (index < 0) sheet.sort.push(entry);
        else sheet.sort[index] = entry;
      }),

    toggleTotals: (key) =>
      editSheet((sheet) => {
        sheet.totals[key] = !sheet.totals[key];
      }),

    setDualAxis: (value) =>
      editSheet((sheet) => {
        sheet.dualAxis = value;
      }),

    setFormat: (field, fmt) =>
      editSheet((sheet) => {
        sheet.format[field] = { ...(sheet.format[field] ?? {}), ...fmt };
      }),

    setTitle: (title) =>
      editSheet((sheet) => {
        sheet.title = title;
      }),
  };
}
