// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { addReferenceLine, REFERENCE_ITEMS } from './analytics';
import { MEASURE_NAMES, MEASURE_VALUES, pillFor, pillLabel } from './types';
import type { Field, MarkType, Pill, SheetSpec } from './types';

export type ChartKind =
  | 'text'
  | 'heatmap'
  | 'highlight'
  | 'bar'
  | 'stacked-bar'
  | 'line'
  | 'area'
  | 'scatter'
  | 'pie'
  | 'gantt'
  | 'bubble'
  | 'dual-line'
  | 'histogram'
  | 'box'
  | 'map'
  | 'filled-map'
  | 'side-by-side-bar'
  | 'treemap'
  | 'circle'
  | 'side-by-side-circle'
  | 'discrete-line'
  | 'area-discrete'
  | 'dual-combo'
  | 'bullet';

export const CHARTS: Array<{
  kind: ChartKind;
  label: string;
  needs: string;
}> = [
  {
    kind: 'text',
    label: 'Text table',
    needs: 'One or more measures; dimensions are optional',
  },
  {
    kind: 'heatmap',
    label: 'Heat map',
    needs: 'One or more dimensions and one or more measures',
  },
  {
    kind: 'highlight',
    label: 'Highlight table',
    needs: 'One or more dimensions and one or more measures',
  },
  {
    kind: 'bar',
    label: 'Horizontal bars',
    needs: 'One or more measures; dimensions are optional',
  },
  {
    kind: 'stacked-bar',
    label: 'Stacked bars',
    needs: 'One or more dimensions and one or more measures',
  },
  {
    kind: 'line',
    label: 'Continuous lines',
    needs: 'A date dimension and one or more measures',
  },
  {
    kind: 'area',
    label: 'Area charts (continuous)',
    needs: 'A date dimension and one or more measures',
  },
  {
    kind: 'scatter',
    label: 'Scatter plots',
    needs: 'Two or more measures',
  },
  {
    kind: 'pie',
    label: 'Pie chart',
    needs: 'One or more dimensions and exactly one measure',
  },
  {
    kind: 'gantt',
    label: 'Gantt chart',
    needs: 'A date dimension and exactly one measure',
  },
  {
    kind: 'bubble',
    label: 'Packed bubbles',
    needs: 'One or more dimensions and exactly one measure',
  },
  {
    kind: 'dual-line',
    label: 'Dual lines',
    needs: 'A date dimension and exactly two measures',
  },
  {
    kind: 'histogram',
    label: 'Histogram',
    needs: 'Exactly one measure',
  },
  {
    kind: 'box',
    label: 'Box-and-whisker plots',
    needs: 'One or more dimensions and one or more measures',
  },
  {
    kind: 'map',
    label: 'Symbol map',
    needs: 'A geographic field',
  },
  {
    kind: 'filled-map',
    label: 'Filled map',
    needs: 'A geographic field',
  },
  {
    kind: 'side-by-side-bar',
    label: 'Side-by-side bars',
    needs: 'Two or more dimensions and one or more measures',
  },
  {
    kind: 'treemap',
    label: 'Treemap',
    needs: 'One or more dimensions and one or two measures',
  },
  {
    kind: 'circle',
    label: 'Circle views',
    needs: 'One or more dimensions and one or more measures',
  },
  {
    kind: 'side-by-side-circle',
    label: 'Side-by-side circles',
    needs: 'Two or more dimensions and one or more measures',
  },
  {
    kind: 'discrete-line',
    label: 'Discrete lines',
    needs: 'A date dimension and one or more measures',
  },
  {
    kind: 'area-discrete',
    label: 'Area charts (discrete)',
    needs: 'A date dimension and one or more measures',
  },
  {
    kind: 'dual-combo',
    label: 'Dual combination',
    needs: 'A date dimension and exactly two measures',
  },
  {
    kind: 'bullet',
    label: 'Bullet graphs',
    needs: 'One or more dimensions and one or two measures',
  },
];

interface Selection {
  dimensions: Field[];
  measures: Field[];
  date: Field | null;
  geo: Field | null;
}

function isDate(field: Field): boolean {
  return field.type === 'date' || field.type === 'datetime';
}

function hasGeo(field: Field): boolean {
  return field.geo !== null && field.geo !== undefined;
}

function readSelection(selected: Field[]): Selection {
  const dimensions = selected.filter((field) => field.role === 'dimension');
  const measures = selected.filter((field) => field.role === 'measure');

  return {
    dimensions,
    measures,
    date: dimensions.find(isDate) ?? null,
    geo: selected.find(hasGeo) ?? null,
  };
}

