// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export const MEASURE_NAMES = ':Measure Names';
export const MEASURE_VALUES = ':Measure Values';

export type FieldType =
  | 'string'
  | 'integer'
  | 'real'
  | 'date'
  | 'datetime'
  | 'boolean';

export type FieldRole = 'dimension' | 'measure';

export type Agg =
  | 'SUM'
  | 'AVG'
  | 'MIN'
  | 'MAX'
  | 'COUNT'
  | 'COUNTD'
  | 'MEDIAN'
  | 'ATTR'
  | 'NONE'
  /** An aggregate calculation used as is: no second aggregation is applied. */
  | 'AGG'
  | 'stdev'
  | 'STDEV'
  | 'stdevp'
  | 'STDEVP'
  | 'var'
  | 'VAR'
  | 'varp'
  | 'VARP'
  | 'percentile'
  | `PERCENTILE:${number}`
  | 'collect'
  | 'COLLECT'
  | 'attr';

export type Aggregation = Agg;

export type DatasourceKind = 'extract' | 'live';

export interface Datasource {
  id: string;
  name: string;
  kind?: DatasourceKind;
  rows?: number | null;
  startOfWeek?: string;
  fiscalYearStart?: number;
  filters?: Filter[];
  fields?: Record<string, FieldMeta>;
  hierarchies?: Hierarchy[];
  groups?: GroupDef[];
  sets?: SetDef[];
  bins?: BinDef[];
  published?: { id: string };
  /** Set on a duplicate: the id of the stored source it reads from. */
  source?: string;
  model?: DatasourceModel;
  /** The Live/Extract choice made on the Data Source page. */
  mode?: 'live' | 'extract';
  extract?: ExtractSpec;
  /** Create Extract dialog: filters, aggregation, number of rows. */
  extractOptions?: import('./datasource/types2').ExtractOptions;
  /** ISO time of the last extract refresh. */
  lastRefresh?: string;
}

export interface ExtractSpec {
  mode: 'full' | 'incremental';
  key: string;
  /** Create Extract dialog options. */
  aggregate?: boolean;
  rollup?: 'none' | 'year' | 'quarter' | 'month' | 'week' | 'day' | 'hour';
  rows?: 'all' | 'top';
  topN?: number;
}

export interface DatasourceModel {
  tables?: Array<{
    id: string;
    name: string;
    connection?: unknown;
    table?: string;
    custom_sql?: string;
  }>;
  logical?: Array<{
    id: string;
    name?: string;
    physical?: {
      root: string;
      joins?: Array<{
        left: string;
        right: string;
        type: 'inner' | 'left' | 'right' | 'full';
        on: Array<{ left: string; op: string; right: string }>;
      }>;
      unions?: Array<{
        id: string;
        tables?: string[];
        wildcard?: { pattern: string; folder?: string };
        addSourceColumn?: boolean;
      }>;
    };
  }>;
  relationships?: Array<{
    from: string;
    to: string;
    on: Array<{ left: string; op: string; right: string }>;
    cardinality?: { from: 'one' | 'many'; to: 'one' | 'many' };
    integrity?: { from: 'all' | 'some'; to: 'all' | 'some' };
  }>;
}

export interface FieldMeta {
  aliases?: Record<string, string>;
  hidden?: boolean;
  caption?: string;
  folder?: string;
  /** Default for a pill dropped from the data pane: discrete (blue) or continuous (green). */
  discrete?: boolean;
  geo?: string | null;
  role?: FieldRole;
  type?: FieldType;
  defaultAgg?: Agg;
  format?: FormatSpec;
  comment?: string;
  /** Date fields: month the fiscal year starts (1-12) and the first day of the week (0 = Sunday). */
  fiscalYearStart?: number;
  weekStart?: number;
}

export interface Hierarchy {
  name: string;
  levels: string[];
}

export interface GroupDef {
  name: string;
  field: string;
  members: Record<string, string[]>;
  includeOther?: boolean;
}

export interface SetDef {
  name: string;
  /** Member sets and condition / top sets hold one field; combined-field and combined sets have none. */
  field?: string;
  members?: ScalarValue[];
  /** Combined-field set: In for the listed combinations (one value per field, in order; null matches NULL). */
  fields?: string[];
  tuples?: (ScalarValue | null)[][];
  /** Combined set: union / intersect / except of earlier sets. */
  combine?: { op: 'union' | 'intersect' | 'except'; sets: string[] };
  exclude?: boolean;
  /** Set by condition: an aggregate test such as SUM([Sales]) > 1000. */
  condition?: string | null;
  /** Top / Bottom N by an aggregated measure. */
  top?: { n: number; by: { field: string; agg: string }; direction: 'top' | 'bottom' } | null;
}

