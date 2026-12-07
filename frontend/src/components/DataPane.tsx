// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { FormatDialog } from '../dialogs/FormatDialog';
import { CustomDateDialog } from '../dialogs/CustomDateDialog';
import { DateFieldPropsDialog } from '../dialogs/DateFieldPropsDialog';
import { CombinedSetDialog } from '../dialogs/CombinedSetDialog';
import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';
import {
  Calendar,
  Database,
  Equal,
  Globe,
  Hash,
  Plus,
  Search,
  ToggleLeft,
  Type,
} from 'lucide-react';
import { connectDatasource, createDatasourceFromQuery, getDatasourceRelation, getFields, listDatasources, previewDatasourceQuery } from '../api';
import { fetchFilterValues, fetchWorkbookFields } from '../authoringApi';
import { endDrag, getDragging, startDrag } from '../dnd';
import { recordCountName } from '../recordCount';
import { useStore } from '../store';
import { MEASURE_NAMES, MEASURE_VALUES } from '../types';
import type { Calc, Datasource, Field, Hierarchy } from '../types';
import { CustomSqlDialog } from '../dialogs/CustomSqlDialog';
import { FieldPropsDialog } from '../dialogs/FieldPropsDialog';
import { AnalyticsPane } from './AnalyticsPane';
import { FormatPane } from './FormatPane';
import { FolderList } from './FolderList';
import { placeFields } from '../doubleClick';
import { LinkIcon } from './LinkIcon';
import { addSecondary, linkState, role as blendRole, toggleLink } from '../blendModel';
import { FieldDialogs } from './FieldDialogs';
import { ReplaceSourceDialog } from './ReplaceSourceDialog';
import { BlendDialog, RenameSourceDialog } from './SourceDialogs';
import { PublishDialog } from '../desktop/PublishDialog';
import { createDatasource as createConnectDatasource, previewData } from '../datasource/api';
import type { ConnectionForm, PreviewResult } from '../datasource/types';
import { closeSource, copySource, duplicateSource, pasteSource, replaceSource } from '../datasource/sourceActions';
import type { SourceClip } from '../datasource/sourceActions';
import { blankSheetTakesSource, sheetFollowsPick, withNewSource } from '../sheetSource';
import { useUi } from '../uiStore';
import './DataPane.css';

export interface DataPaneProps {
  onEditCalc: (calc: Calc) => void;
  onNewCalc: () => void;
  onNewParameter: () => void;
  onEditPublished?: (publishedId: string) => void;
  /** Opens the Data Source tab for this source (Edit Data Source…). */
  onEditSource?: (id: string) => void;
}

// Copy Data Source puts the source here; Paste Data Source adds it (also to another workbook).
let sourceClip: SourceClip | null = null;

type DerivedKind = 'group' | 'set' | 'bin';
type DialogKind = 'alias' | 'hierarchy' | DerivedKind;
type PaneTab = 'data' | 'analytics' | 'format';

interface CustomSqlSubmission {
  kind: 'postgres' | 'mysql' | 'trino' | 'duckdb';
  url: string;
  sql: string;
  mode: 'extract' | 'live';
  name: string;
  useCurrent?: boolean;
}

interface Entry {
  field: Field;
  label: string;
  calc?: Calc;
  normal?: boolean;
  testid?: string;
  indented?: boolean;
  italic?: boolean;
  derived?: { kind: DerivedKind; field: string };
}

type MenuState =
  | { kind: 'add'; x: number; y: number; blank?: boolean }
  | { kind: 'calc'; x: number; y: number; calc: Calc }
  | { kind: 'field'; x: number; y: number; field: Field }
  | { kind: 'hierarchy'; x: number; y: number; name: string }
  | { kind: 'folder'; x: number; y: number; name: string }
  | { kind: 'parameter'; x: number; y: number; name: string }
  | { kind: 'view'; x: number; y: number }
  | { kind: 'source'; x: number; y: number }
  | {
      kind: DerivedKind;
      x: number;
      y: number;
      name: string;
      field: string;
    };

const AGGREGATE_FORMULA =
  /\b(?:SUM|AVG|MIN|MAX|COUNT|COUNTD|MEDIAN|ATTR)\s*\(/i;

const GEO_ROLES: Array<[string, string | null]> = [
  ['None', null],
  ['Country/Region', 'country'],
  ['State/Province', 'state'],
  ['County', 'county'],
  ['City', 'city'],
  ['ZIP Code/Postcode', 'zip'],
  ['Latitude', 'latitude'],
  ['Longitude', 'longitude'],
];

function calcField(calc: Calc): Field {
  const role: Field['role'] = AGGREGATE_FORMULA.test(calc.formula)
    ? 'measure'
    : 'dimension';
  return {
    name: calc.name,
    type: role === 'measure' ? 'real' : 'string',
    role,
    // Already aggregated: used as is, never wrapped in SUM().
    ...(calc.isAggregate ?? role === 'measure' ? { aggregate: true } : {}),
  };
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'Failed to load data.';
}

function customSqlErrorText(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error) {
    return error;
  }
  return 'Failed to create custom SQL data source.';
}

function isLegacyOnlyFieldApiError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? '');

  // Legacy-only API implementations do not provide the workbook-id helper
  // used by the workbook field endpoint. Keep those runtimes functional
  // without masking actual workbook-field request failures.
  return (
    message.includes('serverWorkbookId') ||
    message.includes('fetch is not defined')
  );
}

function authoredEntries(
  kind: DerivedKind,
  definitions: Array<{ name: string; field?: string }>,
): Entry[] {
  return definitions.map((definition) => {
    const field: Field = {
      name: definition.name,
      type: kind === 'bin' ? 'integer' : 'string',
      role: 'dimension',
    };
    return {
      field,
      label: definition.name,
      testid: `${kind}-field-${definition.name}`,
      // Combined-field and combined sets have no single field: their name opens the dialog.
      derived: { kind, field: definition.field ?? definition.name },
    };
  });
}

function FieldIcon({
  field,
  calculated = false,
}: {
  field: Field;
  calculated?: boolean;
}) {
  const props = { size: 14, strokeWidth: 1.8, 'aria-hidden': true };

  if (calculated) {
    return (
      <span className="dp-icon" title="=">
        <Equal {...props} />
      </span>
    );
  }
  if (field.geo) {
    return (
      <span className="dp-icon" title="Geography">
        <Globe {...props} />
      </span>
    );
  }

  switch (field.type) {
    case 'integer':
    case 'real':
      return (
        <span className="dp-icon" title="#">
          <Hash {...props} />
        </span>
      );
    case 'date':
    case 'datetime':
      return (
        <span className="dp-icon" title="Date">
          <Calendar {...props} />
        </span>
      );
    case 'boolean':
      return (
        <span className="dp-icon" title="Boolean">
          <ToggleLeft {...props} />
        </span>
      );
    default:
      return (
        <span className="dp-icon" title="Abc">
          <Type {...props} />
        </span>
      );
  }
}