export function availability(selected: Field[]): Record<ChartKind, boolean> {
  const { dimensions, measures, date, geo } = readSelection(selected);
  const hasDimensions = dimensions.length >= 1;
  const hasMeasures = measures.length >= 1;
  const hasDateAndMeasure = date !== null && hasMeasures;

  return {
    // Text tables also support measure-only selections and selections with a
    // single dimension, so any selection containing a measure qualifies.
    text: hasMeasures,
    heatmap: hasDimensions && hasMeasures,
    highlight: hasDimensions && hasMeasures,
    bar: hasMeasures,
    'stacked-bar': hasDimensions && hasMeasures,
    line: hasDateAndMeasure,
    area: hasDateAndMeasure,
    scatter: measures.length >= 2,
    pie: hasDimensions && measures.length === 1,
    gantt: date !== null && measures.length === 1,
    bubble: hasDimensions && measures.length === 1,
    'dual-line': date !== null && measures.length === 2,
    histogram: measures.length === 1,
    box: hasDimensions && hasMeasures,
    map: geo !== null,
    'filled-map': geo !== null,
    'side-by-side-bar': dimensions.length >= 2 && hasMeasures,
    treemap: hasDimensions && (measures.length === 1 || measures.length === 2),
    circle: hasDimensions && hasMeasures,
    'side-by-side-circle': dimensions.length >= 2 && hasMeasures,
    'discrete-line': hasDateAndMeasure,
    'area-discrete': hasDateAndMeasure,
    'dual-combo': date !== null && measures.length === 2,
    bullet: hasDimensions && (measures.length === 1 || measures.length === 2),
  };
}

export function recommend(selected: Field[]): ChartKind {
  const { dimensions, measures, date, geo } = readSelection(selected);

  if (date !== null && measures.length >= 1) {
    return 'line';
  }
  if (dimensions.length === 1 && measures.length === 1) {
    return 'bar';
  }
  if (dimensions.length === 2 && measures.length >= 1) {
    return 'text';
  }
  if (measures.length >= 2) {
    return 'scatter';
  }
  if (dimensions.length === 0 && measures.length === 1) {
    return 'bar';
  }
  if (geo !== null) {
    return 'map';
  }
  return 'text';
}

const MARK_FOR_CHART: Record<ChartKind, MarkType> = {
  text: 'text',
  heatmap: 'square',
  highlight: 'square',
  bar: 'bar',
  'stacked-bar': 'bar',
  line: 'line',
  area: 'area',
  scatter: 'circle',
  pie: 'pie',
  gantt: 'gantt',
  bubble: 'circle',
  'dual-line': 'line',
  histogram: 'bar',
  box: 'circle',
  map: 'map',
  'filled-map': 'map',
  'side-by-side-bar': 'bar',
  treemap: 'square',
  circle: 'circle',
  'side-by-side-circle': 'circle',
  'discrete-line': 'line',
  'area-discrete': 'area',
  'dual-combo': 'bar',
  bullet: 'bar',
};