export interface BinDef {
  name: string;
  field: string;
  size: number;
  sizeParam?: string | null;
}

export interface Field {
  name: string;
  type: FieldType;
  role: FieldRole;
  geo?: string | null;
  source?: string;
  /** A calculation whose formula is already an aggregate (SUM([Profit])/SUM([Sales])). */
  aggregate?: boolean;
  /** Data pane override of the default pill: true = discrete, false = continuous. */
  discrete?: boolean;
  /** Default Properties > Aggregation: what a measure dropped on a shelf is aggregated by. */
  defaultAgg?: Agg;
}

export interface Calc {
  datasource: string;
  name: string;
  formula: string;
  /** Set by the engine's validator when the formula is already an aggregate. */
  isAggregate?: boolean;
}

export type ParameterType = 'string' | 'integer' | 'real' | 'date' | 'boolean';
export type ParameterValue = string | number | boolean;

export interface ParameterListItem {
  value: ParameterValue;
  alias?: string | null;
}

export type ParameterAllowed =
  | { kind: 'all' }
  | { kind: 'list'; list: ParameterListItem[] }
  | {
      kind: 'range';
      min: number | string;
      max: number | string;
      step?: number;
    };

export interface Parameter {
  name: string;
  type: ParameterType;
  value: ParameterValue;
  allowed?: ParameterAllowed | null;
  format?: FormatSpec;
}

export type DatePart =
  | 'year'
  | 'quarter'
  | 'month'
  | 'week'
  | 'day'
  | 'weekday'
  | 'hour'
  | 'minute'
  | 'second'
  | 'dayofyear'
  | 'isoweek'
  | 'isoyear'
  | 'isoquarter'
  | 'monthyear';

export interface PillDate {
  part: DatePart;
  mode: 'part' | 'trunc';
}

export type TableCalcType =
  | 'running_total'
  | 'difference'
  | 'percent_difference'
  | 'percent_of_total'
  | 'rank'
  | 'percentile'
  | 'moving_average'
  | 'index'
  | 'yoy_growth'
  | 'compound_growth'
  | 'ytd_total';

export type ComputeUsing =
  | 'table_across'
  | 'table_down'
  | 'table_across_then_down'
  | 'pane_down'
  | 'pane_across'
  | 'cell'
  | 'fields';

export interface TableCalcWindow {
  prev: number;
  next: number;
}

export interface TableCalc {
  type: TableCalcType;
  agg?: Agg | null;
  computeUsing: ComputeUsing;
  fields?: string[] | null;
  relativeTo?: 'previous' | 'next' | 'first' | 'last' | null;
  window?: TableCalcWindow | null;
  rankType?: 'competition' | 'dense' | 'unique' | null;
  direction?: 'asc' | 'desc' | null;
  restartEvery?: string | null;
  atLevel?: string | null;
  sortBy?: { pill: Pill; direction: 'asc' | 'desc' } | null;
}

export interface Pill {
  field: string;
  agg: Agg;
  /** Total Using on a measure pill: how its totals and subtotals are computed (the engine honours it). */
  totalUsing?: 'auto' | 'sum' | 'avg' | 'min' | 'max';
  discrete: boolean;
  date?: PillDate | null;
  tableCalc?: TableCalc | null;
  alias?: string | null;
  percentile?: number;
}

export type MarkType =
  | 'automatic'
  | 'bar'
  | 'line'
  | 'area'
  | 'circle'
  | 'square'
  | 'shape'
  | 'text'
  | 'pie'
  | 'gantt'
  | 'map';

export interface PaletteSpec {
  type: 'diverging' | 'sequential' | 'stepped';
  low?: string;
  mid?: string;
  high?: string;
  steps?: number;
  reverse?: boolean;
  center?: number;
  min?: number | null;
  max?: number | null;
}

/**
 * Historical palette name retained as an interface for compatibility.
 * PaletteSpec now describes all supported palette types.
 */
export interface DivergingPalette extends PaletteSpec {
  low?: string;
  high?: string;
}

export type ColorPalette = string | DivergingPalette;

export interface FontSpec {
  family?: string;
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
}

