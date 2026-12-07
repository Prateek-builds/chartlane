// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { StoreApi } from 'zustand';
import type {
  Calc,
  DashAction,
  DashboardSize,
  DashboardSpec,
  Field,
  Filter,
  Parameter,
  Pill,
  SheetSpec,
  Workbook,
  Zone,
} from '../types';
import { commit } from './sheetSlice';
import type { CoreState, SheetStore } from './sheetSlice';

export type ExtraActions = {
  addCalc: (calc: Calc) => void;
  updateCalc: (datasource: string, oldName: string, calc: Calc) => void;
  deleteCalc: (datasource: string, name: string) => void;
  addParameter: (parameter: Parameter) => void;
  updateParameter: (oldName: string, parameter: Parameter) => void;
  deleteParameter: (name: string) => void;
  addFilter: (pill: Pill, filter?: Filter) => void;
  updateFilter: (index: number, patch: Partial<Filter>) => void;
  removeFilter: (index: number) => void;
  newDashboard: () => void;
  addZone: (dashName: string, zone: Zone, parentId?: string) => void;
  updateZone: (dashName: string, id: string, patch: Partial<Zone>) => void;
  removeZone: (dashName: string, id: string) => void;
  addDashAction: (dashName: string, action: DashAction) => void;
  removeDashAction: (dashName: string, index: number) => void;
  setDashSize: (dashName: string, size: DashboardSize) => void;
};

export type ExtraStore = CoreState & ExtraActions;

type SetState = StoreApi<SheetStore>['setState'];
type GetState = StoreApi<SheetStore>['getState'];

function renamePill(pill: Pill | null, oldName: string, newName: string): void {
  if (!pill) return;
  if (pill.field === oldName) pill.field = newName;
  if (pill.tableCalc?.fields) {
    pill.tableCalc.fields = pill.tableCalc.fields.map((field) =>
      field === oldName ? newName : field,
    );
  }
}

function renameSheetPills(sheet: SheetSpec, oldName: string, newName: string): void {
  const pills: Array<Pill | null> = [
    ...sheet.columns,
    ...sheet.rows,
    ...sheet.measureValues,
    sheet.marks.color,
    sheet.marks.size,
    sheet.marks.shape,
    sheet.marks.angle,
    ...sheet.marks.label,
    ...sheet.marks.detail,
    ...sheet.marks.tooltip,
    ...sheet.filters.map((filter) => filter.field),
    ...sheet.filters.map((filter) => filter.top?.by ?? null),
    ...sheet.sort.map((sort) => sort.pill),
  ];

  for (const pill of pills) renamePill(pill, oldName, newName);
  for (const sort of sheet.sort) {
    if (sort.field === oldName) sort.field = newName;
  }
}

function defaultFilter(pill: Pill, field?: Field): Filter {
  const isDate =
    Boolean(pill.date) || field?.type === 'date' || field?.type === 'datetime';
  const isMeasure =
    field?.role === 'measure' ||
    (!field && (pill.agg !== 'NONE' || !pill.discrete));

  if (isDate || isMeasure) {
    return {
      field: pill,
      kind: 'range',
      context: false,
      min: null,
      max: null,
      show: false,
    };
  }

  return {
    field: pill,
    kind: 'categorical',
    context: false,
    values: [],
    exclude: false,
    show: false,
  };
}

function tabExists(workbook: Workbook, name: string): boolean {
  return Boolean(
    workbook.sheets[name] ||
      workbook.dashboards[name] ||
      workbook.order.includes(name),
  );
}

function dashboardRoot(): Zone {
  return {
    id: 'root',
    type: 'container',
    sheet: null,
    field: null,
    text: null,
    direction: 'vertical',
    children: [],
    x: 0,
    y: 0,
    w: 1200,
    h: 800,
    floating: false,
  };
}