function specialPill(field: string, discrete: boolean): Pill {
  return {
    field,
    agg: 'NONE',
    discrete,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function monthTruncPill(field: Field): Pill {
  return {
    ...pillFor(field),
    discrete: false,
    date: { part: 'month', mode: 'trunc' },
  };
}

function countPill(field: Field): Pill {
  return {
    ...pillFor(field),
    agg: 'COUNT',
    discrete: false,
    date: null,
  };
}

function histogramBinPill(field: Field): Pill {
  // SheetSpec has no separate bin metadata. A non-aggregate, continuous pill
  // represents the bin field while COUNT of the same field supplies the axis.
  return {
    ...pillFor(field),
    agg: 'NONE',
    discrete: false,
    date: null,
  };
}

function startSheet(sheet: SheetSpec, kind: ChartKind): SheetSpec {
  return {
    ...sheet,
    columns: [],
    rows: [],
    marks: {
      type: MARK_FOR_CHART[kind],
      color: null,
      size: null,
      shape: null,
      angle: null,
      label: [],
      detail: [],
      tooltip: [],
      colorPalette: sheet.marks.colorPalette ?? null,
    },
    measureValues: [],
    filters: [...sheet.filters],
    sort: [...sheet.sort],
    totals: { ...sheet.totals },
    dualAxis: false,
    aggregateMeasures: undefined,
    format: { ...sheet.format },
  };
}

function fillGrid(
  result: SheetSpec,
  selection: Selection,
  includeLabel: boolean,
): void {
  const rowField = selection.dimensions[0];
  const columnField = selection.dimensions[1];
  const measure = selection.measures[0];

  result.rows = rowField ? [pillFor(rowField)] : [];
  result.columns = columnField ? [pillFor(columnField)] : [];
  result.marks.detail = selection.dimensions.slice(2).map(pillFor);
  result.marks.color = measure ? pillFor(measure) : null;
  result.marks.label = includeLabel && measure ? [pillFor(measure)] : [];
}

function fillTimeline(
  result: SheetSpec,
  selection: Selection,
  measureLimit?: number,
): void {
  const measures =
    measureLimit === undefined
      ? selection.measures
      : selection.measures.slice(0, measureLimit);
  const remainingDimensions = selection.dimensions.filter(
    (field) => field !== selection.date,
  );
  const colorField = remainingDimensions[0];

  result.columns = selection.date ? [monthTruncPill(selection.date)] : [];
  result.rows = measures.map(pillFor);
  result.marks.color = colorField ? pillFor(colorField) : null;
  result.marks.detail = remainingDimensions.slice(1).map(pillFor);
}

export function applyShowMe(
  sheet: SheetSpec,
  kind: ChartKind,
  selected: Field[],
  options: { binName?: string } = {},
): SheetSpec {
  const selection = readSelection(selected);
  const { dimensions, measures, date, geo } = selection;
  const result = startSheet(sheet, kind);

  switch (kind) {
    case 'text': {
      result.rows = dimensions.map(pillFor);

      if (measures.length > 1) {
        result.columns = [specialPill(MEASURE_NAMES, true)];
        result.marks.label = [specialPill(MEASURE_VALUES, false)];
        result.measureValues = measures.map(pillFor);
      } else {
        const measure = measures[0];
        result.marks.label = measure ? [pillFor(measure)] : [];
      }
      break;
    }

    case 'heatmap':
      fillGrid(result, selection, false);
      break;

    case 'highlight':
      fillGrid(result, selection, true);
      break;

    case 'bar':
      result.rows = dimensions.map(pillFor);
      result.columns = measures.map(pillFor);
      break;

    case 'stacked-bar': {
      const rowField = dimensions[0];
      const colorField = dimensions[1];

      result.rows = rowField ? [pillFor(rowField)] : [];
      result.columns = measures.map(pillFor);
      result.marks.color = colorField ? pillFor(colorField) : null;
      result.marks.detail = dimensions.slice(2).map(pillFor);
      break;
    }

    case 'line':
    case 'area':
      fillTimeline(result, selection);
      break;

    case 'scatter': {
      const firstMeasure = measures[0];
      const secondMeasure = measures[1];

      result.columns = firstMeasure ? [pillFor(firstMeasure)] : [];
      result.rows = secondMeasure ? [pillFor(secondMeasure)] : [];
      result.marks.detail = dimensions.map(pillFor);
      break;
    }

    case 'pie': {
      const dimension = dimensions[0];
      const measure = measures[0];

      result.marks.color = dimension ? pillFor(dimension) : null;
      result.marks.angle = measure ? pillFor(measure) : null;
      result.marks.detail = dimensions.slice(1).map(pillFor);
      break;
    }

    case 'gantt': {
      const measure = measures[0];

      // The bars start at the (continuous, exact) month and are as long as the measure, in days.
      result.columns = date ? [monthTruncPill(date)] : [];
      result.rows = dimensions
        .filter((field) => field !== date)
        .map(pillFor);
      result.marks.size = measure ? pillFor(measure) : null;
      break;
    }

    case 'bubble': {
      const dimension = dimensions[0];
      const measure = measures[0];

      result.marks.detail = dimensions.map(pillFor);
      result.marks.color = dimension ? pillFor(dimension) : null;
      result.marks.size = measure ? pillFor(measure) : null;
      result.marks.layout = 'packed';
      break;
    }

    case 'dual-line':
      fillTimeline(result, selection, 2);
      result.dualAxis = true;
      break;

    case 'histogram': {
      const measure = measures[0];

      if (measure) {
        result.rows = [countPill(measure)];
        if (options.binName) {
          // Tableau makes a bin field of the measure and counts the records in each bin.
          const bin: Pill = { field: options.binName, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null };
          result.columns = [bin];
          result.sort = [
            ...result.sort.filter((entry) => entry.field !== options.binName),
            { field: options.binName, by: 'alpha', pill: null, direction: 'asc', order: [] },
          ];
        } else {
          result.columns = [histogramBinPill(measure)];
        }
      }
      break;
    }

    case 'box': {
      const measure = measures[0];

      // One box per member over the underlying records (Analysis > Aggregate Measures off):
      // quartiles, whiskers at 1.5 IQR and the outliers.
      result.marks.type = 'circle';
      result.marks.layout = 'boxplot';
      result.aggregateMeasures = false;
      result.columns = dimensions.map((field) => ({
        ...pillFor(field),
        discrete: true,
      }));

      if (measure) {
        const measurePill = {
          ...pillFor(measure),
          agg: 'NONE' as const,
          discrete: false,
        };
        result.rows = [measurePill];
      }
      break;
    }

    case 'filled-map':
      result.marks.detail = (geo
        ? [geo, ...dimensions.filter((field) => field !== geo)]
        : dimensions
      ).map(pillFor);
      result.marks.color = measures[0] ? pillFor(measures[0]) : null;
      break;

    case 'side-by-side-bar':
    case 'side-by-side-circle':
      result.columns = dimensions.slice(0, 2).map(pillFor);
      result.rows = measures.map(pillFor);
      result.marks.detail = dimensions.slice(2).map(pillFor);
      break;

    case 'treemap': {
      // Packed rectangles sized and coloured by the measures, one per member.
      result.marks.layout = 'treemap';
      result.marks.detail = dimensions.map(pillFor);
      result.marks.size = measures[0] ? pillFor(measures[0]) : null;
      result.marks.color = measures[1] ? pillFor(measures[1]) : result.marks.size;
      break;
    }

    case 'circle':
      result.rows = dimensions.map(pillFor);
      result.columns = measures.map(pillFor);
      break;

    case 'discrete-line':
    case 'area-discrete': {
      const remaining = dimensions.filter((field) => field !== date);
      result.columns = date
        ? [{ ...pillFor(date), discrete: true, date: { part: 'month', mode: 'part' } }]
        : [];
      result.rows = measures.map(pillFor);
      result.marks.color = remaining[0] ? pillFor(remaining[0]) : null;
      result.marks.detail = remaining.slice(1).map(pillFor);
      break;
    }

    case 'dual-combo': {
      fillTimeline(result, selection, 2);
      result.dualAxis = true;
      const [first, second] = result.rows;
      result.marksCards = {};
      if (first) result.marksCards[pillLabel(first)] = { type: 'bar' };
      if (second) result.marksCards[pillLabel(second)] = { type: 'line' };
      break;
    }

    case 'bullet': {
      const measure = measures[0];
      result.rows = dimensions.map(pillFor);
      result.columns = measure ? [pillFor(measure)] : [];
      if (measure) {
        const average = REFERENCE_ITEMS.find((item) => item.key === 'average');
        const second = measures[1];
        if (average && second) {
          // The bar is the first measure; the second measure is the target: a reference line at its value
          // for every bar. The target sits on the Tooltip card so the engine returns its column.
          const target = pillFor(second);
          result.marks.tooltip = [...result.marks.tooltip, target];
          const withLine = addReferenceLine(result, average, 'columns', target);
          const lines = withLine.referenceLines ?? [];
          const created = lines[lines.length - 1];
          if (created) created.scope = 'cell';
          // Qualitative ranges behind each bar: 0-60% and 60-80% of the target (Tableau's bullet bands).
          const bandItem = REFERENCE_ITEMS.find((item) => item.key === 'band');
          if (!bandItem || !measure) return withLine;
          const range = (percent: number) => ({ formula: 'PERCENT', percent, field: target, of: { formula: 'SUM' } });
          let sheetWithBands = withLine;
          for (const [from, to, fill] of [[0, 60, '#b9b9b9'], [60, 80, '#dcdcdc']] as const) {
            sheetWithBands = addReferenceLine(sheetWithBands, bandItem, 'columns', pillFor(measure));
            const bands = sheetWithBands.referenceLines ?? [];
            const band = bands[bands.length - 1];
            if (band) {
              band.scope = 'cell';
              band.from = range(from) as never;
              band.to = range(to) as never;
              band.fill = fill;
              band.label = 'custom';
              band.labelText = '';
            }
          }
          return sheetWithBands;
        }
        if (average) return addReferenceLine(result, average, 'columns', pillFor(measure));
      }
      break;
    }

    case 'map': {
      const measure = measures[0];
      const detailFields = geo
        ? [geo, ...dimensions.filter((field) => field !== geo)]
        : dimensions;

      result.marks.detail = detailFields.map(pillFor);
      result.marks.color = measure ? pillFor(measure) : null;
      break;
    }
  }

  return result;
}

/**
 * Analytics pane > Box Plot on an existing view: a box-and-whisker per member over the underlying
 * records (Aggregate Measures off), not a band over the whole axis.
 */
export function asBoxPlot(sheet: SheetSpec): SheetSpec {
  const record = (pill: Pill): Pill => (pill.agg !== 'NONE' ? { ...pill, agg: 'NONE', discrete: false } : pill);
  return {
    ...sheet,
    aggregateMeasures: false,
    rows: sheet.rows.map(record),
    columns: sheet.columns.map(record),
    marks: { ...sheet.marks, type: 'circle', layout: 'boxplot' },
  };
}