export interface LabelOptions {
  show?: boolean;
  which?: 'all' | 'minmax' | 'selected' | 'highlighted' | 'ends';
  font?: FontSpec;
  align?: string;
  direction?: string;
  matchColor?: boolean;
  halo?: boolean;
  /** Keep labels that collide with their neighbours (Tableau hides them by default). */
  allowOverlap?: boolean;
}

export interface Marks {
  type: MarkType;
  /** 'treemap': packed rectangles sized by the Size measure; 'packed': packed bubbles; 'boxplot': a box-and-whisker per member over the underlying records. */
  layout?: 'treemap' | 'packed' | 'boxplot';
  color: Pill | null;
  size: Pill | null;
  shape: Pill | null;
  angle: Pill | null;
  /** Path card (Line / Polygon): the field that orders the points of a line. */
  path?: Pill | null;
  label: Pill[];
  detail: Pill[];
  tooltip: Pill[];
  colorPalette?: ColorPalette | null;
  /** Colours assigned to individual members of a discrete colour field. */
  colorMap?: Record<string, string>;
  shapePalette?: Record<string, string>;
  sizeValue?: number;
  opacity?: number;
  border?: { color: string } | null;
  stack?: 'auto' | 'on' | 'off';
  labelOptions?: LabelOptions;
  line?: {
    type?: 'linear' | 'step' | 'jump';
    width?: number;
    markers?: boolean;
  };
  tooltipText?: string;
  tooltipSheet?: string | null;
  /** Edit Tooltip > Show tooltips (default on). */
  showTooltips?: boolean;
  /** Label tile > Text: label text with <Field> tokens, <b>, <i> (formatting is ignored on the chart). */
  labelText?: string;
}

export type MarksCard = Partial<Marks>;

export type ScalarValue = string | number | boolean | null;

export interface RelativeDateFilter {
  unit: 'day' | 'week' | 'month' | 'quarter' | 'year';
  last: number;
  anchor: string;
  includeCurrent: boolean;
  next?: number;
  toDate?: boolean;
}

export interface TopFilter {
  n: number;
  nParam?: string | null;
  by: Pill;
  direction: 'top' | 'bottom';
}

export interface Filter {
  field: Pill;
  kind:
    | 'categorical'
    | 'range'
    | 'relative_date'
    | 'top'
    | 'condition'
    | 'wildcard'
    | 'formula'
    | 'tuples';
  /** kind 'tuples': the fields and one value per field for each kept / excluded combination. */
  fields?: Pill[];
  tuples?: (ScalarValue | null)[][];
  context: boolean;
  values?: ScalarValue[] | null;
  exclude?: boolean | null;
  min?: number | string | null;
  max?: number | string | null;
  special?: 'null' | 'non_null';
  relative?: RelativeDateFilter | null;
  top?: TopFilter | null;
  condition?: string | null;
  show: boolean;
  wildcard?: {
    match: 'contains' | 'starts_with' | 'ends_with' | 'exactly';
    value: string;
  };
  onlyRelevant?: boolean;
  applyTo?: 'all' | 'selected' | 'this';
  applyToSheets?: string[];
  includeNull?: boolean;
  formula?: string;
  mode?:
    | 'multi'
    | 'single'
    | 'dropdown'
    | 'dropdown_multi'
    | 'single_slider'
    | 'slider'
    | 'wildcard';
  /** Show Apply Button: edits on the card wait for OK (Cancel drops them). */
  applyButton?: boolean;
  /** Customize: the card's own title and width in pixels. */
  card?: { title?: string; width?: number; titleFont?: FontSpec; font?: FontSpec };
}

export interface Annotation {
  id: string;
  type: 'mark' | 'point' | 'area';
  text: string;
  /** Anchor on the view, in pixels from the plot area's top left. */
  x: number;
  y: number;
  /** Text box position, same coordinates. */
  bx: number;
  by: number;
  /** Data anchors (a Mark annotation follows its mark; point and area use fractions of the view). The pixel fields above are the legacy fallback. */
  fx?: number;
  fy?: number;
  /** Area annotations: the rectangle's half size, as fractions of the view. */
  fw?: number;
  fh?: number;
  /** The text box's offset from the anchor, in pixels. */
  dx?: number;
  dy?: number;
  /** The annotated mark, for a Mark annotation. */
  field?: string;
  values?: string[];
  /** Formatted values of the annotated mark by column name, for <Field> tokens in the text. */
  data?: Record<string, string>;
}

