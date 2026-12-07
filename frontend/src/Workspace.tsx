// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, ComponentType } from 'react';
import { Canvas } from './components/Canvas';
import { DataPane } from './components/DataPane';
import { LegendPanel, MarksCard } from './components/MarksCard';
import { useUi } from './uiStore';
import { ParameterCards } from './components/ParameterCards';
import { SetCards } from './components/SetCards';
import { PageControl } from './components/PageControl';
import { HighlighterCard } from './components/HighlighterCard';
import { PagesCard } from './components/PagesCard';
import { CardCollapse, useCollapsed } from './components/CardCollapse';
import { Shelf } from './components/Shelf';
import { VizTooltip, useVizTooltip } from './dashboard/VizTooltip';
import { FilterCards } from './filters/FilterCard';
import { pageValues } from './pagesModel';
import { useStore } from './store';
import type { PillShelf } from './store/sheetSlice';
import { useSheetQuery } from './useSheetQuery';
import { pillLabel } from './types';
import type { Calc, Filter, Pill } from './types';

export interface WorkspaceProps {
  onEditCalc?: (calc: Calc) => void;
  onNewCalc?: () => void;
  onNewParameter?: () => void;
  onEditFilter?: (index: number) => void;
  onEditPill?: (shelf: PillShelf, pill: Pill, index: number) => void;
  onEditPublished?: (publishedId: string) => void;
  onEditSource?: (id: string) => void;
}

type EditorCanvasProps = ComponentProps<typeof Canvas> & {
  pageIndex?: number;
};

const EditorCanvas = Canvas as ComponentType<EditorCanvasProps>;

