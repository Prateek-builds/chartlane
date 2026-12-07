// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { create } from 'zustand';
import type { StateCreator, StoreApi } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { emptySheet, emptyWorkbook } from '../types';
import { createAuthoringSlice } from './authoringSlice';
import type { AuthoringActions } from './authoringSlice';
import { createExtraSlice } from './extraSlice';
import type { ExtraStore } from './extraSlice';
import { createSheetSlice } from './sheetSlice';
import type { CoreState, SheetActions, SheetStore } from './sheetSlice';

export type ChartLaneStore = SheetActions & ExtraStore & AuthoringActions;

function initialState(): CoreState {
  const workbook = emptyWorkbook('Untitled');
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds_retail'),
    title: 'Sheet 1',
  };
  workbook.order = ['Sheet 1'];

  return {
    workbook,
    activeTab: 'Sheet 1',
    fields: {},
    selectedFields: [],
    parameterValues: {},
    saved: true,
    past: [],
    future: [],
  };
}

type SliceSet = StoreApi<SheetStore>['setState'];
type SliceGet = StoreApi<SheetStore>['getState'];

const creator: StateCreator<ChartLaneStore> = (set, get) => {
  // Both slices operate on the shared core; the composed store is a superset.
  const sliceSet = set as unknown as SliceSet;
  const sliceGet = get as SliceGet;

  return {
    ...initialState(),
    ...createSheetSlice(sliceSet, sliceGet),
    ...createExtraSlice(sliceSet, sliceGet),
    ...createAuthoringSlice(sliceSet, sliceGet),
  };
};

export const useStore = create<ChartLaneStore>()(creator);

export function createChartLaneStore(): StoreApi<ChartLaneStore> {
  return createStore<ChartLaneStore>()(creator);
}
