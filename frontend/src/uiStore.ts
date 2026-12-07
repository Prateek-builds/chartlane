// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { create } from 'zustand';

interface UiState {
  /** A source added outside the Data pane, asking to become the pane's current source. */
  paneSource: string | null;
  setPaneSource: (value: string | null) => void;
  /** F7: hide the data pane and cards so the view fills the window. */
  presentation: boolean;
  /** Tableau's highlighter card: type to dim marks that do not match. */
  highlighterOpen: boolean;
  highlightQuery: string;
  /** A clicked legend entry: its marks stay lit in that sheet (Tableau's legend highlight). */
  legendPick: { sheet: string; field: string; values: string[] } | null;
  setLegendPick: (value: { sheet: string; field: string; values: string[] } | null) => void;
  /** Engine message when the sheet's forecast was rejected (the data still draws). */
  /** Data pane width in px (null = the stylesheet's responsive default) and whether it is folded to a strip. */
  dataPaneWidth: number | null;
  dataPaneCollapsed: boolean;
  /** Width in px of the cards column (Pages, Filters, Marks), null = 200. */
  cardsWidth: number | null;
  setCardsWidth: (value: number | null) => void;
  setDataPaneWidth: (value: number | null) => void;
  setDataPaneCollapsed: (value: boolean) => void;
  /** Members highlighted by clicking the legend (Ctrl-click adds). */
  legendSelection: string[];
  setLegendSelection: (value: string[]) => void;
  forecastError: string | null;
  setForecastError: (value: string | null) => void;
  setPresentation: (value: boolean) => void;
  togglePresentation: () => void;
  setHighlighterOpen: (value: boolean) => void;
  toggleHighlighter: () => void;
  setHighlightQuery: (value: string) => void;
}

export const useUi = create<UiState>((set) => ({
  paneSource: null,
  setPaneSource: (value) => set({ paneSource: value }),
  presentation: false,
  highlighterOpen: false,
  highlightQuery: '',
  dataPaneWidth: null,
  dataPaneCollapsed: false,
  cardsWidth: null,
  setCardsWidth: (value) => set({ cardsWidth: value }),
  setDataPaneWidth: (value) => set({ dataPaneWidth: value }),
  setDataPaneCollapsed: (value) => set({ dataPaneCollapsed: value }),
  legendSelection: [],
  setLegendSelection: (value) => set({ legendSelection: value }),
  forecastError: null,
  legendPick: null,
  setLegendPick: (value) => set({ legendPick: value }),
  setForecastError: (value) => set({ forecastError: value }),
  setPresentation: (value) => set({ presentation: value }),
  togglePresentation: () => set((state) => ({ presentation: !state.presentation })),
  setHighlighterOpen: (value) =>
    set({ highlighterOpen: value, highlightQuery: value ? '' : '' }),
  toggleHighlighter: () =>
    set((state) => ({ highlighterOpen: !state.highlighterOpen, highlightQuery: '' })),
  setHighlightQuery: (value) => set({ highlightQuery: value }),
}));
