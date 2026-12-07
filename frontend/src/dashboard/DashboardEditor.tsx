// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  DragEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { Plus, Trash2, X, Zap } from 'lucide-react';
import { Canvas } from '../components/Canvas';
import { ParameterControl } from '../calc/ParameterDialog';
import { FilterCard } from '../filters/FilterCard';
import { endDrag, startDrag } from '../dnd';
import { useUi } from '../uiStore';
import { useStore } from '../store';
import type {
  DashAction,
  DashboardSize,
  DashboardSpec,
  Filter,
  Workbook,
  Zone,
} from '../types';
import {
  addZoneTiled,
  applyAction,
  computeLayout,
  ensureRoot,
  moveZone,
  removeZoneTree,
} from './layout';
import type { LayoutEdge } from './layout';
import './DashboardEditor.css';
import { DashboardView } from './DashboardView';
import { SizePanel } from './SizePanel';
import { computeLayout2 } from './layout2';
import { LayoutTree } from './LayoutTree';
import { ZoneProps } from './ZoneProps';
import { ZoneToolbar } from './ZoneToolbar';
import type { ZoneMenuExtra } from './ZoneToolbar';
import { EditTextDialog } from './EditTextDialog';
import { ObjectDialog } from './ObjectDialog';
import { sheetDimensions, withQuickFilter } from './quickFilter';
import { OBJECT_PALETTE, newObjectZone } from './objects';
import { ObjectBody } from './ZoneObjects';
import { ActionsDialog } from './ActionsDialog';
import type { DashAction2, DashboardSize2, Zone2 } from './spec2';

const SHEET_MIME = 'application/x-chartlane-sheet';
const OBJECT_MIME = 'application/x-chartlane-object';
const ZONE_MIME = 'application/x-chartlane-zone';
const SPLITTER_SIZE = 6;

type ObjectType =
  | 'horizontal'
  | 'vertical'
  | 'text'
  | 'blank'
  | 'filter'
  | 'parameter'
  | 'legend'
  | 'image'
  | 'web'
  | 'button'
  | 'download'
  | 'extension';

type ZonePatch = Partial<Zone> & { weight?: number };
type WeightedZone = Zone & { weight?: number };

const DIALOG_OBJECTS = ['image', 'web', 'button', 'download'];

const OBJECTS: { type: ObjectType; label: string }[] = [
  { type: 'horizontal', label: 'Horizontal' },
  { type: 'vertical', label: 'Vertical' },
  { type: 'text', label: 'Text' },
  { type: 'blank', label: 'Blank' },
  { type: 'filter', label: 'Filter' },
  { type: 'parameter', label: 'Parameter' },
  { type: 'legend', label: 'Legend' },
  ...OBJECT_PALETTE.filter((item) =>
    ['image', 'web', 'button', 'download', 'extension'].includes(item.type),
  ).map((item) => ({ type: item.type as ObjectType, label: item.label })),
];

interface Selection {
  sheet: string;
  field: string;
  values: string[];
}

interface ActionEffects {
  filters: Record<string, Filter[]>;
  highlights: Record<string, string[]>;
}

function cloneDashboard(dash: DashboardSpec): DashboardSpec {
  return {
    ...dash,
    size: { ...dash.size },
    zones: dash.zones.map((zone) => ({
      ...zone,
      children: zone.children ? [...zone.children] : zone.children,
    })),
    actions: dash.actions.map((action) => ({
      ...action,
      source: [...action.source],
      targets: [...action.targets],
      fields: action.fields ? [...action.fields] : action.fields,
    })),
  };
}

function nextZoneId(dash: DashboardSpec, prefix: string): string {
  const ids = new Set(dash.zones.map((zone) => zone.id));
  let index = 1;
  while (ids.has(`${prefix}_${index}`)) index += 1;
  return `${prefix}_${index}`;
}

function zoneWeight(zone: Zone): number {
  const weight = (zone as WeightedZone).weight;
  return typeof weight === 'number' && Number.isFinite(weight) && weight >= 0
    ? weight
    : 1;
}

function startSidebarDrag(
  event: DragEvent<HTMLElement>,
  mime: string,
  value: string,
  kind: 'sheet' | 'object',
): void {
  // Dashboard drags have their own payloads and MIME types; they are not field
  // drags. Keep startDrag as the common native drag initialization point.
  const begin = startDrag as unknown as (
    dragEvent: DragEvent<HTMLElement>,
    payload: { kind: string; value: string },
  ) => void;
  begin(event, { kind, value });
  event.dataTransfer.setData(mime, value);
  event.dataTransfer.effectAllowed = 'copy';
}

function edgeFor(
  event: DragEvent<HTMLElement>,
  element: HTMLElement,
): LayoutEdge {
  // Only containers accept "inside"; over any other zone the nearest edge wins (like Tableau).
  const isContainer = element.dataset.zoneType === 'container';
  const fallback: LayoutEdge = isContainer ? 'inside' : 'bottom';
  const rect = element.getBoundingClientRect();
  if (
    !rect.width ||
    !rect.height ||
    (event.clientX === 0 && event.clientY === 0)
  ) {
    return fallback;
  }

  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  if (x <= 0.25) return 'left';
  if (x >= 0.75) return 'right';
  if (y <= 0.25) return 'top';
  if (y >= 0.75) return 'bottom';
  if (isContainer) return 'inside';
  const nearest = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ] as const;
  return nearest.reduce((best, item) => (item[1] < best[1] ? item : best))[0];
}

