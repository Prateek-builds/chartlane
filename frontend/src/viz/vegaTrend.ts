// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type {
  ComputedForecast,
  ComputedTrendLine,
  QueryResult,
  SheetSpec,
} from '../types';

type Spec = Record<string, any>;

interface ViewTarget {
  unit: Spec;
  encoding: Spec;
  layerParent?: Spec;
}

interface Orientation {
  swapped: boolean;
  independentType: string;
}

interface IntervalDatum {
  x: string | number;
  lower?: number | null;
  upper?: number | null;
}

const SERIES_COLOR = '#4e79a7';
const NEUTRAL_COLOR = '#595959';

function isSpec(value: unknown): value is Spec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(value: Spec, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isUnsupportedView(spec: Spec): boolean {
  for (const key of ['hconcat', 'vconcat', 'concat', 'facet']) {
    if (hasOwn(spec, key)) return true;
  }

  // Vega-Lite also supports faceting through row, column, or facet encodings
  // on an operator spec rather than a top-level facet property.
  if (hasOwn(spec, 'spec') && isSpec(spec.encoding)) {
    for (const key of ['facet', 'row', 'column']) {
      if (hasOwn(spec.encoding, key)) return true;
    }
  }

  return false;
}

/**
 * Locate the single view on which the computed layers should be placed.
 * Concatenated and faceted workbooks are rejected before this function is
 * called; an existing layer is extended rather than wrapping each child.
 */
function findViewTarget(spec: Spec): ViewTarget | null {
  if (hasOwn(spec, 'mark') && isSpec(spec.encoding)) {
    return { unit: spec, encoding: spec.encoding };
  }

  if (!Array.isArray(spec.layer)) return null;

  const inheritedEncoding = isSpec(spec.encoding)
    ? spec.encoding
    : undefined;

  for (const child of spec.layer) {
    if (!isSpec(child) || !hasOwn(child, 'mark')) continue;

    if (isSpec(child.encoding)) {
      return {
        unit: child,
        layerParent: spec,
        encoding: inheritedEncoding
          ? { ...inheritedEncoding, ...child.encoding }
          : child.encoding,
      };
    }

    // Layer encodings may be defined once on the parent and inherited by a
    // child which only declares its mark.
    if (inheritedEncoding) {
      return {
        unit: child,
        layerParent: spec,
        encoding: { ...inheritedEncoding },
      };
    }
  }

  return null;
}

function isMeasureEncoding(encoding: unknown): boolean {
  if (!isSpec(encoding) || encoding.type !== 'quantitative') return false;

  const aggregate = encoding.aggregate;
  if (typeof aggregate === 'string') {
    return aggregate.length > 0 && aggregate.toLowerCase() !== 'none';
  }
  if (
    aggregate !== undefined &&
    aggregate !== null &&
    aggregate !== false
  ) {
    return true;
  }

  // Accept aggregated pill labels as a fallback for specs which have already
  // folded the aggregate into the displayed field name.
  if (typeof encoding.field === 'string') {
    return /^(?:sum|avg|average|min|max|count|countd|median|stdev|stdevp|var|varp|percentile|attr|collect)\s*\(/i.test(
      encoding.field,
    );
  }

  return false;
}

/**
 * Normally the independent axis is x and the measure axis is y. Horizontal
 * views put the measure on x instead. A temporal y axis is unambiguous; two
 * quantitative axes are distinguished by the aggregate measure encoding.
 */
function viewOrientation(encoding: Spec): Orientation {
  const x = encoding.x;
  const y = encoding.y;
  const xMeasure = isMeasureEncoding(x);
  const yMeasure = isMeasureEncoding(y);

  const swapped =
    isSpec(x) &&
    isSpec(y) &&
    !yMeasure &&
    ((x.type === 'quantitative' && y.type === 'temporal') ||
      (xMeasure && y.type === 'quantitative'));

  const independent = swapped ? y : x;
  const independentType =
    isSpec(independent) && typeof independent.type === 'string'
      ? independent.type
      : 'quantitative';

  return { swapped, independentType };
}

function positionEncoding(
  orientation: Orientation,
  valueField = 'y',
): Spec {
  const independent = {
    field: 'x',
    type: orientation.independentType,
  };
  const measure = { field: valueField, type: 'quantitative' };

  if (orientation.swapped) {
    return { x: measure, y: independent };
  }
  return { x: independent, y: measure };
}

function intervalEncoding(orientation: Orientation): Spec {
  const independent = {
    field: 'x',
    type: orientation.independentType,
  };
  const lower = { field: 'lower', type: 'quantitative' };
  const upper = { field: 'upper' };

  if (orientation.swapped) {
    return { x: lower, x2: upper, y: independent };
  }
  return { x: independent, y: lower, y2: upper };
}

function hasInterval(values: IntervalDatum[]): boolean {
  return values.some(
    (value) =>
      (value.lower !== undefined && value.lower !== null) ||
      (value.upper !== undefined && value.upper !== null),
  );
}

function intervalValues(values: IntervalDatum[]): Spec[] {
  return values.map((value) => {
    const row: Spec = { x: value.x };
    if (value.lower !== undefined && value.lower !== null) {
      row.lower = value.lower;
    }
    if (value.upper !== undefined && value.upper !== null) {
      row.upper = value.upper;
    }
    return row;
  });
}

function trendColour(line: ComputedTrendLine): string {
  // A single trend can use the default series blue. Per-colour results carry
  // the dimension member, not its resolved legend colour, so neutral grey is
  // preferable to guessing a colour for an individual series.
  return line.color === null || line.color === undefined
    ? SERIES_COLOR
    : NEUTRAL_COLOR;
}

function trendLayers(
  line: ComputedTrendLine,
  showEquation: boolean,
  orientation: Orientation,
): Spec[] {
  const points = line.points.filter((point) => isSpec(point));
  if (!points.length) return [];

  const trail = line.trail === true;
  const layers: Spec[] = [
    {
      data: {
        values: points.map((point) => ({ x: point.x, y: point.y })),
      },
      mark: {
        type: 'line',
        strokeWidth: 2,
        color: trendColour(line),
        ...(trail ? { opacity: 0.35 } : {}),
      },
      encoding: positionEncoding(orientation),
    },
  ];

  if (hasInterval(points)) {
    layers.push({
      data: { values: intervalValues(points) },
      mark: {
        type: 'area',
        opacity: trail ? 0.05 : 0.15,
        color: NEUTRAL_COLOR,
      },
      encoding: intervalEncoding(orientation),
    });
  }

  if (
    showEquation &&
    !trail &&
    typeof line.equation === 'string' &&
    line.equation.length > 0
  ) {
    const last = points[points.length - 1];
    layers.push({
      data: { values: [{ x: last.x, y: last.y }] },
      mark: {
        type: 'text',
        align: 'right',
        dy: -6,
        fontSize: 11,
      },
      encoding: {
        ...positionEncoding(orientation),
        text: { value: line.equation },
      },
    });
  }

  return layers;
}

function forecastLayers(
  forecast: ComputedForecast,
  orientation: Orientation,
): Spec[] {
  const rows = forecast.rows.filter((row) => isSpec(row));
  if (!rows.length) return [];

  const trail = forecast.trail === true;

  return [
    {
      data: {
        values: rows.map((row) => ({ x: row.x, y: row.value })),
      },
      mark: {
        type: 'line',
        opacity: trail ? 0.25 : 0.6,
        strokeDash: [4, 4],
        color: SERIES_COLOR,
      },
      encoding: positionEncoding(orientation),
    },
    {
      data: { values: intervalValues(rows) },
      mark: {
        type: 'area',
        opacity: trail ? 0.06 : 0.2,
        color: SERIES_COLOR,
      },
      encoding: intervalEncoding(orientation),
    },
  ];
}

function addLayersToUnit(unit: Spec, additions: Spec[]): void {
  const original: Spec = { mark: unit.mark };
  if (hasOwn(unit, 'encoding')) original.encoding = unit.encoding;
  if (hasOwn(unit, 'params')) original.params = unit.params;

  delete unit.mark;
  delete unit.encoding;
  delete unit.params;

  // Keep data, transforms, sizing, and other view-level properties on the
  // outer layer spec. Every added layer supplies its own inline dataset.
  unit.layer = [original, ...additions];
}

/**
 * Add computed trend lines, confidence bands, equations, and forecasts to a
 * Vega-Lite view without changing the caller's spec. Layered position
 * encodings use the original view's channel types so their scales resolve
 * with the original marks, including horizontally swapped views.
 */
export function applyTrendAndForecast(
  spec: Spec,
  sheet: SheetSpec,
  result: QueryResult,
): Spec {
  const output = structuredClone(spec) as Spec;
  if (isUnsupportedView(output)) return output;

  const target = findViewTarget(output);
  if (!target) return output;

  const orientation = viewOrientation(target.encoding);
  const additions: Spec[] = [];
  const trendLines = result?.trendLines ?? [];

  for (let index = 0; index < trendLines.length; index += 1) {
    const line = trendLines[index];
    if (
      !line ||
      line.error ||
      !Array.isArray(line.points) ||
      line.points.length === 0
    ) {
      continue;
    }

    additions.push(
      ...trendLayers(
        line,
        sheet?.trendLines?.[index]?.showEquation === true,
        orientation,
      ),
    );
  }

  const forecasts = result?.forecast;
  if (Array.isArray(forecasts)) {
    for (const forecast of forecasts) {
      if (
        !forecast ||
        forecast.error ||
        !Array.isArray(forecast.rows) ||
        forecast.rows.length === 0
      ) {
        continue;
      }

      additions.push(...forecastLayers(forecast, orientation));
    }
  }

  if (!additions.length) return output;

  if (target.layerParent) {
    target.layerParent.layer.push(...additions);
  } else {
    addLayersToUnit(target.unit, additions);
  }

  return output;
}
