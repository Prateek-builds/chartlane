// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Canvas } from '../components/Canvas';
import { ParameterControl } from '../calc/ParameterDialog';
import { FilterCard } from '../filters/FilterCard';
import { useStore } from '../store';
import { useUi } from '../uiStore';
import { keepOnlyTargets, tupleFilter } from '../viz/tuples';
import type { MarkTuple } from '../viz/tuples';
import { computeEffects, navEffects, nextSelections } from './actions2';
import type { Effects, Selection } from './actions2';
import type { Filter } from '../types';
import { applySetMembers, paramEffects, setEffects } from './actions3';
import { autoDeviceLayout } from './devices';
import { computeLayout2, resolveSize, toggleHidden, visibleZones } from './layout2';
import { asDashboard2 } from './spec2';
import type { DashboardSize2, DashboardSpec2, DeviceName, Zone2 } from './spec2';
import { serverWorkbookId } from '../api';
import { serverApi } from '../server/serverApi';
import { downloadSheetData } from './downloadSheet';
import { planDownload, quickFiltersJson } from './crosstab';
import { propagatedFilters } from './applyToWorksheets';
import { withUseAsFilter } from './useAsFilter';
import { MarkMenu } from './MarkMenu';
import { VizTooltip, tooltipFilters } from './VizTooltip';
import { ZoneFrame } from './ZoneFrame';
import { LegendPanel } from '../components/MarksCard';
import { useSheetQuery } from '../useSheetQuery';
import { ObjectBody } from './ZoneObjects';
import './DashboardView.css';

const DEVICE_PRESETS: Record<DeviceName, { w: number; h: number }> = {
  desktop: { w: 1280, h: 800 },
  tablet: { w: 768, h: 1024 },
  phone: { w: 390, h: 844 },
};

const DEVICES: { id: DeviceName; label: string }[] = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'phone', label: 'Phone' },
];

interface PickedLayout {
  root?: string;
  zones: Zone2[];
  size: DashboardSize2;
  auto: boolean;
}