function DashboardEditorInner({ name }: { name: string }) {
  const workbook = useStore((state) => state.workbook);
  const setDashSize = useStore((state) => state.setDashSize);
  const updateZone = useStore((state) => state.updateZone);
  const addDashAction = useStore((state) => state.addDashAction);
  const removeDashAction = useStore((state) => state.removeDashAction);
  const dashboard = workbook.dashboards[name];

  const sheetNames = useMemo(() => {
    const ordered = workbook.order.filter((sheet) => workbook.sheets[sheet]);
    const remaining = Object.keys(workbook.sheets).filter(
      (sheet) => !ordered.includes(sheet),
    );
    return [...ordered, ...remaining];
  }, [workbook.order, workbook.sheets]);

  const normalized = useMemo(
    () => (dashboard ? ensureRoot(cloneDashboard(dashboard)) : null),
    [dashboard],
  );
  const layout = useMemo(() => {
    if (!normalized) return {};
    const legacy = computeLayout(normalized);
    const modern = computeLayout2(
      {
        root: 'root',
        zones: normalized.zones as unknown as Zone2[],
        size: normalized.size as unknown as DashboardSize2,
      },
      { w: 1200, h: 800 },
    );
    // v0.2 rules (padding, hidden zones, range size) win where the engine placed the zone.
    return Object.fromEntries(
      Object.entries(legacy).map(([id, rect]) => {
        const zone = normalized.zones.find((item) => item.id === id) as
          | Zone2
          | undefined;
        if (zone?.visible === false) return [id, { x: 0, y: 0, w: 0, h: 0 }];
        return [id, modern[id] ?? rect];
      }),
    ) as typeof legacy;
  }, [normalized]);

  const baseW =
    dashboard?.size.mode === 'automatic'
      ? 1200
      : Math.max(1, dashboard?.size.w ?? 800);
  const baseH =
    dashboard?.size.mode === 'automatic'
      ? 800
      : Math.max(1, dashboard?.size.h ?? 600);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [placement, setPlacement] = useState<'tiled' | 'floating'>('tiled');
  const [dropTarget, setDropTarget] = useState<{
    zoneId: string;
    edge: LayoutEdge;
  } | null>(null);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [actionsOpen, setActionsOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<'dashboard' | 'layout'>('dashboard');

  const [allActionsOpen, setAllActionsOpen] = useState(false);
  const presentation = useUi((state) => state.presentation);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingObject, setEditingObject] = useState<{ id: string; fresh: boolean } | null>(null);
  const [scale, setScale] = useState(1);
  const [sizeDraft, setSizeDraft] = useState(() => ({
    w: String(dashboard?.size.w ?? 800),
    h: String(dashboard?.size.h ?? 600),
  }));
  const [actionDraft, setActionDraft] = useState<{
    type: 'filter' | 'highlight' | 'url' | 'goto_sheet' | 'parameter' | 'set';
    url: string;
    targetMode: 'tab' | 'popup';
    param: string;
    set: string;
    source: string;
    target: string;
    field: string;
    on: 'hover' | 'select' | 'menu';
    clear: 'show_all' | 'keep' | 'exclude';
  }>(() => ({
    type: 'filter',
    url: '',
    targetMode: 'tab',
    param: workbook.parameters[0]?.name ?? '',
    set: '',
    source: sheetNames[0] ?? '',
    target: sheetNames[1] ?? sheetNames[0] ?? '',
    field: '',
    on: 'select',
    clear: 'show_all',
  }));

  const fitRef = useRef<HTMLDivElement>(null);
  const activePointerDrag = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const fit = () => {
      const element = fitRef.current;
      if (!element) return;
      const availableW = element.clientWidth - 32;
      const availableH = element.clientHeight - 32;
      const widthScale = availableW > 0 ? availableW / baseW : 1;
      const heightScale = availableH > 0 ? availableH / baseH : 1;
      setScale(Math.max(0.1, Math.min(1, widthScale, heightScale)));
    };

    fit();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', fit);
      return () => window.removeEventListener('resize', fit);
    }

    const observer = new ResizeObserver(fit);
    if (fitRef.current) observer.observe(fitRef.current);
    return () => observer.disconnect();
  }, [baseW, baseH]);

  useEffect(
    () => () => {
      activePointerDrag.current?.();
    },
    [],
  );

  useEffect(() => {
    setSizeDraft({
      w: String(dashboard?.size.w ?? 800),
      h: String(dashboard?.size.h ?? 600),
    });
  }, [dashboard?.size.w, dashboard?.size.h]);

  useEffect(() => {
    setActionDraft((current) => ({
      ...current,
      source: sheetNames.includes(current.source)
        ? current.source
        : sheetNames[0] ?? '',
      target: sheetNames.includes(current.target)
        ? current.target
        : sheetNames[1] ?? sheetNames[0] ?? '',
    }));
  }, [sheetNames]);

  useEffect(() => {
    activePointerDrag.current?.();
    setSelectedId(null);
    setSelections({});
    setActionsOpen(false);
    setDropTarget(null);
  }, [name]);

  // A drag can end without a drop on a zone (released outside, Escape, cancelled, invalid target):
  // clear the hover indicator and the shared drag payload on every end path so the next drop starts clean.
  useEffect(() => {
    const clearDrag = () => {
      setDropTarget(null);
      endDrag();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') clearDrag();
    };
    window.addEventListener('dragend', clearDrag, true);
    window.addEventListener('drop', clearDrag);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragend', clearDrag, true);
      window.removeEventListener('drop', clearDrag);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const actionEffects = useMemo<ActionEffects>(() => {
    const filters: Record<string, Filter[]> = {};
    const highlights: Record<string, string[]> = {};
    if (!dashboard) return { filters, highlights };

    for (const selection of Object.values(selections)) {
      for (const action of dashboard.actions) {
        if (action.on !== 'select') continue;
        const result = applyAction(dashboard, action, selection);
        for (const [target, values] of Object.entries(result.filters)) {
          filters[target] = values.length
            ? [...(filters[target] ?? []), ...values]
            : [];
        }
        for (const [target, values] of Object.entries(result.highlights)) {
          highlights[target] = values.length
            ? [...new Set([...(highlights[target] ?? []), ...values])]
            : [];
        }
      }
    }
    return { filters, highlights };
  }, [dashboard, selections]);

  if (!dashboard || !normalized) {
    return (
      <div
        className="dashboard-editor dashboard-editor--missing"
        data-testid="dashboard"
      >
        Dashboard “{name}” was not found.
      </div>
    );
  }

  // Dashboard edits go on the undo stack (setWorkbook would clear it).
  const commitWorkbook = (next: Workbook) => {
    const state = useStore.getState();
    useStore.setState({
      workbook: next,
      past: [...state.past, state.workbook].slice(-100),
      future: [],
      saved: false,
    });
  };

  const commitDashboard = (next: DashboardSpec) => {
    const current = useStore.getState().workbook;
    commitWorkbook({
      ...current,
      dashboards: { ...current.dashboards, [name]: next },
    });
  };

  const patchZone = (id: string, patch: ZonePatch) => {
    updateZone(name, id, patch);
  };

  const changeSize = (patch: Partial<DashboardSize>) => {
    setDashSize(name, { ...dashboard.size, ...patch });
  };

  const updateDimension = (key: 'w' | 'h', value: string) => {
    setSizeDraft((current) => ({ ...current, [key]: value }));
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const size = Math.round(parsed);
    changeSize(
      key === 'w' ? { mode: 'fixed', w: size } : { mode: 'fixed', h: size },
    );
  };

  const recordSelection = (
    sheet: string,
    raw: Record<string, unknown>,
  ) => {
    const values = Array.isArray(raw.values)
      ? raw.values
          .filter((value) => value !== null && value !== undefined)
          .map((value) => String(value))
      : [];

    setSelections((current) => {
      const previous = current[sheet];
      const actionField = dashboard.actions.find(
        (action) => action.on === 'select' && action.source.includes(sheet),
      )?.fields?.[0];
      const field =
        typeof raw.field === 'string'
          ? raw.field
          : previous?.field ?? actionField ?? '';
      return {
        ...current,
        [sheet]: { sheet, field, values },
      };
    });
  };

  const createZone = (
    kind: 'sheet' | 'object',
    value: string,
    targetId: string,
  ): Zone => {
    const target = normalized.zones.find((zone) => zone.id === targetId);
    const fallbackSheet = target?.sheet ?? sheetNames[0] ?? null;
    const type: Zone['type'] =
      kind === 'sheet'
        ? 'sheet'
        : value === 'horizontal' || value === 'vertical'
          ? 'container'
          : (value as Zone['type']);
    const zone: Zone = {
      id: nextZoneId(dashboard, kind === 'sheet' ? 'sheet' : value),
      type,
      sheet: null,
      field: null,
      text: null,
      direction:
        value === 'horizontal' || value === 'vertical' ? value : null,
      children: type === 'container' ? [] : null,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      floating: false,
    };

    if (kind === 'sheet') {
      zone.sheet = value;
    } else if (['image', 'web', 'button', 'download', 'extension'].includes(value)) {
      const extra: Partial<Zone2> = {};
      return {
        ...zone,
        ...newObjectZone(value as Zone2['type'], zone.id, extra),
      } as unknown as Zone;
    } else if (value === 'text') {
      zone.text = 'Text';
    } else if (value === 'filter') {
      const sheet = fallbackSheet ? workbook.sheets[fallbackSheet] : undefined;
      zone.sheet = fallbackSheet;
      zone.field =
        sheet?.filters.find((filter) => filter.show)?.field.field ??
        sheet?.filters[0]?.field.field ??
        null;
    } else if (value === 'parameter') {
      zone.field = workbook.parameters[0]?.name ?? null;
    } else if (value === 'legend') {
      zone.sheet = fallbackSheet;
    }
    return zone;
  };

  const addDroppedZone = (
    kind: 'sheet' | 'object',
    value: string,
    targetId: string,
    edge: LayoutEdge,
  ) => {
    const zone = createZone(kind, value, targetId);

    if (placement === 'floating') {
      const next = ensureRoot(cloneDashboard(dashboard));
      const w = Math.min(
        baseW,
        zone.type === 'sheet' ? 480 : zone.type === 'container' ? 400 : 280,
      );
      const h = Math.min(
        baseH,
        zone.type === 'sheet' ? 320 : zone.type === 'text' ? 120 : 220,
      );
      const offset = 24 + (next.zones.length % 5) * 16;
      zone.floating = true;
      zone.x = Math.max(0, Math.min(baseW - w, offset));
      zone.y = Math.max(0, Math.min(baseH - h, offset));
      zone.w = w;
      zone.h = h;
      next.zones.push(zone);
      commitDashboard(next);
    } else {
      const target = normalized.zones.find((item) => item.id === targetId);
      const next = addZoneTiled(
        cloneDashboard(dashboard),
        zone,
        target?.floating ? 'root' : targetId,
        target?.floating ? 'inside' : edge,
      );
      commitDashboard(next);
    }
    setSelectedId(zone.id);
    if (kind === 'object' && value === 'text') setEditingTextId(zone.id);
    if (kind === 'object' && DIALOG_OBJECTS.includes(value)) setEditingObject({ id: zone.id, fresh: true });
  };

  const handleDragOver = (
    event: DragEvent<HTMLElement>,
    zoneId: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDropTarget({
      zoneId,
      edge: edgeFor(event, event.currentTarget),
    });
  };

  const handleDrop = (event: DragEvent<HTMLElement>, targetId: string) => {
    event.preventDefault();
    event.stopPropagation();
    const hasPoint = event.clientX !== 0 || event.clientY !== 0;
    const edge =
      !hasPoint && dropTarget?.zoneId === targetId
        ? dropTarget.edge
        : edgeFor(event, event.currentTarget);
    setDropTarget(null);
    endDrag();

    const sheetValue = event.dataTransfer.getData(SHEET_MIME);
    const objectValue = event.dataTransfer
      .getData(OBJECT_MIME)
      .trim()
      .toLowerCase();
    const movingId = event.dataTransfer.getData(ZONE_MIME);

    if (sheetValue && workbook.sheets[sheetValue]) {
      addDroppedZone('sheet', sheetValue, targetId, edge);
      return;
    }
    if (OBJECTS.some((object) => object.type === objectValue)) {
      addDroppedZone('object', objectValue, targetId, edge);
      return;
    }
    if (movingId && normalized.zones.some((zone) => zone.id === movingId)) {
      commitDashboard(
        moveZone(cloneDashboard(dashboard), movingId, targetId, edge),
      );
      setSelectedId(movingId);
    }
  };

  const startZoneDrag = (
    event: DragEvent<HTMLElement>,
    zoneId: string,
  ) => {
    const target = event.target as HTMLElement;
    if (
      target.closest(
        'input, textarea, select, [contenteditable="true"], [data-dash-resize]',
      )
    ) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(ZONE_MIME, zoneId);
    event.dataTransfer.effectAllowed = 'move';
    event.stopPropagation();
  };

  const removeZoneById = (zoneId: string) => {
    commitDashboard(removeZoneTree(cloneDashboard(dashboard), zoneId));
    setSelectedId(null);
  };

  const updateZoneText = (zoneId: string, text: string) => {
    const next = cloneDashboard(dashboard);
    const zone = next.zones.find((item) => item.id === zoneId);
    if (!zone) return;
    zone.text = text;
    commitDashboard(next);
  };

  const beginPointerDrag = (
    event: ReactPointerEvent<HTMLElement>,
    onMove: (x: number, y: number) => void,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    activePointerDrag.current?.();

    function move(pointer: PointerEvent) {
      onMove(pointer.clientX, pointer.clientY);
    }

    function stop() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (activePointerDrag.current === stop) {
        activePointerDrag.current = null;
      }
    }

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    activePointerDrag.current = stop;
  };

  const startSplitDrag = (
    event: ReactPointerEvent<HTMLElement>,
    container: Zone,
    first: Zone,
    second: Zone,
  ) => {
    const containerRect = layout[container.id];
    if (!containerRect) return;
    const horizontal = container.direction === 'horizontal';
    const containerSize = horizontal ? containerRect.w : containerRect.h;
    if (containerSize <= 0) return;

    const start = horizontal ? event.clientX : event.clientY;
    const firstWeight = zoneWeight(first);
    const sum = Math.max(0.2, firstWeight + zoneWeight(second));
    const initialFirst = Math.max(0.1, Math.min(sum - 0.1, firstWeight));
    const dragScale = Math.max(0.1, scale);

    beginPointerDrag(event, (x, y) => {
      const position = horizontal ? x : y;
      const delta =
        (((position - start) / dragScale) / containerSize) * sum;
      const nextFirst = Math.max(
        0.1,
        Math.min(sum - 0.1, initialFirst + delta),
      );
      patchZone(first.id, { weight: nextFirst });
      patchZone(second.id, { weight: sum - nextFirst });
    });
  };

  const startFloatingResize = (
    event: ReactPointerEvent<HTMLElement>,
    zone: Zone,
  ) => {
    const startX = event.clientX;
    const startY = event.clientY;
    const startW = zone.w;
    const startH = zone.h;
    const dragScale = Math.max(0.1, scale);

    beginPointerDrag(event, (x, y) => {
      patchZone(zone.id, {
        w: Math.max(1, Math.round(startW + (x - startX) / dragScale)),
        h: Math.max(1, Math.round(startH + (y - startY) / dragScale)),
      });
    });
  };

  // 'Add Show/Hide Button': a small floating button at the zone's top right that toggles it.
  const addShowHideButton = (target: Zone) => {
    const rect = layout[target.id] ?? { x: target.x, y: target.y, w: target.w, h: target.h };
    const id = nextZoneId(dashboard, 'button');
    const button = {
      ...newObjectZone('button', id, {
        toggles: target.id,
        label: '▾',
        tooltip: 'Show/hide',
      }),
      floating: true,
      x: Math.max(0, Math.round(rect.x + rect.w - 28)),
      y: Math.max(0, Math.round(rect.y + 4)),
      w: 24,
      h: 24,
    };
    const next = ensureRoot(cloneDashboard(dashboard));
    next.zones.push(button as unknown as Zone);
    commitDashboard(next);
    setSelectedId(id);
  };

  // Pointer-based move for floating zones (the HTML5 drag only re-tiles a zone).
  const startFloatingMove = (
    event: ReactPointerEvent<HTMLElement>,
    zone: Zone,
  ) => {
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = zone.x;
    const originY = zone.y;
    const dragScale = Math.max(0.1, scale);

    beginPointerDrag(event, (x, y) => {
      const nextX = Math.round(originX + (x - startX) / dragScale);
      const nextY = Math.round(originY + (y - startY) / dragScale);
      patchZone(zone.id, {
        x: Math.max(0, Math.min(Math.max(0, baseW - zone.w), nextX)),
        y: Math.max(0, Math.min(Math.max(0, baseH - zone.h), nextY)),
      });
    });
  };

  const sourceDimensions = useMemo(() => {
    const sheet = workbook.sheets[actionDraft.source];
    if (!sheet) return [] as string[];
    const pills = [
      ...sheet.rows,
      ...sheet.columns,
      sheet.marks.color,
      ...sheet.marks.detail,
      ...sheet.marks.label,
      ...sheet.marks.tooltip,
    ];
    const names: string[] = [];
    for (const pill of pills) {
      if (pill && pill.agg === 'NONE' && !names.includes(pill.field)) {
        names.push(pill.field);
      }
    }
    return names;
  }, [workbook.sheets, actionDraft.source]);

  const effectiveParam = actionDraft.param || workbook.parameters[0]?.name || '';
  const needsTarget = ['filter', 'highlight', 'goto_sheet'].includes(actionDraft.type);
  const actionDraftReady =
    Boolean(actionDraft.source) &&
    (!needsTarget || Boolean(actionDraft.target)) &&
    (actionDraft.type !== 'url' || actionDraft.url.trim() !== '') &&
    (actionDraft.type !== 'parameter' || effectiveParam !== '') &&
    (actionDraft.type !== 'set' || actionDraft.set.trim() !== '');

  const submitAction = () => {
    const field = actionDraft.field.trim();
    if (!actionDraftReady) return;
    const base = {
      source: [actionDraft.source],
      on: actionDraft.on,
      fields: field ? [field] : [],
    };
    const t = actionDraft.type;
    const action =
      t === 'url'
        ? { ...base, type: t, targets: [], url: actionDraft.url.trim(), targetMode: actionDraft.targetMode }
        : t === 'goto_sheet'
          ? { ...base, type: t, targets: [actionDraft.target], clear: 'show_all' }
          : t === 'parameter'
            ? { ...base, type: t, targets: [], param: effectiveParam, clear: 'show_all' }
            : t === 'set'
              ? { ...base, type: t, targets: [], set: actionDraft.set.trim(), clear: 'show_all' }
              : { ...base, type: t, targets: [actionDraft.target], clear: actionDraft.clear };
    addDashAction(name, action as unknown as DashAction);
    setActionDraft((current) => ({ ...current, field: '', url: '', set: '' }));
  };

  const insertCompanionZone = (sheetZoneId: string, zone: Zone) => {
    const target = normalized.zones.find((item) => item.id === sheetZoneId);
    const next = addZoneTiled(
      cloneDashboard(dashboard),
      zone,
      target?.floating ? 'root' : sheetZoneId,
      target?.floating ? 'inside' : 'right',
    );
    commitDashboard(next);
    setSelectedId(zone.id);
  };

  const zoneMenuExtra = (zone: Zone): ZoneMenuExtra | undefined => {
    const sheetName = zone.sheet;
    const sheet = sheetName ? workbook.sheets[sheetName] : undefined;
    if (zone.type !== 'sheet' || !sheetName || !sheet) return undefined;
    const fieldList = useStore.getState().fields[sheet.datasource];
    const hasZone = (type: Zone['type'], key: 'field' | 'sheet', value: string) =>
      normalized.zones.some(
        (item) =>
          item.type === type &&
          item.sheet === sheetName &&
          (key === 'sheet' ? true : item.field === value),
      );
    const colorField = sheet.marks.color?.field;
    return {
      filters: sheetDimensions(sheet, fieldList).map((field) => ({
        name: field,
        checked: hasZone('filter', 'field', field),
      })),
      legends: colorField
        ? [{ name: colorField, checked: hasZone('legend', 'sheet', colorField) }]
        : [],
      parameters: workbook.parameters.map((parameter) => ({
        name: parameter.name,
        checked: normalized.zones.some(
          (item) => item.type === 'parameter' && item.field === parameter.name,
        ),
      })),
      onFilter: (field) => {
        const info = fieldList?.find((item) => item.name === field);
        commitWorkbook({
          ...workbook,
          sheets: {
            ...workbook.sheets,
            [sheetName]: { ...sheet, filters: withQuickFilter(sheet, field, info) },
          },
        });
        if (hasZone('filter', 'field', field)) return;
        const created = createZone('object', 'filter', zone.id);
        created.sheet = sheetName;
        created.field = field;
        created.id = nextZoneId(dashboard, 'filter');
        insertCompanionZone(zone.id, created);
      },
      onLegend: (field) => {
        if (hasZone('legend', 'sheet', field)) return;
        const created = createZone('object', 'legend', zone.id);
        created.sheet = sheetName;
        created.field = field;
        insertCompanionZone(zone.id, created);
      },
      onParameter: (parameterName) => {
        if (normalized.zones.some((item) => item.type === 'parameter' && item.field === parameterName)) return;
        const created = createZone('object', 'parameter', zone.id);
        created.field = parameterName;
        insertCompanionZone(zone.id, created);
      },
    };
  };

  const renderZoneBody = (zone: Zone) => {
    if (zone.type === 'sheet') {
      const sheetName = zone.sheet;
      if (!sheetName || !workbook.sheets[sheetName]) {
        return <div className="dash-placeholder">Sheet not found</div>;
      }
      const highlight = actionEffects.highlights[sheetName] ?? [];
      return (
        <Canvas
          sheetName={sheetName}
          showStatusBar={false}
          extraFilters={actionEffects.filters[sheetName] ?? []}
          highlight={highlight.length ? { values: highlight } : null}
          onSelect={(selection) => recordSelection(sheetName, selection)}
        />
      );
    }

    if (zone.type === 'filter') {
      const sheet = zone.sheet ? workbook.sheets[zone.sheet] : undefined;
      const index = sheet
        ? zone.field
          ? sheet.filters.findIndex(
              (filter) => filter.field.field === zone.field,
            )
          : sheet.filters.findIndex((filter) => filter.show)
        : -1;
      const filter = sheet && index >= 0 ? sheet.filters[index] : undefined;
      return filter?.show ? (
        <div className="dash-filter">
          <FilterCard filter={filter} index={index} sheetName={zone.sheet ?? undefined} />
        </div>
      ) : (
        <div className="dash-placeholder">
          {zone.field
            ? `No visible filter for ${zone.field}`
            : 'No filter available'}
        </div>
      );
    }

    if (zone.type === 'parameter') {
      const parameter =
        workbook.parameters.find((item) => item.name === zone.field) ??
        (!zone.field ? workbook.parameters[0] : undefined);
      return parameter ? (
        <div className="dash-parameter">
          <strong>{parameter.name}</strong>
          <ParameterControl parameter={parameter} />
        </div>
      ) : (
        <div className="dash-placeholder">No parameter available</div>
      );
    }

    if (zone.type === 'text') {
      return (
        <div
          className="dash-text"
          data-testid={`dash-text-${zone.id}`}
          style={{ height: '100%' }}
          title="Double-click to edit"
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditingTextId(zone.id);
          }}
        >
          <ObjectBody
            zone={zone as unknown as Zone2}
            hidden={new Set<string>()}
            onToggle={() => undefined}
            onNavigate={() => undefined}
            onDownload={() => undefined}
            tokens={{ 'Dashboard Name': name }}
          />
        </div>
      );
    }

    if (zone.type === 'legend') {
      const sheet = zone.sheet ? workbook.sheets[zone.sheet] : undefined;
      return (
        <div className="dash-legend">
          <strong>Legend</strong>
          <span>{sheet?.title || zone.sheet || 'No sheet'}</span>
          <div className="dash-legend__swatches" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <small>{sheet?.marks.color?.field ?? 'Color'}</small>
        </div>
      );
    }

    if (zone.type === 'container') {
      if (zone.id === 'root' && !(zone.children ?? []).length) {
        return <div className="dash-empty">Drop a sheet or object here</div>;
      }
      if (!(zone.children ?? []).length) {
        return (
          <div
            className="dash-placeholder"
            title={`${zone.direction === 'horizontal' ? 'Horizontal' : 'Vertical'} container`}
          >
            Drop sheets or objects here
          </div>
        );
      }
    }

    return (
      <div
        style={{ height: '100%' }}
        onDoubleClick={
          DIALOG_OBJECTS.includes(zone.type)
            ? (event) => {
                event.stopPropagation();
                setEditingObject({ id: zone.id, fresh: false });
              }
            : undefined
        }
      >
        <ObjectBody
          zone={zone as unknown as Zone2}
          hidden={new Set<string>()}
          onToggle={() => undefined}
          onNavigate={() => undefined}
          onDownload={() => undefined}
        />
      </div>
    );
  };

  const zonesToRender = [
    ...normalized.zones.filter((zone) => !zone.floating),
    ...normalized.zones.filter((zone) => zone.floating),
  ];
  const byId = new Map(normalized.zones.map((zone) => [zone.id, zone]));
  const splitters = normalized.zones.flatMap((container) => {
    if (container.type !== 'container' || !layout[container.id]) return [];
    const tiled = (container.children ?? [])
      .map((id) => byId.get(id))
      .filter(
        (zone): zone is Zone =>
          Boolean(zone && !zone.floating && layout[zone.id]),
      );
    return tiled.slice(0, -1).map((first, index) => ({
      container,
      first,
      second: tiled[index + 1]!,
    }));
  });

  return (
    <div className="dashboard-editor" data-testid="dashboard">
      {!presentation && (
      <aside className="dash-sidebar" data-testid="dash-left-pane">
        <div role="tablist" aria-label="Dashboard or Layout" style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
          {(['dashboard', 'layout'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={leftTab === tab}
              data-testid={`dash-tab-${tab}`}
              style={{ flex: 1, padding: '4px 8px', border: '1px solid #ccc', background: leftTab === tab ? '#e8f0f8' : '#fff', cursor: 'pointer' }}
              onClick={() => setLeftTab(tab)}
            >
              {tab === 'dashboard' ? 'Dashboard' : 'Layout'}
            </button>
          ))}
        </div>
        {leftTab === 'dashboard' && (<>
        <section className="dash-sidebar__section">
          <h2>Sheets</h2>
          <div className="dash-sheet-list">
            {sheetNames.map((sheetName) => (
              <div
                key={sheetName}
                className="dash-sheet-tile"
                data-testid={`dash-sheet-${sheetName}`}
                draggable
                onDragStart={(event) =>
                  startSidebarDrag(event, SHEET_MIME, sheetName, 'sheet')
                }
                onDragEnd={() => {
                  setDropTarget(null);
                  endDrag();
                }}
              >
                {sheetName}
              </div>
            ))}
            {!sheetNames.length && (
              <div className="dash-sidebar__empty">No sheets</div>
            )}
          </div>
        </section>

        <section className="dash-sidebar__section">
          <h2>Objects</h2>
          <div className="dash-object-grid">
            {OBJECTS.map((object) => (
              <div
                key={object.type}
                className="dash-object-tile"
                data-testid={`dash-object-${object.type}`}
                draggable
                onDragStart={(event) =>
                  startSidebarDrag(event, OBJECT_MIME, object.type, 'object')
                }
                onDragEnd={() => {
                  setDropTarget(null);
                  endDrag();
                }}
              >
                {object.label}
              </div>
            ))}
          </div>
        </section>

        <section className="dash-sidebar__section">
          <h2>Size</h2>
          <SizePanel
            size={dashboard.size as unknown as DashboardSize2}
            onChange={(size) => setDashSize(name, size as unknown as DashboardSize)}
          />
          <label style={{ display: 'block', marginTop: 8 }}>
            <input
              type="checkbox"
              data-testid="dash-show-title"
              checked={(dashboard as { showTitle?: boolean }).showTitle === true}
              onChange={(event) =>
                commitWorkbook({
                  ...workbook,
                  dashboards: { ...workbook.dashboards, [name]: { ...dashboard, showTitle: event.target.checked } },
                })
              }
            />{' '}
            Show dashboard title
          </label>
        </section>
        </>)}

        {leftTab === 'layout' && (<>
        <section className="dash-sidebar__section">
          <h2>Layout</h2>
          <LayoutTree
            zones={normalized.zones as unknown as Zone2[]}
            root="root"
            selectedId={selectedId}
            hidden={new Set<string>()}
            onSelect={(id) => setSelectedId(id === 'root' ? null : id)}
            onToggleVisible={(id) => {
              const zone = normalized.zones.find((item) => item.id === id) as
                | Zone2
                | undefined;
              patchZone(id, { visible: zone?.visible === false } as ZonePatch);
            }}
          />
        </section>

        </>)}

        {selectedId && normalized.zones.find((item) => item.id === selectedId) && (
          <section className="dash-sidebar__section" data-testid="dash-zone-props">
            <h2>Properties</h2>
            <ZoneProps
              zone={normalized.zones.find((item) => item.id === selectedId) as unknown as Zone2}
              zones={normalized.zones as unknown as Zone2[]}
              sheets={sheetNames}
              onChange={(patch) => patchZone(selectedId, patch as unknown as ZonePatch)}
            />
          </section>
        )}

        <section className="dash-sidebar__section">
          <h2>New items</h2>
          <div
            className="dash-placement"
            role="group"
            aria-label="New item layout"
          >
            {(['tiled', 'floating'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={placement === mode}
                className={placement === mode ? 'is-active' : ''}
                onClick={() => setPlacement(mode)}
              >
                {mode === 'tiled' ? 'Tiled' : 'Floating'}
              </button>
            ))}
          </div>
        </section>
      </aside>
      )}

      <main className="dash-main">
        <header className="dash-header">
          <h1>{name}</h1>
          <button
            type="button"
            className="dash-actions-button"
            data-testid="dash-actions-button"
            aria-expanded={actionsOpen}
            onClick={() => setActionsOpen((open) => !open)}
          >
            <Zap size={14} aria-hidden="true" />
            Actions
          </button>
        </header>

        <div className="dash-fit" ref={fitRef}>
          <div
            className="dash-scaler"
            style={{ width: baseW * scale, height: baseH * scale }}
          >
            <div
              className="dash-surface"
              data-testid="dash-surface"
              style={{
                width: baseW,
                height: baseH,
                transform: `scale(${scale})`,
              }}
              onClick={() => setSelectedId(null)}
              onDragOver={(event) => handleDragOver(event, 'root')}
              onDrop={(event) => handleDrop(event, 'root')}
              onDragLeave={() => setDropTarget(null)}
            >
              {zonesToRender.map((zone) => {
                const rect = layout[zone.id] ?? {
                  x: zone.x,
                  y: zone.y,
                  w: zone.w,
                  h: zone.h,
                };
                const selected = selectedId === zone.id && zone.id !== 'root';
                const classes = [
                  'dash-zone',
                  `dash-zone--${zone.type}`,
                  zone.id === 'root' ? 'dash-zone--root' : '',
                  zone.floating ? 'dash-zone--floating' : '',
                  selected ? 'dash-zone--selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <div
                    key={zone.id}
                    className={classes}
                    data-testid={`dash-zone-${zone.id}`}
                    data-zone-type={zone.type}
                    draggable={zone.id !== 'root' && !zone.floating}
                    style={{
                      left: rect.x,
                      top: rect.y,
                      width: rect.w,
                      height: rect.h,
                      zIndex:
                        zone.id === 'root'
                          ? 0
                          : zone.floating
                            ? 4
                            : zone.type === 'container'
                              ? 1
                              : 2,
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedId(zone.id === 'root' ? null : zone.id);
                    }}
                    onDragStart={(event) => startZoneDrag(event, zone.id)}
                    onDragEnd={() => {
                      setDropTarget(null);
                      endDrag();
                    }}
                    onDragOver={(event) => handleDragOver(event, zone.id)}
                    onDrop={(event) => handleDrop(event, zone.id)}
                    onDragLeave={() => setDropTarget(null)}
                  >
                    <div className="dash-zone__content">
                      {renderZoneBody(zone)}
                    </div>

                    {zone.floating && (
                      <div
                        className="dash-resize-handle"
                        data-testid={`dash-resize-${zone.id}`}
                        data-dash-resize="floating"
                        role="separator"
                        aria-label={`Resize zone ${zone.id}`}
                        onPointerDown={(event) =>
                          startFloatingResize(event, zone)
                        }
                      />
                    )}

                    {zone.id !== 'root' && (
                      <ZoneToolbar
                        zone={zone as unknown as Zone2}
                        onPatch={(patch) => {
                          // Floating a tiled zone keeps its current place and size.
                          const rect = layout[zone.id];
                          const floatNow = (patch as { floating?: boolean }).floating === true && !zone.floating;
                          patchZone(
                            zone.id,
                            (floatNow && rect
                              ? {
                                  ...patch,
                                  x: Math.round(rect.x),
                                  y: Math.round(rect.y),
                                  w: Math.max(1, Math.round(rect.w)),
                                  h: Math.max(1, Math.round(rect.h)),
                                }
                              : patch) as unknown as ZonePatch,
                          );
                        }}
                        onRemove={() => removeZoneById(zone.id)}
                        onAddShowHide={() => addShowHideButton(zone)}
                        extra={zoneMenuExtra(zone)}
                        onGripPointerDown={
                          zone.floating
                            ? (pointerEvent) => startFloatingMove(pointerEvent, zone)
                            : undefined
                        }
                      />
                    )}

                    {dropTarget?.zoneId === zone.id && (
                      <div
                        className={`dash-drop-indicator dash-drop-indicator--${dropTarget.edge}`}
                        data-testid="dash-drop-indicator"
                      />
                    )}
                  </div>
                );
              })}

              {splitters.map(({ container, first, second }) => {
                const firstRect = layout[first.id];
                if (!firstRect) return null;
                const horizontal = container.direction === 'horizontal';
                return (
                  <div
                    key={`${container.id}:${first.id}`}
                    className={`dash-splitter dash-splitter--${
                      horizontal ? 'col' : 'row'
                    }`}
                    data-testid={`dash-splitter-${first.id}`}
                    data-dash-resize="splitter"
                    role="separator"
                    aria-label={`Resize ${first.id} and ${second.id}`}
                    aria-orientation={horizontal ? 'vertical' : 'horizontal'}
                    style={{
                      left: horizontal
                        ? firstRect.x + firstRect.w
                        : firstRect.x,
                      top: horizontal
                        ? firstRect.y
                        : firstRect.y + firstRect.h,
                      width: horizontal ? SPLITTER_SIZE : firstRect.w,
                      height: horizontal ? firstRect.h : SPLITTER_SIZE,
                      zIndex: 6,
                    }}
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) =>
                      startSplitDrag(event, container, first, second)
                    }
                  />
                );
              })}
            </div>
          </div>
        </div>

        {editingTextId && (() => {
          const editing = normalized.zones.find((item) => item.id === editingTextId);
          return editing ? (
            <EditTextDialog
              zone={editing as unknown as Zone2}
              onSave={(patch) => patchZone(editing.id, patch as unknown as ZonePatch)}
              onClose={() => setEditingTextId(null)}
            />
          ) : null;
        })()}

        {editingObject && (() => {
          const editing = normalized.zones.find((item) => item.id === editingObject.id);
          return editing ? (
            <ObjectDialog
              zone={editing as unknown as Zone2}
              sheets={sheetNames}
              dashboards={Object.keys(workbook.dashboards).filter((item) => item !== name)}
              zones={normalized.zones as unknown as Zone2[]}
              onSave={(patch) => {
                patchZone(editing.id, patch as unknown as ZonePatch);
                setEditingObject(null);
              }}
              onCancel={() => {
                if (editingObject.fresh) removeZoneById(editing.id);
                setEditingObject(null);
              }}
            />
          ) : null;
        })()}

        {allActionsOpen && (
          <ActionsDialog
            actions={dashboard.actions as unknown as DashAction2[]}
            sheets={sheetNames}
            parameters={workbook.parameters.map((item) => item.name)}
            onChange={(next) =>
              commitWorkbook({
                ...workbook,
                dashboards: {
                  ...workbook.dashboards,
                  [name]: {
                    ...dashboard,
                    actions: next as unknown as DashboardSpec['actions'],
                  },
                },
              })
            }
            onClose={() => setAllActionsOpen(false)}
          />
        )}

        {actionsOpen && (
          <section
            className="dash-actions-panel"
            data-testid="dash-actions-panel"
            aria-label="Dashboard actions"
          >
            <header>
              <h2>Actions</h2>
              <button
                type="button"
                data-testid="dash-all-actions"
                onClick={() => setAllActionsOpen(true)}
              >
                All action types…
              </button>
              <button
                type="button"
                data-testid="dash-actions-close"
                aria-label="Close actions"
                onClick={() => setActionsOpen(false)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </header>

            <form
              data-testid="dash-action-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitAction();
              }}
            >
              <label>
                Type
                <select
                  data-testid="dash-action-type"
                  value={actionDraft.type}
                  onChange={(event) =>
                    setActionDraft((current) => ({
                      ...current,
                      type: event.target.value as typeof actionDraft.type,
                    }))
                  }
                >
                  <option value="filter">Filter</option>
                  <option value="highlight">Highlight</option>
                  <option value="url">Go to URL</option>
                  <option value="goto_sheet">Go to Sheet</option>
                  <option value="parameter">Change Parameter</option>
                  <option value="set">Change Set Values</option>
                </select>
              </label>

              <label>
                Source
                <select
                  data-testid="dash-action-source"
                  value={actionDraft.source}
                  onChange={(event) =>
                    setActionDraft((current) => ({
                      ...current,
                      source: event.target.value,
                    }))
                  }
                >
                  {sheetNames.map((sheetName) => (
                    <option key={sheetName} value={sheetName}>
                      {sheetName}
                    </option>
                  ))}
                </select>
              </label>

              {needsTarget && (
              <label>
                {actionDraft.type === 'goto_sheet' ? 'Target sheet' : 'Target'}
                <select
                  data-testid="dash-action-target"
                  value={actionDraft.target}
                  onChange={(event) =>
                    setActionDraft((current) => ({
                      ...current,
                      target: event.target.value,
                    }))
                  }
                >
                  {sheetNames.map((sheetName) => (
                    <option key={sheetName} value={sheetName}>
                      {sheetName}
                    </option>
                  ))}
                </select>
              </label>
              )}

              {actionDraft.type === 'url' && (
                <>
                  <label>
                    URL
                    <input
                      data-testid="dash-action-url"
                      type="text"
                      autoComplete="off"
                      placeholder="https://example.com/?q=<Field>"
                      value={actionDraft.url}
                      onChange={(event) => {
                        const value = event.target.value;
                        setActionDraft((current) => ({ ...current, url: value }));
                      }}
                    />
                  </label>
                  <label>
                    Open in
                    <select
                      data-testid="dash-action-url-mode"
                      value={actionDraft.targetMode}
                      onChange={(event) => {
                        const value = event.target.value as 'tab' | 'popup';
                        setActionDraft((current) => ({ ...current, targetMode: value }));
                      }}
                    >
                      <option value="tab">New browser tab</option>
                      <option value="popup">Web page zone</option>
                    </select>
                  </label>
                </>
              )}

              {actionDraft.type === 'parameter' && (
                <label>
                  Parameter
                  <select
                    data-testid="dash-action-param"
                    value={effectiveParam}
                    onChange={(event) => {
                      const value = event.target.value;
                      setActionDraft((current) => ({ ...current, param: value }));
                    }}
                  >
                    {workbook.parameters.length === 0 && <option value="">No parameters available</option>}
                    {workbook.parameters.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {actionDraft.type === 'set' && (
                <label>
                  Set
                  <input
                    data-testid="dash-action-set"
                    type="text"
                    autoComplete="off"
                    value={actionDraft.set}
                    onChange={(event) => {
                      const value = event.target.value;
                      setActionDraft((current) => ({ ...current, set: value }));
                    }}
                  />
                </label>
              )}

              <label>
                Field
                <select
                  data-testid="dash-action-field"
                  value={actionDraft.field}
                  onChange={(event) =>
                    setActionDraft((current) => ({
                      ...current,
                      field: event.target.value,
                    }))
                  }
                >
                  <option value="">All fields</option>
                  {sourceDimensions.map((fieldName) => (
                    <option key={fieldName} value={fieldName}>
                      {fieldName}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Run action on
                <select
                  data-testid="dash-action-on"
                  value={actionDraft.on}
                  onChange={(event) =>
                    setActionDraft((current) => ({
                      ...current,
                      on: event.target.value as 'hover' | 'select' | 'menu',
                    }))
                  }
                >
                  <option value="hover">Hover</option>
                  <option value="select">Select</option>
                  <option value="menu">Menu</option>
                </select>
              </label>

              {['filter', 'highlight'].includes(actionDraft.type) && (
              <label>
                Clearing the selection will
                <select
                  data-testid="dash-action-clear"
                  value={actionDraft.clear}
                  onChange={(event) =>
                    setActionDraft((current) => ({
                      ...current,
                      clear: event.target.value as 'show_all' | 'keep' | 'exclude',
                    }))
                  }
                >
                  <option value="show_all">Show all values</option>
                  <option value="keep">Leave the filter</option>
                  <option value="exclude">Exclude all values</option>
                </select>
              </label>
              )}

              <button
                type="submit"
                className="dash-primary-button"
                data-testid="dash-action-add"
                disabled={!actionDraftReady}
              >
                <Plus size={14} aria-hidden="true" />
                Add action
              </button>
            </form>

            <div
              className="dash-action-list"
              data-testid="dash-action-list"
            >
              {dashboard.actions.map((action, index) => (
                <div
                  className="dash-action-row"
                  data-testid={`dash-action-${index}`}
                  key={`${action.type}-${index}`}
                >
                  <span>
                    {{
                      filter: 'Filter',
                      highlight: 'Highlight',
                      url: 'Go to URL',
                      goto_sheet: 'Go to Sheet',
                      parameter: 'Change Parameter',
                      set: 'Change Set Values',
                    }[action.type as string] ?? 'URL'}
                    : {action.source.join(', ')}
                    {action.targets.length ? ` → ${action.targets.join(', ')}` : ''}
                    {(action as { url?: string }).url ? ` → ${(action as { url?: string }).url}` : ''}
                    {(action as { param?: string }).param ? ` → ${(action as { param?: string }).param}` : ''}
                    {(action as { set?: string }).set ? ` → ${(action as { set?: string }).set}` : ''}
                    {action.fields?.length
                      ? ` (${action.fields.join(', ')})`
                      : ''}
                  </span>
                  <button
                    type="button"
                    data-testid={`dash-action-remove-${index}`}
                    aria-label={`Remove action ${index + 1}`}
                    title="Remove action"
                    onClick={() => removeDashAction(name, index)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
              {!dashboard.actions.length && (
                <div className="dash-actions-empty">No actions</div>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export function DashboardEditor({ name }: { name: string }) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="dashboard-shell">
      <div className="dashboard-shell__bar">
        <button
          type="button"
          data-testid="dash-preview-toggle"
          aria-pressed={preview}
          onClick={() => setPreview((value) => !value)}
        >
          {preview ? 'Edit' : 'Preview'}
        </button>
      </div>
      {preview ? <DashboardView name={name} /> : <DashboardEditorInner name={name} />}
    </div>
  );
}