export function createExtraSlice(set: SetState, get: GetState): ExtraActions {
  const editSheet = (mutator: (sheet: SheetSpec) => void): void => {
    const tab = get().activeTab;
    if (!get().workbook.sheets[tab]) return;
    commit(set, get, (workbook) => {
      const sheet = workbook.sheets[tab];
      if (sheet) mutator(sheet);
    });
  };

  const editDashboard = (
    name: string,
    mutator: (dashboard: DashboardSpec) => void,
  ): void => {
    if (!get().workbook.dashboards[name]) return;
    commit(set, get, (workbook) => {
      const dashboard = workbook.dashboards[name];
      if (dashboard) mutator(dashboard);
    });
  };

  return {
    addCalc: (calc) =>
      commit(set, get, (workbook) => {
        workbook.calcs.push(calc);
      }),

    updateCalc: (datasource, oldName, calc) => {
      const exists = get().workbook.calcs.some(
        (item) => item.datasource === datasource && item.name === oldName,
      );
      if (!exists) return;

      commit(set, get, (workbook) => {
        const index = workbook.calcs.findIndex(
          (item) => item.datasource === datasource && item.name === oldName,
        );
        if (index < 0) return;
        workbook.calcs[index] = calc;

        if (oldName !== calc.name) {
          for (const other of workbook.calcs) {
            other.formula = other.formula.split(`[${oldName}]`).join(`[${calc.name}]`);
          }
          for (const sheet of Object.values(workbook.sheets)) {
            renameSheetPills(sheet, oldName, calc.name);
          }
        }
      });
    },

    deleteCalc: (datasource, name) =>
      commit(set, get, (workbook) => {
        workbook.calcs = workbook.calcs.filter(
          (calc) => calc.datasource !== datasource || calc.name !== name,
        );
      }),

    addParameter: (parameter) =>
      commit(set, get, (workbook) => {
        workbook.parameters.push(parameter);
      }),

    updateParameter: (oldName, parameter) => {
      if (!get().workbook.parameters.some((item) => item.name === oldName)) return;
      commit(set, get, (workbook) => {
        const index = workbook.parameters.findIndex((item) => item.name === oldName);
        if (index >= 0) workbook.parameters[index] = parameter;
        if (parameter.name !== oldName) {
          // Rename everywhere: calculation formulas and the sheets' shown cards.
          for (const calc of workbook.calcs) {
            calc.formula = calc.formula
              .split(`[Parameters].[${oldName}]`).join(`[Parameters].[${parameter.name}]`)
              .split(`[${oldName}]`).join(`[${parameter.name}]`);
          }
          for (const sheet of Object.values(workbook.sheets)) {
            if (sheet.shownParameters) {
              sheet.shownParameters = sheet.shownParameters.map((n) => (n === oldName ? parameter.name : n));
            }
          }
        }
      });
    },

    deleteParameter: (name) =>
      commit(set, get, (workbook) => {
        workbook.parameters = workbook.parameters.filter(
          (parameter) => parameter.name !== name,
        );
      }),

    addFilter: (pill, filter) => {
      const state = get();
      const sheet = state.workbook.sheets[state.activeTab];
      if (!sheet) return;
      const field = state.fields[sheet.datasource]?.find(
        (item) => item.name === pill.field,
      );
      const nextFilter = filter ?? defaultFilter(pill, field);
      editSheet((activeSheet) => {
        activeSheet.filters.push(nextFilter);
      });
    },

    updateFilter: (index, patch) =>
      editSheet((sheet) => {
        const current = sheet.filters[index];
        if (current) sheet.filters[index] = { ...current, ...patch };
      }),

    removeFilter: (index) =>
      editSheet((sheet) => {
        if (index >= 0 && index < sheet.filters.length) {
          sheet.filters.splice(index, 1);
        }
      }),

    newDashboard: () => {
      const workbook = get().workbook;
      let n = 1;
      while (tabExists(workbook, `Dashboard ${n}`)) n += 1;
      const name = `Dashboard ${n}`;

      commit(set, get, (next) => {
        next.dashboards[name] = {
          size: { mode: 'fixed', w: 1200, h: 800 },
          zones: [dashboardRoot()],
          actions: [],
        };
        next.order.push(name);
      });
      set({ activeTab: name });
    },

    addZone: (dashName, zone, parentId) =>
      editDashboard(dashName, (dashboard) => {
        const parent = dashboard.zones.find(
          (item) => item.id === (parentId ?? 'root'),
        );
        dashboard.zones.push(zone);
        if (parent) {
          parent.children = [...(parent.children ?? []), zone.id];
        }
      }),

    updateZone: (dashName, id, patch) =>
      editDashboard(dashName, (dashboard) => {
        const index = dashboard.zones.findIndex((zone) => zone.id === id);
        if (index >= 0) {
          dashboard.zones[index] = { ...dashboard.zones[index], ...patch };
        }
      }),

    removeZone: (dashName, id) =>
      editDashboard(dashName, (dashboard) => {
        dashboard.zones = dashboard.zones.filter((zone) => zone.id !== id);
        for (const zone of dashboard.zones) {
          if (zone.children) {
            zone.children = zone.children.filter((childId) => childId !== id);
          }
        }
      }),

    addDashAction: (dashName, action) =>
      editDashboard(dashName, (dashboard) => {
        dashboard.actions.push(action);
      }),

    removeDashAction: (dashName, index) =>
      editDashboard(dashName, (dashboard) => {
        if (index >= 0 && index < dashboard.actions.length) {
          dashboard.actions.splice(index, 1);
        }
      }),

    setDashSize: (dashName, size) =>
      editDashboard(dashName, (dashboard) => {
        dashboard.size = size;
      }),
  };
}