export function DataPane({
  onEditCalc,
  onNewCalc,
  onNewParameter,
  onEditPublished,
  onEditSource,
}: DataPaneProps) {
  const workbook = useStore((state) => state.workbook);
  const activeTab = useStore((state) => state.activeTab);
  const fieldsByDatasource = useStore((state) => state.fields);
  const selectedFields = useStore((state) => state.selectedFields);
  const setFields = useStore((state) => state.setFields);
  const deleteCalc = useStore((state) => state.deleteCalc);
  const setFieldMeta = useStore((state) => state.setFieldMeta);
  const removeHierarchy = useStore((state) => state.removeHierarchy);
  const removeGroup = useStore((state) => state.removeGroup);
  const removeSet = useStore((state) => state.removeSet);
  const removeBin = useStore((state) => state.removeBin);

  const activeSheet = workbook.sheets[activeTab];
  const sheetDatasource = activeSheet?.datasource ?? '';
  const [paneTab, setPaneTab] = useState<PaneTab>('data');
  const [sources, setSources] = useState<Datasource[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [datasource, setDatasource] = useState(sheetDatasource);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<{
    kind: DialogKind;
    field: string;
    extra?: string;
  } | null>(null);
  const [propsField, setPropsField] = useState<Field | null>(null);
  const [defaultFormatField, setDefaultFormatField] = useState<Field | null>(null);
  const [dateProps, setDateProps] = useState<Field | null>(null);
  const [customDate, setCustomDate] = useState<Field | null>(null);
  const [combinedDialog, setCombinedDialog] = useState<{ edit?: string; seed?: string } | null>(null);
  const [renaming, setRenaming] = useState<{
    name: string;
    calc: Calc | null;
    value: string;
  } | null>(null);
  const [described, setDescribed] = useState<string | null>(null);
  const selectionAnchor = useRef<string | null>(null);
  // Folder naming prompt (create / rename) and the data pane view options.
  const [folderPrompt, setFolderPrompt] = useState<{ value: string; run: (name: string) => void } | null>(null);
  const [sortByName, setSortByName] = useState(false);
  const [defaultPropsOpen, setDefaultPropsOpen] = useState(false);
  useEffect(() => setDefaultPropsOpen(false), [menu]);
  const [collapsedSections, setCollapsedSections] = useState<string[]>([]);
  const toggleSection = (name: string) =>
    setCollapsedSections((current) => (current.includes(name) ? current.filter((n) => n !== name) : [...current, name]));
  const [groupByFolder, setGroupByFolder] = useState(true);
  const [fieldTooltips, setFieldTooltips] = useState(true);
  const updateCalc = useStore((state) => state.updateCalc);
  const addCalc = useStore((state) => state.addCalc);
  const [showHidden, setShowHidden] = useState(false);
  const [expandedHierarchies, setExpandedHierarchies] = useState<string[]>([]);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [blendOpen, setBlendOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [customSqlOpen, setCustomSqlOpen] = useState(false);
  const [customSqlBusy, setCustomSqlBusy] = useState(false);
  const [customSqlError, setCustomSqlError] = useState<string | null>(null);
  const [customSqlStart, setCustomSqlStart] = useState('');

  const selectPaneTab = (next: PaneTab) => {
    setPaneTab(next);
    setMenu(null);
    setDialog(null);
    setPropsField(null);

    if (next === 'analytics') {
      setCustomSqlOpen(false);
      setCustomSqlBusy(false);
      setCustomSqlError(null);
    }
  };

  const workbookSource = workbook.datasources.find(
    (source) => source.id === datasource,
  );
  const hasRelationships =
    (workbookSource?.model?.relationships?.length ?? 0) > 0;
  const sourceRole = activeSheet ? blendRole(activeSheet, datasource) : null;
  const legacySourceListed = sources.some(
    (source) => source.id === datasource,
  );
  const sourceStatus: 'workbook' | 'legacy' | 'pending' | 'missing' =
    workbookSource
      ? 'workbook'
      : !sourcesLoaded
      ? 'pending'
      : legacySourceListed
      ? 'legacy'
      : 'missing';
  const missingDatasource =
    datasource !== '' && sourceStatus === 'missing';

  useEffect(() => {
    let active = true;
    listDatasources()
      .then((list) => {
        if (!active) return;
        setSources(list);
        setSourcesLoaded(true);
        if (!sheetDatasource) {
          setDatasource((current) => current || list[0]?.id || '');
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(errorText(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  // The pane shows the open sheet's own source; a newly added source (below) then becomes current without moving the sheet.
  useEffect(() => {
    if (sheetDatasource) setDatasource(sheetDatasource);
  }, [activeTab, sheetDatasource]);

  const paneSource = useUi((state) => state.paneSource);
  useEffect(() => {
    if (!paneSource) return;
    setDatasource(paneSource);
    useUi.getState().setPaneSource(null);
  }, [paneSource]);

  // A pick in the source list moves a broken sheet to it, once that source's fields are known.
  const picked = useRef<string | null>(null);
  useEffect(() => {
    const id = picked.current;
    if (!id || id !== datasource) return;
    const state = useStore.getState();
    const sheet = state.workbook.sheets[state.activeTab];
    if (!fieldsByDatasource[id]) return;
    picked.current = null;
    if (sheet && state.workbook.datasources.some((source) => source.id === id) && sheetFollowsPick(sheet, id, state.workbook, fieldsByDatasource)) {
      state.replaceSheet({ ...sheet, datasource: id });
    }
  }, [datasource, fieldsByDatasource]);

  // The first fields placed on a blank sheet put it on the pane's source (same undo step as placing them).
  const lastSheet = useRef({ tab: activeTab, sheet: activeSheet });
  useEffect(() => {
    const before = lastSheet.current;
    lastSheet.current = { tab: activeTab, sheet: activeSheet };
    const state = useStore.getState();
    if (before.tab !== activeTab || !before.sheet || !activeSheet || before.sheet === activeSheet || state.future.length) return;
    if (before.sheet.datasource !== activeSheet.datasource) return;
    if (!state.workbook.datasources.some((source) => source.id === datasource)) return;
    if (!blankSheetTakesSource(before.sheet, activeSheet, datasource, state.workbook, fieldsByDatasource)) return;
    useStore.setState({
      workbook: { ...state.workbook, sheets: { ...state.workbook.sheets, [activeTab]: { ...activeSheet, datasource } } },
    });
  }, [activeTab, activeSheet, datasource, fieldsByDatasource]);

  useEffect(() => {
    if (!datasource) {
      setLoading(false);
      return;
    }

    if (sourceStatus === 'pending') {
      setLoading(false);
      return;
    }

    if (sourceStatus === 'missing') {
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    const loadFields = async (): Promise<Field[]> => {
      if (sourceStatus === 'workbook') {
        try {
          return await fetchWorkbookFields(workbook, datasource);
        } catch (reason: unknown) {
          if (isLegacyOnlyFieldApiError(reason)) {
            return getFields(datasource);
          }
          throw reason;
        }
      }
      return getFields(datasource);
    };

    loadFields()
      .then((fields) => {
        if (active) setFields(datasource, fields);
      })
      .catch((reason: unknown) => {
        if (active) setError(errorText(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [datasource, sourceStatus, workbook, setFields, refreshTick]);

  useEffect(() => {
    if (!menu) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [menu]);

  const publishedId = workbookSource?.published?.id;
  const applyWorkbook = (next: typeof workbook) =>
    useStore.setState((state) => ({
      workbook: next,
      past: [...state.past, state.workbook].slice(-100),
      future: [],
      saved: false,
    }));
  const sourceOptions: Datasource[] =
    workbook.datasources.length > 0 ? workbook.datasources : sources;

  const listedField = (field: Field): { field: Field; label: string } => {
    const meta = workbookSource?.fields?.[field.name];
    const caption = meta?.caption;

    return {
      field: {
        ...field,
        ...(meta?.role ? { role: meta.role } : {}),
        ...(meta?.type ? { type: meta.type } : {}),
        ...(meta?.discrete !== undefined ? { discrete: meta.discrete } : {}),
        ...(meta?.geo !== undefined ? { geo: meta.geo } : {}),
        ...(meta?.defaultAgg ? { defaultAgg: meta.defaultAgg } : {}),
      },
      label: caption ? caption : field.name,
    };
  };

  const fields = fieldsByDatasource[datasource] ?? [];
  const baseEntries: Entry[] = fields
    .filter(
      (field) =>
        showHidden || !workbookSource?.fields?.[field.name]?.hidden,
    )
    .map((field) => ({ ...listedField(field), normal: true }));
  const calcEntries: Entry[] = workbook.calcs
    .filter((calc) => calc.datasource === datasource)
    .map((calc) => ({ field: calcField(calc), label: calc.name, calc }));

  const dimensions: Entry[] = [
    ...baseEntries.filter((entry) => entry.field.role === 'dimension'),
    ...calcEntries.filter((entry) => entry.field.role === 'dimension'),
    {
      field: {
        name: MEASURE_NAMES,
        type: 'string',
        role: 'dimension',
      },
      label: 'Measure Names',
    },
  ];
  const measures: Entry[] = [
    ...baseEntries.filter((entry) => entry.field.role === 'measure'),
    ...calcEntries.filter((entry) => entry.field.role === 'measure'),
    // Tableau's generated record count, e.g. "Orders (Count)".
    ...(datasource
      ? [
          {
            field: {
              name: recordCountName(workbookSource?.name ?? datasource),
              type: 'integer',
              role: 'measure',
              aggregate: true,
            } as Field,
            label: recordCountName(workbookSource?.name ?? datasource),
            italic: true,
          } as Entry,
        ]
      : []),
    {
      field: {
        name: MEASURE_VALUES,
        type: 'real',
        role: 'measure',
      },
      label: 'Measure Values',
    },
  ];

  const groupEntries = authoredEntries('group', workbookSource?.groups ?? []);
  const setEntries = authoredEntries('set', workbookSource?.sets ?? []);
  const binEntries = authoredEntries('bin', workbookSource?.bins ?? []);

  const term = query.trim().toLowerCase();
  const visibleEntries = (entries: Entry[]) => {
    const kept = entries.filter(
      (entry) => !term || entry.label.toLowerCase().includes(term),
    );
    return sortByName
      ? [...kept].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
      : kept;
  };

  const activeSheetSpec = workbook.sheets[activeTab];
  const parameterShown = (name: string) => (activeSheetSpec?.shownParameters ?? []).includes(name);
  const toggleParameterCard = (name: string) => {
    const state = useStore.getState();
    const sheet = state.workbook.sheets[state.activeTab];
    if (!sheet) return;
    const shown = sheet.shownParameters ?? [];
    state.replaceSheet({
      ...sheet,
      shownParameters: shown.includes(name) ? shown.filter((n) => n !== name) : [...shown, name],
    });
  };
  const folderNames = Array.from(
    new Set(
      Object.values(workbookSource?.fields ?? {})
        .map((meta) => meta.folder)
        .filter((name): name is string => Boolean(name)),
    ),
  ).sort();
  const moveToFolder = (names: string[], folder: string | undefined) => {
    for (const name of names) setFieldMeta(datasource, name, { folder });
  };
  const folderMembers = (folder: string) =>
    Object.entries(workbookSource?.fields ?? {})
      .filter(([, meta]) => meta.folder === folder)
      .map(([name]) => name);
  const visibleParameters = workbook.parameters.filter(
    (parameter) => !term || parameter.name.toLowerCase().includes(term),
  );
  const visibleGroups = visibleEntries(groupEntries);
  const visibleSets = visibleEntries(setEntries);
  const visibleBins = visibleEntries(binEntries);
  const visibleHierarchies = (workbookSource?.hierarchies ?? []).filter(
    (hierarchy) =>
      !term ||
      hierarchy.name.toLowerCase().includes(term) ||
      hierarchy.levels.some((level) => level.toLowerCase().includes(term)),
  );

  const toggleSelection = (name: string, additive: boolean, range = false) => {
    const current = useStore.getState().selectedFields;
    let next: string[];

    if (range && selectionAnchor.current && selectionAnchor.current !== name) {
      // Shift-click: every field between the anchor and this one, in the order the pane shows them.
      const names = Array.from(document.querySelectorAll('.data-pane [data-testid^="field-"]'))
        .map((el) => (el.getAttribute('data-testid') ?? '').slice('field-'.length));
      const from = names.indexOf(selectionAnchor.current);
      const to = names.indexOf(name);
      if (from >= 0 && to >= 0) {
        const [lo, hi] = from < to ? [from, to] : [to, from];
        useStore.setState({ selectedFields: names.slice(lo, hi + 1) });
        return;
      }
    }
    selectionAnchor.current = name;

    if (additive) {
      next = current.includes(name)
        ? current.filter((field) => field !== name)
        : [...current, name];
    } else if (current.length === 1 && current[0] === name) {
      next = [];
    } else {
      next = [name];
    }

    useStore.setState({ selectedFields: next });
  };

  const openAddMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ kind: 'add', x: rect.left, y: rect.bottom + 4 });
  };

  const openCustomSql = () => {
    setMenu(null);
    setCustomSqlBusy(false);
    setCustomSqlError(null);
    setCustomSqlStart('');
    setCustomSqlOpen(true);
    if (storeParentId) {
      // the query reads the current data source's table: start it as SELECT * FROM <table>
      getDatasourceRelation(storeParentId).then(
        (relation) => setCustomSqlStart('SELECT * FROM ' + relation),
        () => undefined,
      );
    }
  };

  const closeCustomSql = () => {
    setCustomSqlOpen(false);
    setCustomSqlError(null);
  };

  // The current source's own connection (a server source made on the Data Source page); built-ins and uploads have none.
  const currentConnectionForm: ConnectionForm | null = (() => {
    const stored = (workbookSource as { connection?: unknown } | undefined)?.connection as
      | { host?: string; port?: number; database?: string; schema?: string; user?: string; secret_ref?: string; identity?: ConnectionForm['identity']; initial_sql?: string; options?: Record<string, unknown> }
      | undefined;
    const kind = (workbookSource as { kind?: string } | undefined)?.kind;
    if (!stored || !kind || !['postgres', 'mysql', 'trino', 'duckdb', 'exasol'].includes(kind)) return null;
    return {
      kind,
      host: stored.host ?? '',
      port: stored.port ?? 0,
      database: stored.database ?? '',
      schema: stored.schema ?? '',
      user: stored.user ?? '',
      password: '',
      secretRef: stored.secret_ref ?? '',
      identity: stored.identity ?? 'none',
      initialSql: stored.initial_sql ?? '',
      options: { ...(stored.options ?? {}) },
    };
  })();

  // A built-in, uploaded or extract source has no connection of its own: its stored table is what the query reads.
  const storeParentId =
    datasource && !currentConnectionForm && !workbookSource?.published ? workbookSource?.source || datasource : null;

  const previewCustomSql = (sql: string): Promise<PreviewResult> =>
    currentConnectionForm
      ? previewData(currentConnectionForm, '', sql)
      : storeParentId
        ? (previewDatasourceQuery(storeParentId, sql) as Promise<PreviewResult>)
        : Promise.reject(new Error('There is no current connection.'));

  const submitCustomSql = async (request: CustomSqlSubmission) => {
    setCustomSqlBusy(true);
    setCustomSqlError(null);

    try {
      if (request.useCurrent && storeParentId && !currentConnectionForm) {
        const made = await createDatasourceFromQuery(storeParentId, request.sql, request.name);
        const active = useStore.getState().activeTab;
        applyWorkbook({
          ...workbook,
          datasources: [...sourceOptions, made],
          sheets: workbook.sheets[active] ? { ...workbook.sheets, [active]: withNewSource(workbook.sheets[active], made.id) } : workbook.sheets,
        });
        setCustomSqlOpen(false);
        setDatasource(made.id);
        return;
      }
      if (request.useCurrent && currentConnectionForm) {
        const created = await createConnectDatasource({
          name: request.name,
          connection: currentConnectionForm,
          table: '',
          customSql: request.sql,
          parameters: [],
          mode: request.mode,
          extract: { mode: 'full', key: '' },
          filters: [],
        });
        const active = useStore.getState().activeTab;
        applyWorkbook({
          ...workbook,
          datasources: [...sourceOptions, created as unknown as (typeof workbook.datasources)[number]],
          sheets: workbook.sheets[active] ? { ...workbook.sheets, [active]: withNewSource(workbook.sheets[active], created.id) } : workbook.sheets,
        });
        setCustomSqlOpen(false);
        setDatasource(created.id);
        return;
      }
      const created = await connectDatasource({
        kind: request.kind,
        url: request.url,
        sql: request.sql,
        mode: request.mode,
        name: request.name,
      } as Parameters<typeof connectDatasource>[0] & { name: string });

      setCustomSqlOpen(false);
      const list = await listDatasources();
      setSources(list);
      setDatasource(created.id);
    } catch (reason: unknown) {
      setCustomSqlError(customSqlErrorText(reason));
    } finally {
      setCustomSqlBusy(false);
    }
  };

  const toggleHierarchy = (name: string) => {
    setExpandedHierarchies((current) =>
      current.includes(name)
        ? current.filter((item) => item !== name)
        : [...current, name],
    );
  };

  // Other places (a pill's Edit Group…, a header's Group…) ask for a field dialog.
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: DialogKind; field: string }>).detail;
      if (detail?.kind && detail.field) setDialog({ kind: detail.kind, field: detail.field });
    };
    window.addEventListener('chartlane:open-field-dialog', open);
    return () => window.removeEventListener('chartlane:open-field-dialog', open);
  }, []);

  const openDialog = (kind: DialogKind, field: string) => {
    setMenu(null);
    setDialog({ kind, field });
  };

  const dialogItem = (label: string, kind: DialogKind, field: string) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      onClick={() => openDialog(kind, field)}
    >
      {label}
    </button>
  );

  const renderFields = (entries: Entry[]) =>
    entries.map((entry) => {
      const { field, calc, derived, normal, testid, indented } = entry;
      const selected = selectedFields.includes(field.name);
      const contextMenu = calc
        ? (event: React.MouseEvent<HTMLDivElement>) => {
            event.preventDefault();
            setMenu({
              kind: 'calc',
              calc,
              x: event.clientX,
              y: event.clientY,
            });
          }
        : derived
        ? (event: React.MouseEvent<HTMLDivElement>) => {
            event.preventDefault();
            setMenu({
              kind: derived.kind,
              name: field.name,
              field: derived.field,
              x: event.clientX,
              y: event.clientY,
            });
          }
        : normal
        ? (event: React.MouseEvent<HTMLDivElement>) => {
            event.preventDefault();
            setMenu({
              kind: 'field',
              field,
              x: event.clientX,
              y: event.clientY,
            });
          }
        : undefined;

      return (
        <div
          key={`${calc ? 'calc' : 'field'}:${field.name}`}
          className={`dp-item dp-field ${
            (field.discrete ?? field.role !== 'measure') ? 'discrete' : 'continuous'
          }${selected ? ' selected' : ''}${
            indented ? ' dp-hierarchy-level' : ''
          }`}
          style={{ ...(indented ? { paddingLeft: 28 } : {}), ...(!calc && workbookSource?.fields?.[field.name]?.hidden ? { opacity: 0.45 } : {}) }}
          data-testid={testid ?? `field-${normal ? entry.label : field.name}`}
          role="button"
          tabIndex={0}
          aria-pressed={selected}
          draggable
          title={fieldTooltips ? calc?.formula ?? `${field.name}\nType: ${field.type} (${field.role})\nSource: ${workbookSource?.name ?? datasource}` : undefined}
          onClick={(event) =>
            toggleSelection(field.name, event.ctrlKey || event.metaKey, event.shiftKey)
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              toggleSelection(field.name, event.ctrlKey || event.metaKey);
            }
          }}
          onDragStart={(event) => {
            // Dragging one of several selected fields takes them all.
            const state = useStore.getState();
            const group =
              state.selectedFields.length > 1 && state.selectedFields.includes(field.name)
                ? [...dimensions, ...measures]
                    .map((e) => e.field)
                    .filter((f) => state.selectedFields.includes(f.name))
                : undefined;
            startDrag(event, { kind: 'field', field, source: 'data', ...(group && group.length > 1 ? { fields: group } : {}) });
          }}
          onDragEnd={() => endDrag()}
          onDragOver={
            normal && field.role === 'dimension'
              ? (event) => {
                  const drag = getDragging();
                  if (drag?.kind === 'field' && drag.source === 'data' && drag.field.name !== field.name) {
                    event.preventDefault();
                  }
                }
              : undefined
          }
          onDrop={
            normal && field.role === 'dimension'
              ? (event) => {
                  const drag = getDragging();
                  if (drag?.kind === 'field' && drag.source === 'data' && drag.field.role === 'dimension' && drag.field.name !== field.name) {
                    event.preventDefault();
                    event.stopPropagation();
                    endDrag();
                    setDialog({ kind: 'hierarchy', field: field.name, extra: drag.field.name });
                  }
                }
              : undefined
          }
          onContextMenu={contextMenu}
          onDoubleClick={() => {
            // Tableau: double-click adds the field (or every selected field)
            // to the view in one undoable step.
            const state = useStore.getState();
            const names =
              state.selectedFields.length > 1 &&
              state.selectedFields.includes(field.name)
                ? state.selectedFields
                : [field.name];
            const known = [...dimensions, ...measures].map((e) => e.field);
            const chosen = names
              .map((name) => known.find((k) => k.name === name))
              .filter((k): k is Field => k !== undefined);
            const sheet = state.workbook.sheets[state.activeTab];
            if (!sheet || chosen.length === 0) return;
            state.replaceSheet(placeFields(sheet, chosen));
          }}
        >
          <FieldIcon field={field} calculated={calc !== undefined} />
          <span className="dp-item-name" style={entry.italic ? { fontStyle: 'italic' } : undefined}>{entry.label}</span>
          {(() => {
            if (!activeSheet || calc) return null;
            const state =
              linkState(activeSheet, datasource, field.name) ??
              (sourceRole === 'secondary' && field.role === 'dimension'
                ? 'inactive'
                : null);
            return state ? (
              <LinkIcon
                state={state}
                fieldName={field.name}
                onToggle={() =>
                  useStore
                    .getState()
                    .replaceSheet(
                      toggleLink(
                        useStore.getState().workbook.sheets[activeTab],
                        datasource,
                        field.name,
                      ),
                    )
                }
              />
            ) : null;
          })()}
        </div>
      );
    });

  const renderHierarchy = (hierarchy: Hierarchy) => {
    const open = expandedHierarchies.includes(hierarchy.name);
    return (
      <div
        key={hierarchy.name}
        className="dp-hierarchy"
        data-testid={`hier-${hierarchy.name}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        draggable
        onDragStart={(event) => {
          // Dragging the header adds its top level, like Tableau.
          if ((event.target as Element).closest('.dp-hierarchy-levels')) return;
          const topName = hierarchy.levels[0];
          if (!topName) return;
          const top: Field = fields.find((item) => item.name === topName) ?? {
            name: topName,
            type: 'string',
            role: 'dimension',
          };
          startDrag(event, { kind: 'field', field: top, source: 'data' });
        }}
        onDragEnd={() => endDrag()}
        onClick={() => toggleHierarchy(hierarchy.name)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleHierarchy(hierarchy.name);
          }
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({
            kind: 'hierarchy',
            name: hierarchy.name,
            x: event.clientX,
            y: event.clientY,
          });
        }}
      >
        <div className="dp-item dp-hierarchy-title">
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          <span className="dp-item-name">{hierarchy.name}</span>
        </div>
        {open && (
          <div
            className="dp-hierarchy-levels"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {renderFields(
              hierarchy.levels.map((level) => {
                const field: Field = fields.find(
                  (item) => item.name === level,
                ) ?? {
                  name: level,
                  type: 'string',
                  role: 'dimension',
                };
                return {
                  ...listedField(field),
                  testid: `hier-level-${hierarchy.name}-${level}`,
                  indented: true,
                };
              }),
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className="data-pane"
      aria-label="Data pane"
      onContextMenu={(event) => {
        // The empty part of the pane (and the section headers) offer the Create items; fields and controls have their own menus.
        if (event.defaultPrevented || paneTab !== 'data') return;
        if ((event.target as Element).closest('input, select, label, button, .dp-menu, [role=tab], [data-testid^=field-]')) return;
        event.preventDefault();
        setMenu({ kind: 'add', x: event.clientX, y: event.clientY, blank: true });
      }}
    >
      <div className="dp-tabs" role="tablist" aria-label="Data and Analytics">
        <button
          type="button"
          role="tab"
          className={`dp-tab${paneTab === 'data' ? ' active' : ''}`}
          data-testid="dp-tab-data"
          aria-selected={paneTab === 'data'}
          onClick={() => selectPaneTab('data')}
        >
          Data
        </button>
        <button
          type="button"
          role="tab"
          className={`dp-tab${paneTab === 'analytics' ? ' active' : ''}`}
          data-testid="dp-tab-analytics"
          aria-selected={paneTab === 'analytics'}
          onClick={() => selectPaneTab('analytics')}
        >
          Analytics
        </button>
        <button
          type="button"
          role="tab"
          className={`dp-tab${paneTab === 'format' ? ' active' : ''}`}
          data-testid="dp-tab-format"
          aria-selected={paneTab === 'format'}
          onClick={() => selectPaneTab('format')}
        >
          Format
        </button>
      </div>

      {paneTab === 'format' ? (
        <FormatPane />
      ) : paneTab === 'analytics' ? (
        <AnalyticsPane />
      ) : (
        <>
          <div className="dp-header">
            <div className="dp-title">
              <Database size={15} aria-hidden="true" />
              <h2>Data</h2>
            </div>
            <button
              type="button"
              className="dp-add"
              aria-label="Add"
              title="Create calculated field or parameter"
              aria-haspopup="menu"
              aria-expanded={menu?.kind === 'add'}
              onClick={openAddMenu}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="dp-source">
            {sourceRole && (
              <span
                className={`dp-ds-tick dp-ds-${sourceRole}`}
                data-testid={`dp-ds-tick-${sourceRole}`}
                title={sourceRole === 'primary' ? 'Primary data source' : 'Secondary data source'}
                aria-label={sourceRole === 'primary' ? 'Primary data source' : 'Secondary data source'}
                style={{
                  display: 'inline-block',
                  width: 4,
                  alignSelf: 'stretch',
                  marginRight: 4,
                  background: sourceRole === 'primary' ? '#4e79a7' : '#f28e2b',
                }}
              />
            )}
            <select
              aria-label="Data source"
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ kind: 'source', x: event.clientX, y: event.clientY });
              }}
              value={datasource}
              onChange={(event) => {
                picked.current = event.target.value;
                setDatasource(event.target.value);
                setMenu(null);
                setDialog(null);
                setPropsField(null);
              }}
            >
              {datasource === '' && (
                <option value="">Select data source</option>
              )}
              {sourceOptions.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="dp-source-menu"
              data-testid="dp-source-menu"
              aria-label="Data source menu"
              title="Data source menu"
              onClick={(event) => {
                const r = event.currentTarget.getBoundingClientRect();
                setMenu({ kind: 'source', x: r.left, y: r.bottom + 2 });
              }}
            >
              ▾
            </button>
          </div>

          <label className="dp-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search fields"
              placeholder="Search fields"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>

          <button
            type="button"
            className="dp-view-menu"
            data-testid="dp-view-menu"
            aria-label="Data pane view options"
            title="View options"
            onClick={(event) => {
              const r = event.currentTarget.getBoundingClientRect();
              setMenu({ kind: 'view', x: r.left, y: r.bottom + 2 });
            }}
          >
            View ▾
          </button>

          <label className="dp-show-hidden">
            <input
              type="checkbox"
              data-testid="show-hidden"
              checked={showHidden}
              onChange={(event) => setShowHidden(event.target.checked)}
            />
            <span>Show hidden fields</span>
          </label>

          {missingDatasource && (
            <div
              className="dp-status dp-error"
              role="alert"
              data-testid="dp-ds-missing"
            >
              Data source not found: {datasource}
            </div>
          )}
          {!missingDatasource && error && (
            <div className="dp-status dp-error" role="alert">
              {error}
            </div>
          )}
          {!missingDatasource && loading && (
            <div className="dp-status">Loading fields…</div>
          )}

          <div className="dp-sections" aria-busy={loading}>
            <section className="dp-section">
              <h3 data-testid="dp-dimensions-header" style={{ cursor: 'pointer' }} aria-expanded={!collapsedSections.includes('Dimensions')} onClick={() => toggleSection('Dimensions')}>{collapsedSections.includes('Dimensions') ? '▸ ' : '▾ '}Dimensions</h3>
              {!collapsedSections.includes('Dimensions') && <FolderList
                entries={visibleEntries(dimensions)}
                folderOf={(entry) =>
                  !groupByFolder || entry.calc
                    ? undefined
                    : workbookSource?.fields?.[entry.field.name]?.folder ??
                      (hasRelationships ? entry.field.source : undefined)
                }
                onHeaderMenu={(name, x, y) => setMenu({ kind: 'folder', name, x, y })}
                render={renderFields}
              />}
            </section>
            <section className="dp-section">
              <h3 data-testid="dp-measures-header" style={{ cursor: 'pointer' }} aria-expanded={!collapsedSections.includes('Measures')} onClick={() => toggleSection('Measures')}>{collapsedSections.includes('Measures') ? '▸ ' : '▾ '}Measures</h3>
              {!collapsedSections.includes('Measures') && <FolderList
                entries={visibleEntries(measures)}
                folderOf={(entry) =>
                  !groupByFolder || entry.calc
                    ? undefined
                    : workbookSource?.fields?.[entry.field.name]?.folder ??
                      (hasRelationships ? entry.field.source : undefined)
                }
                onHeaderMenu={(name, x, y) => setMenu({ kind: 'folder', name, x, y })}
                render={renderFields}
              />}
            </section>
            {visibleHierarchies.length > 0 && (
              <section className="dp-section">
                <h3>Hierarchies</h3>
                {visibleHierarchies.map(renderHierarchy)}
              </section>
            )}
            {(
              [
                ['Groups', visibleGroups],
                ['Sets', visibleSets],
                ['Bins', visibleBins],
              ] as Array<[string, Entry[]]>
            ).map(([title, entries]) =>
              entries.length > 0 ? (
                <section className="dp-section" key={title}>
                  <h3>{title}</h3>
                  {renderFields(entries)}
                </section>
              ) : null,
            )}
            <section className="dp-section">
              <h3>Parameters</h3>
              {visibleParameters.map((parameter) => (
                <div
                  className="dp-item dp-parameter"
                  data-testid={`param-${parameter.name}`}
                  key={parameter.name}
                  title={String(parameter.value)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ kind: 'parameter', name: parameter.name, x: event.clientX, y: event.clientY });
                  }}
                  onDoubleClick={() => toggleParameterCard(parameter.name)}
                >
                  <FieldIcon
                    field={{
                      name: parameter.name,
                      type: parameter.type,
                      role:
                        parameter.type === 'integer' ||
                        parameter.type === 'real'
                          ? 'measure'
                          : 'dimension',
                    }}
                  />
                  <span className="dp-item-name">{parameter.name}</span>
                </div>
              ))}
            </section>
          </div>
        </>
      )}

      {paneTab === 'data' && menu && (
        <>
          <div
            className="dp-menu-backdrop"
            aria-hidden="true"
            onMouseDown={() => setMenu(null)}
          />
          <div
            className="dp-menu"
            role="menu"
            aria-label={
              menu.kind === 'add'
                ? 'Create'
                : menu.kind === 'source'
                ? 'Data source actions'
                : menu.kind === 'calc'
                ? 'Calculated field actions'
                : menu.kind === 'hierarchy'
                ? 'Hierarchy actions'
                : 'Field actions'
            }
            style={{ left: menu.x, top: menu.y, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
            ref={(el) => {
              // Keep the whole menu in the window: a field near the bottom opens its menu upwards.
              if (!el) return;
              const box = el.getBoundingClientRect();
              const top = Math.max(8, Math.min(menu.y, window.innerHeight - box.height - 8));
              const left = Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8));
              el.style.top = `${top}px`;
              el.style.left = `${left}px`;
            }}
          >
            {menu.kind === 'source' ? (
              <>
                {[
                  { label: 'Edit Data Source…', test: 'ds-menu-edit', off: !onEditSource || !datasource, run: () => onEditSource?.(datasource) },
                  { label: 'Rename Data Source…', test: 'ds-menu-rename', off: !workbookSource, run: () => setRenameOpen(true) },
                  {
                    label: 'Use as Secondary Data Source (blend)',
                    test: 'ds-menu-blend-add',
                    off: !activeSheet || !datasource || datasource === activeSheet.datasource || sourceRole === 'secondary',
                    run: () => {
                      const sheet = useStore.getState().workbook.sheets[activeTab];
                      const fieldNames = (id: string) => (fieldsByDatasource[id] ?? []).map((f) => f.name);
                      if (sheet) useStore.getState().replaceSheet(addSecondary(sheet, datasource, fieldNames(sheet.datasource), fieldNames(datasource)));
                    },
                  },
                  { label: 'Edit Blend Relationships…', test: 'ds-menu-blend-edit', off: !activeSheet?.blend, run: () => setBlendOpen(true) },
                  { label: 'Replace Data Source…', test: 'ds-menu-replace', off: !workbookSource || workbook.datasources.length < 2, run: () => setReplaceOpen(true) },
                  {
                    label: 'Duplicate Data Source',
                    test: 'ds-menu-duplicate',
                    off: !workbookSource,
                    run: () => {
                      const result = duplicateSource(workbook, datasource);
                      if (result) {
                        applyWorkbook(result.workbook);
                        setDatasource(result.id);
                      }
                    },
                  },
                  {
                    label: 'Copy Data Source',
                    test: 'ds-menu-copy',
                    off: !workbookSource,
                    run: () => {
                      sourceClip = copySource(workbook, datasource);
                    },
                  },
                  {
                    label: 'Paste Data Source',
                    test: 'ds-menu-paste',
                    off: sourceClip === null,
                    run: () => {
                      if (!sourceClip) return;
                      const result = pasteSource(workbook, sourceClip);
                      applyWorkbook(result.workbook);
                      setDatasource(result.id);
                    },
                  },
                  { label: 'Add to Saved Data Sources / Publish to Server…', test: 'ds-menu-publish', off: !workbookSource, run: () => setPublishOpen(true) },
                  { label: 'Refresh', test: 'ds-menu-refresh', off: !datasource, run: () => setRefreshTick((n) => n + 1) },
                  {
                    label: 'Close',
                    test: 'ds-menu-close',
                    off: !workbookSource || workbook.datasources.length < 2,
                    run: () => {
                      const next = closeSource(workbook, datasource);
                      if (next) {
                        applyWorkbook(next);
                        setDatasource(next.datasources[0]?.id ?? '');
                      }
                    },
                  },
                ].map((item) => (
                  <button
                    key={item.test}
                    type="button"
                    role="menuitem"
                    data-testid={item.test}
                    disabled={item.off}
                    onClick={() => {
                      setMenu(null);
                      item.run();
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </>
            ) : menu.kind === 'add' ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    onNewCalc();
                  }}
                >
                  Create Calculated Field…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    onNewParameter();
                  }}
                >
                  Create Parameter…
                </button>
                {menu.blank && (() => {
                  const targets = selectedFields.slice();
                  const none = targets.length === 0;
                  return (
                    <>
                      <button type="button" role="menuitem" data-testid="dp-blank-group" disabled={none}
                        title={none ? 'Select a field first' : undefined}
                        onClick={() => openDialog('group' as DialogKind, targets[0]!)}>
                        Create Group…
                      </button>
                      <button type="button" role="menuitem" data-testid="dp-blank-set" disabled={none}
                        title={none ? 'Select a field first' : undefined}
                        onClick={() => openDialog('set' as DialogKind, targets[0]!)}>
                        Create Set…
                      </button>
                      <button type="button" role="menuitem" data-testid="dp-blank-folder" disabled={none}
                        title={none ? 'Select a field first' : undefined}
                        onClick={() => {
                          setMenu(null);
                          setFolderPrompt({ value: 'Folder 1', run: (name) => moveToFolder(targets, name) });
                        }}>
                        Create Folder…
                      </button>
                    </>
                  );
                })()}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="dp-new-customsql"
                  onClick={openCustomSql}
                >
                  New Custom SQL…
                </button>
                {onEditPublished && publishedId ? (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="dp-edit-datasource"
                    onClick={() => {
                      setMenu(null);
                      if (onEditPublished && publishedId) {
                        onEditPublished(publishedId);
                      }
                    }}
                  >
                    Edit Data Source…
                  </button>
                ) : null}
              </>
            ) : menu.kind === 'calc' ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (menu.kind !== 'calc') return;
                    const calc = menu.calc;
                    setMenu(null);
                    onEditCalc(calc);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (menu.kind !== 'calc') return;
                    const calc = menu.calc;
                    setMenu(null);
                    setRenaming({ name: calc.name, calc, value: calc.name });
                  }}
                >
                  Rename…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="dp-danger"
                  onClick={() => {
                    if (menu.kind !== 'calc') return;
                    const calc = menu.calc;
                    setMenu(null);
                    deleteCalc(calc.datasource, calc.name);
                  }}
                >
                  Delete
                </button>
              </>
            ) : menu.kind === 'field' ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="dp-rename"
                  onClick={() => {
                    if (menu.kind !== 'field') return;
                    const f = menu.field;
                    setMenu(null);
                    setRenaming({
                      name: f.name,
                      calc: null,
                      value: workbook.datasources.find((d) => d.id === datasource)
                        ?.fields?.[f.name]?.caption ?? f.name,
                    });
                  }}
                >
                  Rename…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (menu.kind !== 'field') return;
                    const f = menu.field;
                    setMenu(null);
                    addCalc({
                      datasource,
                      name: `${f.name} (copy)`,
                      formula: `[${f.name}]`,
                    });
                  }}
                >
                  Duplicate
                </button>
                {(() => {
                  if (menu.kind !== 'field') return null;
                  const f = menu.field;
                  const targets =
                    selectedFields.length > 1 && selectedFields.includes(f.name)
                      ? selectedFields
                      : [f.name];
                  const current = workbookSource?.fields?.[f.name]?.folder;
                  return (
                    <>
                      <button type="button" role="menuitem" data-testid="dp-create-folder"
                        onClick={() => {
                          setMenu(null);
                          setFolderPrompt({ value: 'Folder 1', run: (name) => moveToFolder(targets, name) });
                        }}>
                        Create Folder…
                      </button>
                      {folderNames.filter((n) => n !== current).map((n) => (
                        <button key={n} type="button" role="menuitem" data-testid={`dp-move-${n}`}
                          onClick={() => { setMenu(null); moveToFolder(targets, n); }}>
                          Move to Folder ▸ {n}
                        </button>
                      ))}
                      {current && (
                        <button type="button" role="menuitem" data-testid="dp-remove-folder"
                          onClick={() => { setMenu(null); moveToFolder(targets, undefined); }}>
                          Remove from Folder
                        </button>
                      )}
                    </>
                  );
                })()}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    onNewCalc();
                  }}
                >
                  Create Calculated Field…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    onNewParameter();
                  }}
                >
                  Create Parameter…
                </button>
                {menu.field.role === 'dimension' ? (
                  <>
                    {dialogItem('Group by…', 'group', menu.field.name)}
                    {dialogItem('Aliases…', 'alias', menu.field.name)}
                    {dialogItem('Create Group…', 'group', menu.field.name)}
                    {dialogItem('Create Set…', 'set', menu.field.name)}
                    {dialogItem(
                      'Create Hierarchy…',
                      'hierarchy',
                      menu.field.name,
                    )}
                  </>
                ) : (
                  dialogItem('Create Bins…', 'bin', menu.field.name)
                )}
                {(menu.field.type === 'date' || menu.field.type === 'datetime') && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="dp-custom-date"
                    onClick={() => { const field = menu.field; setMenu(null); setCustomDate(field); }}
                  >
                    Create ▸ Custom Date…
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="dp-field-props"
                  aria-expanded={defaultPropsOpen}
                  onClick={() => setDefaultPropsOpen((v) => !v)}
                >
                  Default Properties ▸
                </button>
                {defaultPropsOpen && menu.kind === 'field' && (
                  <div role="group" aria-label="Default Properties" style={{ paddingLeft: 12 }}>
                    {(() => {
                      const isDateField = menu.field.type === 'date' || menu.field.type === 'datetime';
                      return (
                        <>
                          <button type="button" role="menuitem" data-testid={isDateField ? 'dp-prop-date-format' : 'dp-prop-number-format'}
                            onClick={() => { const field = menu.field; setMenu(null); setDefaultFormatField(field); }}>
                            {isDateField ? 'Date Format…' : 'Number Format…'}
                          </button>
                          {isDateField && (
                            <button type="button" role="menuitem" data-testid="dp-prop-date-props"
                              onClick={() => { const field = menu.field; setMenu(null); setDateProps(field); }}>
                              Date Properties…
                            </button>
                          )}
                        </>
                      );
                    })()}
                    {[
                      ['dp-prop-comment', 'Comment…'],
                    ].map(([id, label]) => (
                      <button key={id} type="button" role="menuitem" data-testid={id}
                        onClick={() => {
                          const field = menu.field;
                          setMenu(null);
                          setPropsField(field);
                        }}>
                        {label}
                      </button>
                    ))}
                    {menu.field.role === 'measure' && (
                      <>
                        <div style={{ fontSize: 11, color: '#666', padding: '4px 10px' }}>Aggregation</div>
                        {([['SUM', 'Sum'], ['AVG', 'Average'], ['MEDIAN', 'Median'], ['COUNT', 'Count'], ['COUNTD', 'Count (Distinct)'], ['MIN', 'Minimum'], ['MAX', 'Maximum']] as const).map(([agg, label]) => (
                          <button key={agg} type="button" role="menuitem" data-testid={`dp-prop-agg-${agg}`}
                            onClick={() => {
                              const name = menu.field.name;
                              setMenu(null);
                              setFieldMeta(datasource, name, { defaultAgg: agg });
                            }}>
                            {(workbookSource?.fields?.[menu.field.name]?.defaultAgg ?? 'SUM') === agg ? '✓ ' : '   '}{label}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (menu.kind !== 'field') return;
                    const f = menu.field;
                    setMenu(null);
                    const head = `${f.name}\nType: ${f.type}\nRole: ${f.role}`;
                    setDescribed(head);
                    // A dimension also lists its members (first ones, with the count).
                    const wb = useStore.getState().workbook;
                    const sh = wb.sheets[useStore.getState().activeTab];
                    if (f.role === 'dimension' && sh) {
                      void fetchFilterValues(wb, sh, { field: f.name, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }, 'database', 500)
                        .then((result) => {
                          const shown = result.values.slice(0, 12).map((v) => String(v ?? 'Null')).join(', ');
                          const more = result.values.length > 12 ? `, … (${result.values.length}${result.truncated ? '+' : ''} members)` : ` (${result.values.length} members)`;
                          setDescribed((current) => (current === head ? `${head}\nMembers: ${shown}${more}` : current));
                        })
                        .catch(() => undefined);
                    }
                  }}
                >
                  Describe…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="dp-convert-discrete"
                  onClick={() => {
                    if (menu.kind !== 'field') return;
                    const field = menu.field;
                    setMenu(null);
                    const nowDiscrete = workbookSource?.fields?.[field.name]?.discrete ?? field.role === 'dimension';
                    setFieldMeta(datasource, field.name, { discrete: !nowDiscrete });
                  }}
                >
                  {(workbookSource?.fields?.[menu.field.name]?.discrete ?? menu.field.role === 'dimension')
                    ? 'Convert to Continuous'
                    : 'Convert to Discrete'}
                </button>
                <div className="dp-menu-heading" style={{ padding: '4px 12px', fontSize: 11, color: '#666' }}>Change Data Type</div>
                {([
                  ['Number (decimal)', 'real'],
                  ['Number (whole)', 'integer'],
                  ['Date & Time', 'datetime'],
                  ['Date', 'date'],
                  ['String', 'string'],
                  ['Boolean', 'boolean'],
                ] as const).map(([label, type]) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitemradio"
                    aria-checked={(workbookSource?.fields?.[menu.field.name]?.type ?? menu.field.type) === type}
                    data-testid={`dp-type-${type}`}
                    onClick={() => {
                      if (menu.kind !== 'field') return;
                      const name = menu.field.name;
                      setMenu(null);
                      setFieldMeta(datasource, name, { type });
                    }}
                  >
                    {(workbookSource?.fields?.[menu.field.name]?.type ?? menu.field.type) === type ? '✓ ' : '\u00a0\u00a0\u00a0'}{label}
                  </button>
                ))}
                {GEO_ROLES.map(([label, value]) => (
                  <button
                    key={label}
                    type="button"
                    role="menuitem"
                    data-testid={`dp-geo-${value ?? 'none'}`}
                    onClick={() => {
                      if (menu.kind !== 'field') return;
                      const name = menu.field.name;
                      setMenu(null);
                      setFieldMeta(datasource, name, { geo: value });
                    }}
                  >
                    {`Geographic Role ▸ ${label}`}
                  </button>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="dp-convert"
                  onClick={() => {
                    if (menu.kind !== 'field') return;
                    const field = menu.field;
                    const role: Field['role'] =
                      field.role === 'dimension' ? 'measure' : 'dimension';
                    setMenu(null);
                    setFieldMeta(datasource, field.name, { role });
                  }}
                >
                  {menu.field.role === 'dimension'
                    ? 'Convert to Measure'
                    : 'Convert to Dimension'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (menu.kind !== 'field') return;
                    const name = menu.field.name;
                    setMenu(null);
                    setFieldMeta(datasource, name, { hidden: !workbookSource?.fields?.[name]?.hidden });
                  }}
                >
                  {workbookSource?.fields?.[menu.field.name]?.hidden ? 'Unhide' : 'Hide'}
                </button>
              </>
            ) : menu.kind === 'folder' ? (
              <>
                <button type="button" role="menuitem" data-testid="dp-folder-rename"
                  onClick={() => {
                    if (menu.kind !== 'folder') return;
                    const old = menu.name;
                    setMenu(null);
                    setFolderPrompt({ value: old, run: (name) => moveToFolder(folderMembers(old), name) });
                  }}>
                  Rename…
                </button>
                <button type="button" role="menuitem" className="dp-danger" data-testid="dp-folder-delete"
                  onClick={() => {
                    if (menu.kind !== 'folder') return;
                    const old = menu.name;
                    setMenu(null);
                    moveToFolder(folderMembers(old), undefined);
                  }}>
                  Delete Folder
                </button>
              </>
            ) : menu.kind === 'view' ? (
              <>
                <button type="button" role="menuitem" data-testid="dp-view-sort-name" onClick={() => { setMenu(null); setSortByName(true); }}>
                  {sortByName ? '✓ ' : ''}Sort by Name
                </button>
                <button type="button" role="menuitem" data-testid="dp-view-sort-source" onClick={() => { setMenu(null); setSortByName(false); }}>
                  {!sortByName ? '✓ ' : ''}Sort by Data Source Order
                </button>
                <button type="button" role="menuitem" data-testid="dp-view-group-folder" onClick={() => { setMenu(null); setGroupByFolder((v) => !v); }}>
                  {groupByFolder ? '✓ ' : ''}Group by Folder
                </button>
                <button type="button" role="menuitem" data-testid="dp-view-show-hidden" onClick={() => { setMenu(null); setShowHidden((v) => !v); }}>
                  {showHidden ? '✓ ' : ''}Show Hidden Fields
                </button>
                <button type="button" role="menuitem" data-testid="dp-view-tooltips" onClick={() => { setMenu(null); setFieldTooltips((v) => !v); }}>
                  {fieldTooltips ? '✓ ' : ''}Show Field Tooltips
                </button>
              </>
            ) : menu.kind === 'parameter' ? (
              <>
                {(() => {
                  if (menu.kind !== 'parameter') return null;
                  const name = menu.name;
                  const entry = (testid: string, label: string, run: () => void, danger = false) => (
                    <button key={testid} type="button" role="menuitem" data-testid={testid} className={danger ? 'dp-danger' : undefined}
                      onClick={() => { setMenu(null); run(); }}>
                      {label}
                    </button>
                  );
                  return (
                    <>
                      {entry('dp-param-show', parameterShown(name) ? 'Hide Parameter Control' : 'Show Parameter Control', () => toggleParameterCard(name))}
                      {entry('dp-param-edit', 'Edit Parameter…', () => window.dispatchEvent(new CustomEvent('chartlane:edit-parameter', { detail: { name } })))}
                      {entry('dp-param-duplicate', 'Duplicate', () => {
                        const src = workbook.parameters.find((p) => p.name === name);
                        if (!src) return;
                        let n = 2;
                        while (workbook.parameters.some((p) => p.name === `${name} (copy${n > 2 ? ` ${n}` : ''})`)) n += 1;
                        useStore.getState().addParameter({ ...src, name: `${name} (copy${n > 2 ? ` ${n}` : ''})` });
                      })}
                      {entry('dp-param-rename', 'Rename…', () => {
                        const src = workbook.parameters.find((p) => p.name === name);
                        if (!src) return;
                        setFolderPrompt({ value: name, run: (next) => useStore.getState().updateParameter(name, { ...src, name: next }) });
                      })}
                      {entry('dp-param-delete', 'Delete', () => {
                        const used = workbook.calcs.filter((c) => c.formula.includes(`[${name}]`));
                        const text = used.length
                          ? `"${name}" is used by ${used.length} calculation${used.length > 1 ? 's' : ''} (${used.map((c) => c.name).join(', ')}). Delete it anyway?`
                          : `Delete parameter "${name}"?`;
                        if (window.confirm(text)) useStore.getState().deleteParameter(name);
                      }, true)}
                    </>
                  );
                })()}
              </>
            ) : menu.kind === 'hierarchy' ? (
              <button
                type="button"
                role="menuitem"
                className="dp-danger"
                onClick={() => {
                  if (menu.kind !== 'hierarchy') return;
                  const name = menu.name;
                  setMenu(null);
                  removeHierarchy(datasource, name);
                }}
              >
                Remove Hierarchy
              </button>
            ) : (
              <>
                {menu.kind === 'set' && (workbook.datasources.find((item) => item.id === datasource)?.sets ?? []).find((item) => item.name === menu.name && (item.fields || item.combine)) ? (
                  <button
                    key="edit-combined"
                    type="button"
                    role="menuitem"
                    data-testid="set-edit-combined"
                    onClick={() => {
                      if (menu.kind !== 'set') return;
                      setCombinedDialog({ edit: menu.name });
                      setMenu(null);
                    }}
                  >
                    Edit…
                  </button>
                ) : (
                  dialogItem('Edit…', menu.kind, menu.field)
                )}
                {menu.kind === 'set' && (
                  <>
                    <button
                      key="show-set"
                      type="button"
                      role="menuitem"
                      data-testid="set-show"
                      onClick={() => {
                        if (menu.kind !== 'set') return;
                        const state = useStore.getState();
                        const sheet = state.workbook.sheets[state.activeTab];
                        if (!sheet) return;
                        const shown = sheet.shownSets ?? [];
                        state.replaceSheet({
                          ...sheet,
                          shownSets: shown.includes(menu.name) ? shown.filter((n) => n !== menu.name) : [...shown, menu.name],
                        });
                        setMenu(null);
                      }}
                    >
                      {(activeSheetSpec?.shownSets ?? []).includes(menu.name) ? 'Hide Set' : 'Show Set'}
                    </button>
                    <button
                      key="set-add-filter"
                      type="button"
                      role="menuitem"
                      data-testid="set-add-filter"
                      onClick={() => {
                        if (menu.kind !== 'set') return;
                        // Show Members In Set: a categorical filter on the set's In / Out field.
                        const pill = { field: menu.name, agg: 'NONE' as const, discrete: true, date: null, tableCalc: null, alias: null };
                        useStore.getState().addFilter(pill, { field: pill, kind: 'categorical', context: false, values: ['In'], exclude: false, show: true });
                        setMenu(null);
                      }}
                    >
                      Add to Filters
                    </button>
                  </>
                )}
                {menu.kind === 'set' && (workbook.datasources.find((item) => item.id === datasource)?.sets ?? []).length > 1 && (
                  <button
                    key="combine-sets"
                    type="button"
                    role="menuitem"
                    data-testid="set-combine"
                    onClick={() => {
                      if (menu.kind !== 'set') return;
                      setCombinedDialog({ seed: menu.name });
                      setMenu(null);
                    }}
                  >
                    Combine Sets…
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="dp-danger"
                  onClick={() => {
                    if (menu.kind === 'group') {
                      removeGroup(datasource, menu.name);
                    } else if (menu.kind === 'set') {
                      removeSet(datasource, menu.name);
                    } else if (menu.kind === 'bin') {
                      removeBin(datasource, menu.name);
                    }
                    setMenu(null);
                  }}
                >
                  Remove
                </button>
              </>
            )}
          </div>
        </>
      )}

      {paneTab === 'data' && renaming && (
        <input
          className="dp-rename-input"
          data-testid="dp-rename-input"
          aria-label="Rename field"
          onFocus={(e) => e.currentTarget.select()}
          autoFocus
          style={{ position: 'fixed', left: 80, top: 160, zIndex: 60, width: 200 }}
          value={renaming.value}
          onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
          onBlur={() => setRenaming(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setRenaming(null);
            if (e.key !== 'Enter') return;
            const next = renaming.value.trim();
            const r = renaming;
            setRenaming(null);
            if (!next || next === r.name) return;
            if (r.calc) updateCalc(r.calc.datasource, r.calc.name, { ...r.calc, name: next });
            else setFieldMeta(datasource, r.name, { caption: next });
          }}
        />
      )}
      {paneTab === 'data' && folderPrompt && (
        <input
          className="dp-rename-input"
          data-testid="dp-folder-input"
          aria-label="Folder name"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          style={{ position: 'fixed', left: 80, top: 160, zIndex: 60, width: 200 }}
          value={folderPrompt.value}
          onChange={(e) => setFolderPrompt({ ...folderPrompt, value: e.target.value })}
          onBlur={() => setFolderPrompt(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setFolderPrompt(null);
            if (e.key !== 'Enter') return;
            const name = folderPrompt.value.trim();
            const run = folderPrompt.run;
            setFolderPrompt(null);
            if (name) run(name);
          }}
        />
      )}
      {paneTab === 'data' && described && (
        <>
          <div className="dp-menu-backdrop" aria-hidden="true" onMouseDown={() => setDescribed(null)} />
          <div
            className="dp-menu"
            role="dialog"
            aria-label="Describe field"
            data-testid="dp-describe"
            tabIndex={-1}
            ref={(el) => el?.focus()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDescribed(null);
            }}
            style={{ position: 'fixed', left: 80, top: 160, zIndex: 1002, whiteSpace: 'pre-wrap', maxWidth: 360, padding: 8 }}
          >
            {described}
            <div style={{ textAlign: 'right', marginTop: 6 }}>
              <button type="button" data-testid="dp-describe-close" onClick={() => setDescribed(null)}>Close</button>
            </div>
          </div>
        </>
      )}

      {paneTab === 'data' && defaultFormatField && (
        <FormatDialog
          field={defaultFormatField.name}
          isDate={defaultFormatField.type === 'date' || defaultFormatField.type === 'datetime'}
          sample={defaultFormatField.type === 'date' || defaultFormatField.type === 'datetime' ? '2024-03-15' : 1234.5}
          value={workbookSource?.fields?.[defaultFormatField.name]?.format ?? {}}
          onSave={(value) => {
            setFieldMeta(datasource, defaultFormatField.name, { format: value });
            setDefaultFormatField(null);
          }}
          onClose={() => setDefaultFormatField(null)}
        />
      )}
      {paneTab === 'data' && dateProps && (
        <DateFieldPropsDialog
          field={dateProps.name}
          fiscalYearStart={workbookSource?.fields?.[dateProps.name]?.fiscalYearStart}
          weekStart={workbookSource?.fields?.[dateProps.name]?.weekStart}
          onSave={(value) => setFieldMeta(datasource, dateProps.name, value)}
          onClose={() => setDateProps(null)}
        />
      )}
      {paneTab === 'data' && customDate && (
        <CustomDateDialog field={customDate.name} datasource={datasource} onClose={() => setCustomDate(null)} />
      )}

      {paneTab === 'data' && combinedDialog && (
        <CombinedSetDialog
          datasource={datasource}
          edit={combinedDialog.edit}
          seed={combinedDialog.seed}
          onClose={() => setCombinedDialog(null)}
        />
      )}

      {paneTab === 'data' && dialog && (
        <FieldDialogs
          kind={dialog.kind}
          datasource={datasource}
          field={dialog.field}
          extraLevel={dialog.extra}
          onClose={() => setDialog(null)}
        />
      )}

      {paneTab === 'data' && propsField && (
        <FieldPropsDialog
          field={propsField.name}
          role={propsField.role}
          type={propsField.type}
          meta={workbookSource?.fields?.[propsField.name] ?? {}}
          onSave={(patch) => {
            setFieldMeta(datasource, propsField.name, patch);
            setPropsField(null);
          }}
          onClose={() => setPropsField(null)}
        />
      )}

      {renameOpen && workbookSource && (
        <RenameSourceDialog
          name={workbookSource.name}
          onRename={(next) => {
            applyWorkbook({ ...workbook, datasources: workbook.datasources.map((d) => (d.id === datasource ? { ...d, name: next } : d)) });
            setRenameOpen(false);
          }}
          onClose={() => setRenameOpen(false)}
        />
      )}

      {blendOpen && activeSheet?.blend && (
        <BlendDialog
          blend={activeSheet.blend}
          names={Object.fromEntries(workbook.datasources.map((d) => [d.id, d.name]))}
          fields={Object.fromEntries(Object.entries(fieldsByDatasource).map(([id, list]) => [id, list.map((f) => f.name)]))}
          onSave={(next) => {
            useStore.getState().replaceSheet({ ...useStore.getState().workbook.sheets[activeTab], blend: next });
            setBlendOpen(false);
          }}
          onClose={() => setBlendOpen(false)}
        />
      )}

      {paneTab === 'data' && replaceOpen && workbookSource && (
        <ReplaceSourceDialog
          current={workbookSource}
          sources={workbook.datasources}
          onReplace={(toId) => {
            applyWorkbook(replaceSource(workbook, datasource, toId));
            setDatasource(toId);
            setReplaceOpen(false);
          }}
          onClose={() => setReplaceOpen(false)}
        />
      )}

      {publishOpen && workbookSource && (
        <PublishDialog
          open
          kind="datasources"
          workbook={{
            ...workbook,
            datasources: [workbookSource],
            calcs: workbook.calcs.filter((calc) => calc.datasource === datasource),
            sheets: {},
            dashboards: {},
          }}
          defaultName={workbookSource.name}
          onClose={() => setPublishOpen(false)}
          onPublished={() => setPublishOpen(false)}
        />
      )}

      {paneTab === 'data' && customSqlOpen && (
        <CustomSqlDialog
          parameters={workbook.parameters}
          busy={customSqlBusy}
          error={customSqlError}
          key={customSqlStart}
          initialSql={customSqlStart}
          currentConnection={currentConnectionForm || storeParentId ? { name: workbookSource?.name ?? sources.find((s) => s.id === datasource)?.name ?? 'Data source' } : undefined}
          onPreview={currentConnectionForm || storeParentId ? previewCustomSql : undefined}
          onSubmit={submitCustomSql}
          onClose={closeCustomSql}
        />
      )}
    </aside>
  );
}

export default DataPane;