function deviceForWidth(width: number): DeviceName {
  if (width < 640) return 'phone';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

function pickLayout(
  dash: DashboardSpec2,
  device: DeviceName,
  sheetMinHeight?: (sheetName: string) => number,
): PickedLayout {
  const saved = dash.deviceLayouts?.find((layout) => layout.device === device);
  const layout = saved ?? autoDeviceLayout(dash, device, sheetMinHeight);
  const picked: PickedLayout = {
    zones: layout.zones,
    size: layout.size ?? (device === 'desktop' ? dash.size : ({ mode: 'automatic' } as DashboardSize2)),
    auto: !saved && device === 'phone',
  };
  if (layout.root !== undefined) picked.root = layout.root;
  return picked;
}

interface RawSelection {
  field?: string | null;
  values?: readonly unknown[];
  tuples?: MarkTuple[];
}

function ZoneFilter({ sheetName, field }: { sheetName: string; field: string }) {
  const sheet = useStore((state) => state.workbook.sheets[sheetName]);
  const index = sheet
    ? sheet.filters.findIndex((filter) => filter.field.field === field)
    : -1;
  const filter = sheet && index >= 0 ? sheet.filters[index] : undefined;

  return filter?.show ? (
    <div className="dash-filter">
      <FilterCard filter={filter} index={index} sheetName={sheetName} />
    </div>
  ) : (
    <div className="dash-placeholder">No visible filter for {field}</div>
  );
}

export function DashboardView({
  name,
  chrome = true,
  device,
  markCommands = false,
}: {
  name: string;
  chrome?: boolean;
  device?: DeviceName | null;
  /** The server viewer: clicking marks of a sheet shows Keep Only / Exclude / Group Members / View Data. */
  markCommands?: boolean;
}) {
  const spec = useStore((state) => state.workbook.dashboards[name]);
  if (!spec) return <div>Dashboard not found</div>;
  return (
    <DashboardRuntime
      key={name}
      name={name}
      dashboard={asDashboard2(spec)}
      chrome={chrome}
      device={device}
      markCommands={markCommands}
    />
  );
}

function DashboardRuntime({
  dashboard: base,
  chrome,
  device: initialDevice,
  name,
  markCommands,
}: {
  name: string;
  dashboard: DashboardSpec2;
  chrome: boolean;
  device?: DeviceName | null;
  markCommands: boolean;
}) {
  const dashboard = useMemo(
    () => ({ ...base, actions: withUseAsFilter(base) }),
    [base],
  );
  const sheets = useStore((state) => state.workbook.sheets);
  const parameters = useStore((state) => state.workbook.parameters);
  // Like Tableau, the layout follows the device, not the window width: a narrow desktop window
  // still gets the desktop layout (scaled). The viewer picks phone only on phone-sized screens
  // and tablet only when the dashboard has a saved tablet layout.
  const [device, setDevice] = useState<DeviceName>(() => {
    if (initialDevice != null) return initialDevice;
    if (chrome) return deviceForWidth(window.innerWidth);
    const width = window.innerWidth;
    if (width <= 500) return 'phone';
    if (
      width < 1024 &&
      dashboard.deviceLayouts?.some((layout) => layout.device === 'tablet')
    ) {
      return 'tablet';
    }
    return 'desktop';
  });
  const [availableWidth, setAvailableWidth] = useState(window.innerWidth);
  const [windowHeight, setWindowHeight] = useState(window.innerHeight);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const sheetMinHeight = (sheetName: string): number =>
    (sheets[sheetName]?.marks as { type?: string } | undefined)?.type === 'text' ? 160 : 280;
  const picked = useMemo(
    () => pickLayout(dashboard, device, sheetMinHeight),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dashboard, device, sheets],
  );
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set(picked.zones.filter((zone) => zone.visible === false).map((zone) => zone.id)),
  );

  const viewport = useMemo(
    () =>
      device === 'desktop'
        ? { w: availableWidth, h: Math.max(0, windowHeight - 80) }
        : DEVICE_PRESETS[device],
    [availableWidth, device, windowHeight],
  );
  const layout = useMemo(
    () =>
      computeLayout2(
        { root: picked.root, zones: picked.zones, size: picked.size },
        viewport,
      ),
    [picked, viewport],
  );
  const pixelSize = useMemo(() => resolveSize(picked.size, viewport), [picked, viewport]);
  const visible = useMemo(
    () => visibleZones(picked.zones, hidden),
    [hidden, picked.zones],
  );
  const zoneById = useMemo(
    () => new Map(picked.zones.map((zone) => [zone.id, zone])),
    [picked.zones],
  );
  const [hoverSel, setHoverSel] = useState<Selection | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [downloadMenu, setDownloadMenu] = useState<{
    x: number;
    y: number;
    format: 'data' | 'crosstab';
    sheets: string[];
  } | null>(null);
  const [menuState, setMenuState] = useState<{ sel: Selection; x: number; y: number } | null>(null);
  const [menuPicks, setMenuPicks] = useState<{ index: number; sel: Selection }[]>([]);
  const [viewFilters, setViewFilters] = useState<Record<string, Filter[]>>({});
  const legendPick = useUi((state) => state.legendPick);
  const effects = useMemo(() => {
    const parts = [
      computeEffects(dashboard, selections, 'select'),
      ...menuPicks.map((p) =>
        computeEffects(
          { actions: [dashboard.actions[p.index]] },
          { [p.sel.sheet]: p.sel },
          'menu',
        ),
      ),
      computeEffects(dashboard, hoverSel ? { [hoverSel.sheet]: hoverSel } : {}, 'hover'),
      // A legend entry highlights its own sheet and, through Highlight actions, the others.
      computeEffects(
        { actions: dashboard.actions.filter((action) => action.type === 'highlight' && action.on === 'select') },
        legendPick ? { [legendPick.sheet]: { sheet: legendPick.sheet, field: legendPick.field, values: legendPick.values } } : {},
        'select',
      ),
    ];
    const merged: Effects = { filters: {}, highlights: {}, highlightTuples: {} };
    for (const part of parts) {
      for (const [sheet, list] of Object.entries(part.filters)) {
        merged.filters[sheet] = [...(merged.filters[sheet] ?? []), ...list];
      }
      Object.assign(merged.highlights, part.highlights);
      Object.assign(merged.highlightTuples, part.highlightTuples);
    }
    for (const [sheet, list] of Object.entries(viewFilters)) {
      merged.filters[sheet] = [...(merged.filters[sheet] ?? []), ...list];
    }
    const names = Array.from(
      new Set(
        dashboard.zones
          .filter((zone) => zone.type === 'sheet' && zone.sheet)
          .map((zone) => zone.sheet as string),
      ),
    );
    for (const [sheet, list] of Object.entries(propagatedFilters(sheets, names))) {
      merged.filters[sheet] = [...(merged.filters[sheet] ?? []), ...list];
    }
    return merged;
  }, [dashboard, selections, menuPicks, hoverSel, viewFilters, sheets, legendPick]);

  const onMenuPick = (id: string) => {
    const sel = menuState?.sel;
    if (!sel) return;
    if (id === 'keep' || id === 'exclude') {
      // Marks of several dimensions use the engine's tuples filter (exactly those combinations).
      const exact = tupleFilter(sel, id === 'exclude');
      const made: Filter[] = exact ? [exact] : (id === 'exclude' ? [{ field: sel.field, values: sel.values }] : keepOnlyTargets(sel))
        .flatMap((target) =>
          tooltipFilters({ [target.field]: target.values[0] }).map((filter) => ({
            ...filter,
            values: target.values,
            exclude: id === 'exclude',
          })),
        );
      setViewFilters((previous) => ({
        ...previous,
        [sel.sheet]: [...(previous[sel.sheet] ?? []), ...made],
      }));
      return;
    }

    const match = /^act:(\d+)$/.exec(id);
    if (!match) return;
    const index = Number(match[1]);
    const action = dashboard.actions[index];
    if (!action) return;

    setMenuPicks((previous) => {
      const next = [...previous];
      const existing = next.findIndex((pick) => pick.index === index);
      if (existing >= 0) {
        next[existing] = { index, sel };
      } else {
        next.push({ index, sel });
      }
      return next;
    });

    for (const effect of navEffects({ actions: [action] }, sel, 'menu')) {
      if (effect.kind === 'goto') {
        if (effect.mode === 'tab') activate(effect.sheet);
      } else {
        window.open(effect.url, '_blank', 'noopener,noreferrer');
      }
    }
  };

  useEffect(() => {
    const element = viewportRef.current;
    const onWindowResize = () => {
      setWindowHeight(window.innerHeight);
      if (typeof ResizeObserver === 'undefined') {
        setAvailableWidth(window.innerWidth);
      }
    };
    window.addEventListener('resize', onWindowResize);
    // Inside an iframe the first layout can happen before the frame has its final size:
    // watch the document element too and re-read the window size shortly after mount.
    const docObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => onWindowResize())
        : null;
    docObserver?.observe(document.documentElement);
    const timers = [60, 300, 1000].map((ms) => window.setTimeout(onWindowResize, ms));
    const cleanupExtra = () => {
      docObserver?.disconnect();
      timers.forEach((timer) => window.clearTimeout(timer));
    };

    if (element && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? 0;
        setAvailableWidth(width > 0 ? width : window.innerWidth);
      });
      observer.observe(element);
      const measured = element.getBoundingClientRect().width;
      if (measured > 0) setAvailableWidth(measured);
      return () => {
        observer.disconnect();
        cleanupExtra();
        window.removeEventListener('resize', onWindowResize);
      };
    }

    setAvailableWidth(window.innerWidth);
    return () => {
      cleanupExtra();
      window.removeEventListener('resize', onWindowResize);
    };
  }, []);

  const activate = (tab?: string) => {
    if (tab) useStore.getState().setActiveTab(tab);
  };

  const recordSelection = (sheet: string, raw: RawSelection) => {
    const selection: Selection = {
      sheet,
      field: raw.field ?? '',
      values: (raw.values ?? []).map((value) => String(value)),
      ...(raw.tuples?.length ? { tuples: raw.tuples } : {}),
    };
    setSelections((previous) => nextSelections(previous, selection, dashboard));
    window.dispatchEvent(
      new CustomEvent('chartlane:markselection', {
        detail: {
          sheet: selection.sheet,
          field: selection.field,
          values: selection.values,
          tuples: selection.tuples,
        },
      }),
    );

    const store = useStore.getState();
    for (const effect of paramEffects(dashboard, selection, 'select')) {
      const fallback = store.workbook.parameters.find(
        (item) => item.name === effect.param,
      )?.value;
      store.setParameterValue(effect.param, effect.value ?? fallback);
    }
    const setChanges = setEffects(dashboard, selection, 'select');
    if (setChanges.length) {
      store.setWorkbook({
        ...store.workbook,
        datasources: applySetMembers(
          store.workbook.datasources as unknown as Parameters<typeof applySetMembers>[0],
          setChanges,
        ) as unknown as typeof store.workbook.datasources,
      });
    }

    for (const effect of navEffects(dashboard, selection, 'select')) {
      if (effect.kind === 'goto') {
        if (effect.mode === 'tab') activate(effect.sheet);
        continue;
      }
      const features =
        effect.mode === 'popup'
          ? 'popup,width=800,height=600,noopener,noreferrer'
          : 'noopener,noreferrer';
      window.open(effect.url, '_blank', features);
    }
  };

  // Download button: the format chosen on the button, with the filters and selections in force now.
  const runDownload = (zone: Zone2) => {
    const sheetNames = Array.from(
      new Set(
        dashboard.zones
          .filter((item) => item.type === 'sheet' && item.sheet)
          .map((item) => item.sheet as string),
      ),
    );
    const serverId = serverWorkbookId();
    const plan = planDownload(zone, sheetNames, serverId !== null);
    if (plan.kind === 'server' && serverId !== null) {
      const current = quickFiltersJson(Object.values(effects.filters).flat());
      window.location.assign(serverApi.exportUrl(serverId, name, plan.format, current || undefined));
    } else if (plan.kind === 'print') {
      window.print();
    } else if (plan.kind === 'sheet') {
      void downloadSheetData(plan.sheet, plan.format, effects.filters[plan.sheet] ?? []);
    } else if (plan.kind === 'choose') {
      const box = document
        .querySelector(`[data-zone-id="${zone.id}"]`)
        ?.getBoundingClientRect();
      setDownloadMenu({
        x: box?.left ?? 40,
        y: box?.bottom ?? 40,
        format: plan.format,
        sheets: plan.sheets,
      });
    }
  };

  const renderBody = (zone: Zone2): ReactNode => {
    if (zone.type === 'sheet') {
      const sheetName = zone.sheet;
      if (!sheetName || !sheets[sheetName]) {
        return <div className="dash-placeholder">Sheet not found</div>;
      }
      return (
        <div className="dash-canvas" data-testid={`dash-canvas-${sheetName}`}>
          <Canvas
            sheetName={sheetName}
            showStatusBar={false}
            showTitle={zone.showTitle !== false}
            showCaption={zone.showCaption === true}
            extraFilters={effects.filters[sheetName] ?? []}
            highlight={
              effects.highlights[sheetName]?.length
                ? { values: effects.highlights[sheetName], tuples: effects.highlightTuples[sheetName] }
                : null
            }
            onSelect={(raw) => recordSelection(sheetName, raw)}
            markCommands={markCommands}
            onHover={(ev) => {
              if (!ev) {
                setHoverSel(null);
                return;
              }
              setHoverSel({ sheet: sheetName, field: ev.field, values: ev.values, ...(ev.tuples ? { tuples: ev.tuples } : {}) });
              setHoverPos({ x: ev.x, y: ev.y });
            }}
            onMenu={(ev) =>
              setMenuState({
                sel: { sheet: sheetName, field: ev.field, values: ev.values, ...(ev.tuples ? { tuples: ev.tuples } : {}) },
                x: ev.x,
                y: ev.y,
              })
            }
          />
        </div>
      );
    }

    if (zone.type === 'filter') {
      if (!zone.sheet || !zone.field) {
        return <div className="dash-placeholder">Filter not configured</div>;
      }
      return <ZoneFilter sheetName={zone.sheet} field={zone.field} />;
    }

    if (zone.type === 'parameter') {
      if (!zone.field) {
        return <div className="dash-placeholder">Parameter not configured</div>;
      }
      const parameter = parameters.find((item) => item.name === zone.field);
      return parameter ? (
        <div className="dash-parameter">
          <strong>{parameter.name}</strong>
          <ParameterControl parameter={parameter} />
        </div>
      ) : (
        <div className="dash-placeholder">No parameter available</div>
      );
    }

    if (zone.type === 'legend' && zone.sheet) {
      return <ZoneLegend sheetName={zone.sheet} />;
    }

    if (zone.type === 'legend') {
      return (
        <div className="dash-legend">
          <span className="dash-legend-swatch" aria-hidden="true" />
          <span>{zone.field ?? zone.sheet ?? zone.title ?? 'Legend'}</span>
        </div>
      );
    }

    return (
      <div className="dash-object">
        <ObjectBody
          zone={zone}
          hidden={hidden}
          onToggle={(id) => setHidden((current) => toggleHidden(current, id))}
          onNavigate={(target) => activate(target.sheet ?? target.dashboard)}
          tokens={{ 'Dashboard Name': name }}
          onDownload={(zone) => runDownload(zone)}
        />
      </div>
    );
  };

  const fitWidth =
    device === 'desktop' ? availableWidth : Math.min(availableWidth, viewport.w);
  const widthScale =
    pixelSize.w > 0
      ? Math.min(1, Math.max(0, fitWidth) / pixelSize.w)
      : 1;
  // The viewer (no toolbar) shows a fixed-size dashboard whole, like Tableau: fit to the window height too.
  const heightScale =
    !chrome && device === 'desktop' && pixelSize.h > 0 && windowHeight > 120
      ? Math.max(0.2, (windowHeight - 8) / pixelSize.h)
      : 1;
  const scale = Math.min(widthScale, heightScale);

  const tooltipSheet = hoverSel
    ? (sheets[hoverSel.sheet]?.marks as { tooltipSheet?: string | null } | undefined)?.tooltipSheet
    : null;
  const menuItems = menuState
    ? [
        ...dashboard.actions
          .map((action, index) => ({ action, index }))
          .filter(
            ({ action }) =>
              action.on === 'menu' && action.source.includes(menuState.sel.sheet),
          )
          .map(({ action, index }) => ({
            id: `act:${index}`,
            label: action.name || action.type,
          })),
        { id: 'keep', label: 'Keep only' },
        { id: 'exclude', label: 'Exclude' },
      ]
    : [];

  const dashboardTitle = (dashboard as { showTitle?: boolean }).showTitle === true;

  return (
    <div className="dash-view">
      {chrome && <div className="dash-toolbar" data-testid="dash-toolbar">
        <div className="dash-devices" role="group" aria-label="Preview device">
          {DEVICES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-label={`Preview ${item.id}`}
              aria-pressed={device === item.id}
              onClick={() => setDevice(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span data-testid="dash-size">
          {Math.round(pixelSize.w)}x{Math.round(pixelSize.h)}
        </span>
        {picked.auto && <span className="dash-auto">Automatic phone layout</span>}
      </div>}

      {dashboardTitle && (
        <div className="dash-title" data-testid="dash-title" style={{ padding: '8px 12px', fontSize: 20, fontWeight: 600 }}>
          {name}
        </div>
      )}

      <div
        className={device === 'desktop' ? 'dash-viewport' : 'dash-viewport dash-viewport--device'}
        ref={viewportRef}
        style={
          device === 'desktop'
            ? undefined
            : { maxWidth: DEVICE_PRESETS[device].w, maxHeight: Math.max(300, windowHeight - 110) }
        }
      >
        <div
          className="dash-scaler"
          style={
            !chrome && device === 'desktop'
              ? {
                  height: pixelSize.h * scale,
                  width: pixelSize.w * scale,
                  margin: '0 auto',
                }
              : { height: pixelSize.h * scale }
          }
        >
          <div
            className="dash-stage"
            data-testid="dash-stage"
            data-device={device}
            style={{
              width: pixelSize.w,
              height: pixelSize.h,
              transform: `scale(${scale})`,
            }}
          >
            {Object.keys(layout).map((id) => {
              const zone = zoneById.get(id);
              const rect = layout[id];
              if (!zone || !rect || !visible.has(id)) return null;
              if (
                zone.type === 'container' &&
                (id === 'root' || (!zone.background && !zone.border))
              ) {
                return null;
              }
              return (
                <ZoneFrame key={id} zone={zone} rect={rect}>
                  {renderBody(zone)}
                </ZoneFrame>
              );
            })}
          </div>
        </div>
      </div>
      {tooltipSheet && hoverSel && sheets[tooltipSheet] && (
        <VizTooltip
          sheet={tooltipSheet}
          dims={{ [hoverSel.field]: hoverSel.values[0] }}
          x={hoverPos.x}
          y={hoverPos.y}
        />
      )}
      {downloadMenu && (
        <MarkMenu
          x={downloadMenu.x}
          y={downloadMenu.y}
          items={downloadMenu.sheets.map((sheet) => ({ id: sheet, label: sheet }))}
          onPick={(sheet) =>
            void downloadSheetData(sheet, downloadMenu.format, effects.filters[sheet] ?? [])
          }
          onClose={() => setDownloadMenu(null)}
        />
      )}
      {menuState && (
        <MarkMenu
          x={menuState.x}
          y={menuState.y}
          items={menuItems}
          onPick={onMenuPick}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
}

/** A legend zone: the same resolved colours as the sheet it belongs to. */
function ZoneLegend({ sheetName }: { sheetName: string }) {
  const sheet = useStore((state) => state.workbook.sheets[sheetName]);
  const { result } = useSheetQuery(sheetName);
  if (!sheet) return <div className="dash-placeholder">Sheet not found</div>;
  return <LegendPanel sheet={sheet} result={result} readOnly sheetName={sheetName} />;
}