function FilterShelf({
  filters,
  onEdit,
}: {
  filters: Filter[];
  onEdit: (index: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);

  // Shelf owns the pill DOM. Decorate its pills so the complete pill is the
  // double-click target rather than adding a second, duplicate filter list.
  useLayoutEffect(() => {
    root.current
      ?.querySelectorAll<HTMLElement>('[data-pill-index]')
      .forEach((pill, index) => {
        pill.dataset.testid = `filter-edit-${index}`;
      });
  }, [filters]);

  return (
    <div
      ref={root}
      className="filters-shelf"
      onDoubleClick={(event) => {
        const pill = (event.target as Element).closest('[data-pill-index]');
        if (!pill) return;
        const index = Number(pill.getAttribute('data-pill-index'));
        if (Number.isInteger(index) && index >= 0) onEdit(index);
      }}
    >
      <Shelf
        label="Filters"
        shelf="filters"
        // A combined filter reads "Region, Category (2)", like Tableau.
        pills={filters.map((filter) =>
          filter.kind === 'tuples' && filter.fields
            ? { ...filter.field, alias: `${filter.fields.map((p) => p.field).join(', ')} (${filter.tuples?.length ?? 0})` }
            : filter.field,
        )}
        onEditPill={(_, index) => onEdit(index)}
      />
    </div>
  );
}

function markTooltipDims(
  field: string,
  values: unknown,
): Record<string, unknown> {
  if (Array.isArray(values)) {
    return { [field]: values[0] };
  }

  if (values !== null && typeof values === 'object') {
    return values as Record<string, unknown>;
  }

  return { [field]: values };
}

const noop = () => undefined;

export function Workspace({
  onEditCalc = noop,
  onNewCalc = noop,
  onNewParameter = noop,
  onEditFilter = noop,
  onEditPill = noop,
  onEditPublished,
  onEditSource,
}: WorkspaceProps = {}) {
  const sheet = useStore(
    (state) => state.workbook.sheets[state.activeTab],
  );
  const activeTab = useStore((state) => state.activeTab);
  const patchPagesUi = useStore((state) => state.patchPagesUi);
  const [filtersCollapsed, toggleFilters] = useCollapsed();
  const dataPaneWidth = useUi((state) => state.dataPaneWidth);
  const dataPaneCollapsed = useUi((state) => state.dataPaneCollapsed);
  const cardsWidth = useUi((state) => state.cardsWidth);
  const { result } = useSheetQuery();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const values = result ? pageValues(result) : [];
  const valuesKey = JSON.stringify(values);
  const pages = sheet?.pages ?? null;

  useEffect(() => {
    setIndex(0);
    setPlaying(false);
  }, [valuesKey]);

  const {
    state: tooltipState,
    show: showTooltip,
    hide: hideTooltip,
  } = useVizTooltip();
  const tooltipSheet = sheet?.marks.tooltipSheet || null;

  return (
    <div
      className="workspace"
      data-testid="workspace"
      style={
        {
          ...(cardsWidth ? { '--cards-w': `${cardsWidth}px` } : {}),
          ...(dataPaneCollapsed
            ? { gridTemplateColumns: '26px var(--cards-w, 200px) minmax(0, 1fr)' }
            : dataPaneWidth
              ? { gridTemplateColumns: `${dataPaneWidth}px var(--cards-w, 200px) minmax(0, 1fr)` }
              : {}),
        } as React.CSSProperties
      }
    >
      <div className="workspace-data" style={{ position: 'relative' }} data-testid="workspace-data">
        {dataPaneCollapsed ? (
          <button
            type="button"
            data-testid="datapane-expand"
            aria-label="Expand data pane"
            title="Expand data pane"
            style={{ width: '100%', border: 0, background: 'transparent', cursor: 'pointer', padding: '6px 0' }}
            onClick={() => useUi.getState().setDataPaneCollapsed(false)}
          >
            »
          </button>
        ) : (
          <>
            <DataPane
              onEditCalc={onEditCalc}
              onNewCalc={onNewCalc}
              onNewParameter={onNewParameter}
              onEditPublished={onEditPublished}
              onEditSource={onEditSource}
            />
            <button
              type="button"
              data-testid="datapane-collapse"
              aria-label="Collapse data pane"
              title="Collapse data pane"
              style={{ position: 'absolute', top: 4, right: 10, border: 0, background: 'transparent', cursor: 'pointer', zIndex: 5, color: '#666' }}
              onClick={() => useUi.getState().setDataPaneCollapsed(true)}
            >
              «
            </button>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize data pane"
              data-testid="datapane-resize"
              title="Drag to resize"
              style={{ position: 'absolute', top: 0, right: 0, width: 6, height: '100%', cursor: 'col-resize', zIndex: 6 }}
              onMouseDown={(event) => {
                event.preventDefault();
                const left = event.currentTarget.parentElement!.getBoundingClientRect().left;
                const move = (e: MouseEvent) => useUi.getState().setDataPaneWidth(Math.min(520, Math.max(180, Math.round(e.clientX - left))));
                const up = () => {
                  window.removeEventListener('mousemove', move);
                  window.removeEventListener('mouseup', up);
                };
                window.addEventListener('mousemove', move);
                window.addEventListener('mouseup', up);
              }}
            />
          </>
        )}
      </div>

      <div className="workspace-cards" style={{ position: 'relative' }}>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize cards"
          data-testid="cards-resize"
          title="Drag to resize"
          style={{ position: 'absolute', top: 0, right: 0, width: 6, height: '100%', cursor: 'col-resize', zIndex: 6 }}
          onMouseDown={(event) => {
            event.preventDefault();
            const left = event.currentTarget.parentElement!.getBoundingClientRect().left;
            const move = (e: MouseEvent) => useUi.getState().setCardsWidth(Math.min(480, Math.max(140, Math.round(e.clientX - left))));
            const up = () => {
              window.removeEventListener('mousemove', move);
              window.removeEventListener('mouseup', up);
            };
            window.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
          }}
        />
        <PagesCard />
        <HighlighterCard />

        {pages && values.length > 1 && (
          <PageControl
            field={pillLabel(pages)}
            part={pages.date?.mode === 'part' ? pages.date.part : null}
            values={values}
            index={index}
            playing={playing}
            speed={sheet?.pagesUi?.speed ?? 'normal'}
            history={sheet?.pagesUi?.history}
            onIndex={setIndex}
            onPlayingChange={setPlaying}
            onSpeed={(speed) => patchPagesUi({ speed })}
            onHistory={(history) => patchPagesUi({ history })}
          />
        )}

        <section className={`ws-card filters-card${filtersCollapsed ? ' card-collapsed' : ''}`}>
          <CardCollapse name="filters" collapsed={filtersCollapsed} onToggle={toggleFilters} />
          <FilterShelf
            filters={sheet?.filters ?? []}
            onEdit={onEditFilter}
          />
        </section>

        <div className="marks-wrap">
          {sheet?.measureValues.length ? <Shelf label="Measure Values" shelf="measureValues" pills={sheet.measureValues} direction="vertical" /> : null}
          <MarksCard />
        </div>

        <aside className="legend-wrap" aria-label="Legends">
          <ParameterCards />
          <SetCards />
          {sheet && <LegendPanel sheet={sheet} result={result} sheetName={activeTab} />}
        </aside>
      </div>

      <section className="workspace-view" aria-label="Sheet view">
        <div className="columns-shelf">
          <Shelf
            label="Columns"
            shelf="columns"
            pills={sheet?.columns ?? []}
            onEditPill={(pill, index) =>
              onEditPill('columns', pill, index)
            }
          />
        </div>

        <div className="rows-shelf">
          <Shelf
            label="Rows"
            shelf="rows"
            pills={sheet?.rows ?? []}
            onEditPill={(pill, index) =>
              onEditPill('rows', pill, index)
            }
          />
        </div>

        <div className="view-body">
          <div className="canvas-wrap">
            <EditorCanvas
              pageIndex={index}
              showLegend={false}
              onHover={
                tooltipSheet
                  ? (ev) => {
                      if (!ev) {
                        hideTooltip();
                        return;
                      }

                      showTooltip(
                        tooltipSheet,
                        markTooltipDims(ev.field, ev.values),
                        ev.x,
                        ev.y,
                      );
                    }
                  : undefined
              }
            />
          </div>
          <aside
            className="quick-filters"
            aria-label="Quick filters"
            // A card customised wider than the column widens the column (Customize > Width).
            style={(() => {
              const widest = Math.max(0, ...(sheet?.filters ?? []).filter((f) => f.show).map((f) => f.card?.width ?? 0));
              return widest > 204 ? { flexBasis: widest + 16, width: widest + 16, maxWidth: widest + 16 } : undefined;
            })()}
          >
            <FilterCards onEdit={onEditFilter} />
          </aside>
        </div>
      </section>

      {tooltipState && tooltipSheet && (
        <VizTooltip
          sheet={tooltipSheet}
          dims={tooltipState.dims}
          x={tooltipState.x}
          y={tooltipState.y}
        />
      )}
    </div>
  );
}

export default Workspace;