export interface SortSpec {
  field: string;
  by: 'field' | 'manual' | 'alpha';
  pill: Pill | null;
  direction: 'asc' | 'desc';
  order: ScalarValue[];
  /** Inner dimension sorted by field: within each parent (default) or by its value over all parents (false). */
  nested?: boolean;
  /** Manual order per parent member: the outer dimension and one order for each of its members. */
  parent?: string;
  orders?: Record<string, ScalarValue[]>;
}

export type Sort = SortSpec;

export interface Totals {
  grandRow: boolean;
  grandColumn: boolean;
  subtotals: boolean;
  position?: 'after' | 'before';
  aggregation?: 'auto' | 'sum' | 'avg' | 'min' | 'max';
  subtotalFields?: string[];
  // Preserve additional engine-echoed totals options during workbook
  // round-trips. Known options above retain their precise property types.
  [key: string]: boolean | string | string[] | undefined;
}

export interface FormatSpec {
  number?: string | null;
  decimals?: number | null;
  tableau?: string;
  units?: 'none' | 'K' | 'M' | 'B';
  prefix?: string;
  suffix?: string;
  negative?: 'minus' | 'parens';
  null?: string;
  date?: string;
}

export interface AxisSpec {
  range?: 'auto' | 'fixed';
  min?: number | null;
  max?: number | null;
  reversed?: boolean;
  scale?: 'linear' | 'log';
  title?: string;
  showHeader?: boolean;
  zeroLine?: boolean;
  gridLines?: boolean;
  tickMarks?: 'auto' | 'none' | 'fixed';
  synchronize?: boolean;
}

export interface ReferenceLine {
  id: string;
  axis: 'rows' | 'columns';
  kind: 'line' | 'band' | 'distribution';
  scope: 'table' | 'pane' | 'cell';
  formula: string;
  field?: Pill | null;
  constant?: number | null;
  label?: 'value' | 'computation' | 'custom';
  labelText?: string;
  format?: FormatSpec;
  from?: {
    formula: string;
    constant: number | null;
  };
  to?: {
    formula: string;
    constant: number | null;
  };
  percentiles?: number[];
  /** Formatting (Edit Reference Line > Formatting). */
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  color?: string;
  thickness?: number;
  /** Fill colour of a band or distribution. */
  fill?: string;
  /** Keep a line recalculated on the filtered data. */
  recalculated?: boolean;
  tooltip?: 'none' | 'automatic' | 'custom';
}

export interface PagesUi {
  speed?: 'slow' | 'normal' | 'fast';
  history?: {
    show: boolean;
    mode: 'marks' | 'trails';
    fade?: boolean;
    length?: 'all' | number;
  };
}

export interface TrendLineSpec {
  id: string;
  model: 'linear' | 'log' | 'exp' | 'poly' | 'power';
  field?: Pill | null;
  degree?: number;
  confidence?: boolean;
  perColor?: boolean;
  forceZero?: boolean;
  showEquation?: boolean;
}

export interface ForecastSpec {
  periods: number;
  model?: 'auto' | 'additive' | 'multiplicative' | 'none';
  confidence?: 90 | 95 | 99;
  ignoreLast?: number;
  perColor?: boolean;
}

export interface BlendSpec {
  primary: string;
  secondaries: Array<{
    datasource: string;
    links: Array<{
      primaryField: string;
      secondaryField: string;
      active: boolean;
    }>;
  }>;
}

export interface SheetSpec {
  /** Pill labels whose headers/axis labels are hidden (Show Header off). */
  hideHeaders?: string[];
  /** Render-only: each measure's min and max over ALL pages, keyed by result column, so panes keep one axis range from page to page. */
  pageExtents?: Record<string, [number, number]>;
  /** Header labels turned 90 degrees (right-click a header > Rotate Label): the pill labels. */
  rotateLabels?: string[];
  /** The legend card is folded away (Hide Card). */
  hideLegend?: boolean;
  /** Text annotations on the view (Annotate > Mark / Point / Area). */
  annotations?: Annotation[];
  /** Parameters whose control card is shown on this sheet. */
  shownParameters?: string[];
  /** Set control cards shown on the sheet (Show Set). */
  shownSets?: string[];
  showMissing?: string[];
  /** Pill labels left out of the default tooltip (Include in Tooltip off). */
  tooltipExclude?: string[];
  datasource: string;
  blend?: BlendSpec | null;
  columns: Pill[];
  rows: Pill[];
  marks: Marks;
  measureValues: Pill[];
  filters: Filter[];
  sort: SortSpec[];
  totals: Totals;
  dualAxis: boolean;
  /** false = Analysis > Aggregate Measures off: every record is a mark, measures are not summed. */
  aggregateMeasures?: boolean;
  combinedAxis?: boolean;
  format: Record<string, FormatSpec>;
  title: string;
  hidden?: boolean;
  tabColor?: string;
  axes?: Record<string, AxisSpec>;
  marksCards?: Record<string, MarksCard>;
  referenceLines?: ReferenceLine[];
  pages?: Pill | null;
  pagesUi?: PagesUi;
  trendLines?: TrendLineSpec[];
  forecast?: ForecastSpec | null;
  /** Analytics > Cluster: the number of clusters (null picks it automatically); the Clusters field sits on Colour. */
  cluster?: { k: number | null };
  /** Format > Legend: the legend title text and the fonts of its title and entries. */
  /** Parameter cards: Format… per parameter name (title text and fonts). */
  parameterFormat?: Record<string, { title?: string; titleFont?: FontSpec; labelFont?: FontSpec }>;
  legendFormat?: { title?: string; titleFont?: FontSpec; labelFont?: FontSpec };
  fit?: 'standard' | 'width' | 'height' | 'entire';
  formatPanes?: Record<
    string,
    {
      font?: FontSpec;
      shading?: string;
      border?: {
        color?: string;
        style?: string;
        width?: number;
      };
      lines?: boolean;
      banding?: boolean;
      zeroLines?: boolean;
    }
  >;
  showEmpty?: {
    rows?: boolean;
    columns?: boolean;
    missingValues?: 'gaps' | 'zero';
  };
}

export interface DashboardSize {
  mode: 'fixed' | 'automatic';
  w: number;
  h: number;
}

export type ZoneType =
  | 'sheet'
  | 'filter'
  | 'parameter'
  | 'legend'
  | 'text'
  | 'image'
  | 'blank'
  | 'container';

export interface Zone {
  id: string;
  type: ZoneType;
  sheet?: string | null;
  field?: string | null;
  text?: string | null;
  direction?: 'horizontal' | 'vertical' | null;
  children?: string[] | null;
  x: number;
  y: number;
  w: number;
  h: number;
  floating: boolean;
}

export interface DashAction {
  type: 'filter' | 'highlight' | 'url';
  source: string[];
  targets: string[];
  on: 'select' | 'hover' | 'menu';
  fields?: string[] | null;
  clear?: 'show_all' | 'keep' | 'exclude' | null;
  url?: string | null;
}

export interface DashboardSpec {
  size: DashboardSize;
  /** Show the dashboard's name as a title above the layout. */
  showTitle?: boolean;
  zones: Zone[];
  actions: DashAction[];
}

export interface Workbook {
  chartlane: string;
  name: string;
  datasources: Datasource[];
  calcs: Calc[];
  parameters: Parameter[];
  sheets: Record<string, SheetSpec>;
  dashboards: Record<string, DashboardSpec>;
  order: string[];
  theme?: {
    font?: FontSpec;
    shading?: string;
    border?: { color?: string; style?: string; width?: number };
  };
}

export type QueryShelf =
  | 'rows'
  | 'columns'
  | 'color'
  | 'size'
  | 'label'
  | 'detail'
  | 'tooltip'
  | 'shape'
  | 'measure_values'
  | 'filter'
  | 'pages';

export interface QueryColumn {
  key: string;
  name: string;
  field: string;
  source?: string;
  shelf: QueryShelf;
  type: FieldType;
  role: FieldRole;
  discrete: boolean;
  agg: Agg;
  format?: FormatSpec;
  alias?: Record<string, string>;
}

export type QueryValue = ScalarValue;

export interface QueryTotals {
  grand: QueryValue[][];
  sub: QueryValue[][];
  position?: string;
  aggregation?: string;
}

export interface ReferenceLineEntry {
  pane?: Record<string, unknown>;
  value?: number | null;
  from?: number | null;
  to?: number | null;
  values?: Array<{ percentile: number; value: number | null }>;
}

export interface ComputedReferenceLine {
  id: string | null;
  axis?: string;
  kind?: string;
  scope?: string;
  label?: string;
  error?: string;
  values?: ReferenceLineEntry[];
}

export interface ComputedTrendLine {
  id: string;
  model: string;
  degree?: number;
  color?: string | null;
  page?: string | number | null;
  trail?: boolean;
  points: Array<{
    x: string | number;
    y: number;
    lower?: number | null;
    upper?: number | null;
  }>;
  equation?: string;
  r2?: number | null;
  pValue?: number | null;
  sse?: number | null;
  observations?: number;
  coefficients?: number[];
  rmse?: number | null;
  fit?: { rmse?: number | null };
  error?: string;
}

export interface ComputedForecast {
  model?: string;
  quality?: 'good' | 'ok' | 'poor';
  periods?: number;
  color?: string | null;
  page?: string | number | null;
  trail?: boolean;
  measures?: string[];
  rows: Array<{
    x: string | number;
    value: number;
    lower?: number | null;
    upper?: number | null;
  }>;
  error?: string;
}

export interface QueryResult {
  columns: QueryColumn[];
  rows: QueryValue[][];
  measureNames: string[];
  totals: QueryTotals;
  sql: string;
  ms: number;
  warnings: string[];
  referenceLines?: ComputedReferenceLine[];
  pages?: { field: string; values: Array<string | number> };
  trendLines?: ComputedTrendLine[];
  /** Present when the sheet has a Path: the indexes and names of the path columns; a line connects its points in this order. */
  path?: { columns: number[]; fields: string[]; order: 'ascending' };
  forecast?: ComputedForecast[] | null;
  axes?: Record<
    string,
    {
      min?: number | null;
      max?: number | null;
      scale?: string;
      reversed?: boolean;
      measures?: string[];
      synchronized?: boolean;
      fixed?: boolean;
    }
  >;
}

export interface FunctionInfo {
  name: string;
  category: string;
  syntax: string;
  description: string;
}

export interface CalcValidationError {
  message: string;
  pos: number | null;
}

export interface CalcValidation {
  ok: boolean;
  type: FieldType | null;
  role: FieldRole | null;
  isAggregate: boolean;
  error: CalcValidationError | null;
}

export function emptySheet(datasource: string): SheetSpec {
  return {
    datasource,
    columns: [],
    rows: [],
    marks: {
      type: 'automatic',
      color: null,
      size: null,
      shape: null,
      angle: null,
      label: [],
      detail: [],
      tooltip: [],
      colorPalette: null,
    },
    measureValues: [],
    filters: [],
    sort: [],
    totals: {
      grandRow: false,
      grandColumn: false,
      subtotals: false,
    },
    dualAxis: false,
    format: {},
    title: 'Sheet 1',
  };
}

export function emptyWorkbook(name: string): Workbook {
  return {
    chartlane: '0.1',
    name,
    datasources: [],
    calcs: [],
    parameters: [],
    sheets: {},
    dashboards: {},
    order: [],
  };
}

export function pillFor(field: Field): Pill {
  const isDate = field.type === 'date' || field.type === 'datetime';
  const pill: Pill = {
    field: field.name,
    agg: field.aggregate ? 'AGG' : field.role === 'measure' ? field.defaultAgg ?? 'SUM' : 'NONE',
    discrete: field.discrete ?? (field.role === 'dimension' && !isDate),
    date: null,
    tableCalc: null,
    alias: null,
  };

  if (isDate) {
    // Tableau: a date field dropped on a shelf is a discrete (blue) YEAR.
    // Continuous dates come from Exact Date or the green date part menu.
    pill.discrete = true;
    pill.date = { part: 'year', mode: 'part' };
  }

  return pill;
}

export function pillLabel(p: Pill): string {
  if (p.field === MEASURE_NAMES) {
    return 'Measure Names';
  }
  if (p.field === MEASURE_VALUES) {
    return 'Measure Values';
  }
  if (p.alias) {
    return p.alias;
  }

  if (p.date) {
    const part = p.date.part.toUpperCase();
    if (p.date.mode === 'part') {
      return `${part}(${p.field})`;
    }

    // A year truncation represents the continuous field itself. Other
    // truncations retain their granularity, such as MONTH(Order Date).
    if (p.date.part === 'year') {
      return p.field;
    }
    return `${part}(${p.field})`;
  }

  if (p.agg && p.agg !== 'NONE' && p.agg !== 'AGG') {
    return `${p.agg}(${p.field})`;
  }
  return p.field;
}
