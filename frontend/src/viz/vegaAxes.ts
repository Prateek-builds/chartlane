// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { formatWithSpec } from '../formatSpec';
import { pillLabel } from '../types';
import type {
  AxisSpec,
  ComputedReferenceLine,
  QueryResult,
  ReferenceLine,
  SheetSpec,
} from '../types';

type Spec = Record<string, any>;
type Channel = 'x' | 'y';
type Shelf = 'rows' | 'columns';
type ReferenceKind = 'line' | 'band' | 'distribution';

function isSpec(value: unknown): value is Spec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(value: Spec, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Visit every mark unit, including units nested in layers, facets, repeats,
 * and concatenations. The layer parent is supplied so reference lines can be
 * appended to an existing layer rather than wrapping each of its children.
 * Ancestors are also supplied for conservative pane/data matching.
 */
function forEachUnit(
  spec: Spec,
  fn: (
    unit: Spec,
    layerParent: Spec | undefined,
    ancestors: Spec[],
  ) => void,
): void {
  const visited = new Set<Spec>();

  const visit = (
    node: unknown,
    layerParent: Spec | undefined,
    ancestors: Spec[],
  ): void => {
    if (!isSpec(node) || visited.has(node)) return;
    visited.add(node);

    if (hasOwn(node, 'mark')) {
      fn(node, layerParent, ancestors);
      // A callback may replace this unit's mark and encoding with a layer.
      // Do not recurse into that newly created structure.
      return;
    }

    if (Array.isArray(node.layer)) {
      // Snapshot the array because a callback may append reference layers.
      for (const child of [...node.layer]) {
        visit(child, node, [...ancestors, node]);
      }
    }

    for (const key of ['spec', 'hconcat', 'vconcat', 'concat']) {
      const child = node[key];
      if (Array.isArray(child)) {
        for (const entry of [...child]) {
          visit(entry, undefined, [...ancestors, node]);
        }
      } else {
        visit(child, undefined, [...ancestors, node]);
      }
    }
  };

  visit(spec, undefined, []);
}

interface AxisMatch {
  settings: AxisSpec;
  key: string;
  shelf: Shelf;
  names: string[];
}

function encodingNames(encoding: Spec): string[] {
  const names: unknown[] = [
    encoding.title,
    encoding.field,
    encoding.axis?.title,
  ];
  return names.filter(
    (name): name is string => typeof name === 'string' && name.length > 0,
  );
}

function matchAxis(
  axes: Record<string, AxisSpec>,
  encoding: Spec,
  shelf: Shelf,
): AxisMatch | null {
  const names = encodingNames(encoding);

  // A measure-specific axis takes precedence over the shelf-wide axis.
  for (const name of names) {
    if (hasOwn(axes, name) && isSpec(axes[name])) {
      return {
        settings: axes[name] as AxisSpec,
        key: name,
        shelf,
        names,
      };
    }
  }

  if (hasOwn(axes, shelf) && isSpec(axes[shelf])) {
    return {
      settings: axes[shelf] as AxisSpec,
      key: shelf,
      shelf,
      names,
    };
  }

  return null;
}

function resolvedAxis(
  match: AxisMatch,
  resolved: QueryResult['axes'],
): Spec | undefined {
  if (!resolved) return undefined;

  const keys = [match.key, match.shelf, ...match.names];
  const tried = new Set<string>();
  for (const key of keys) {
    if (tried.has(key)) continue;
    tried.add(key);
    const candidate = resolved[key];
    if (isSpec(candidate)) return candidate;
  }
  return undefined;
}

function applyAxisSpec(
  encoding: Spec,
  match: AxisMatch,
  resolved: QueryResult['axes'],
): boolean {
  const settings = match.settings;
  let domainWritten = false;

  const getScale = (): Spec => {
    if (!isSpec(encoding.scale)) encoding.scale = {};
    return encoding.scale as Spec;
  };

  const getAxis = (): Spec => {
    if (!isSpec(encoding.axis)) encoding.axis = {};
    return encoding.axis as Spec;
  };

  const writeDomain = (min: unknown, max: unknown): void => {
    const domainMin = isFiniteNumber(min) ? min : null;
    const domainMax = isFiniteNumber(max) ? max : null;
    if (domainMin === null && domainMax === null) return;

    const scale = getScale();
    delete scale.domain;
    delete scale.domainMin;
    delete scale.domainMax;
    domainWritten = true;

    if (domainMin !== null && domainMax !== null) {
      scale.domain = [domainMin, domainMax];
      return;
    }

    // One-sided fixed domains must leave the other side automatic.
    if (domainMin !== null) scale.domainMin = domainMin;
    if (domainMax !== null) scale.domainMax = domainMax;
  };

  if (settings.range === 'fixed') {
    writeDomain(settings.min, settings.max);
  } else if (
    (settings.range ?? 'auto') === 'auto' &&
    settings.synchronize === true
  ) {
    const synchronized = resolvedAxis(match, resolved);
    if (synchronized) {
      writeDomain(synchronized.min, synchronized.max);
    }
  }

  if (settings.reversed === true) {
    getScale().reverse = true;
  }

  if (settings.scale === 'log') {
    const scale = getScale();
    scale.type = 'log';
    scale.zero = false;
  }

  if (
    typeof settings.title === 'string' &&
    settings.title.trim().length > 0
  ) {
    getAxis().title = settings.title;
  }

  if (settings.showHeader === false) {
    const axis = getAxis();
    axis.labels = false;
    axis.ticks = false;
    axis.title = null;
  }

  if (settings.gridLines === false) {
    getAxis().grid = false;
  }

  if (settings.tickMarks === 'none') {
    getAxis().ticks = false;
  }

  // zeroLine intentionally has no Vega-Lite layer implementation here.
  // tickMarks: 'fixed' also requires no change; an existing tickMinStep is
  // preserved on the cloned axis.
  return domainWritten;
}

function clipUnitMark(unit: Spec): void {
  if (typeof unit.mark === 'string') {
    unit.mark = { type: unit.mark, clip: true };
  } else if (isSpec(unit.mark)) {
    unit.mark.clip = true;
  }
}

export function applyAxisSettings(
  spec: Spec,
  sheet: SheetSpec,
  resolved?: QueryResult['axes'],
): Spec {
  const output = structuredClone(spec) as Spec;
  const axes = sheet?.axes;
  if (!axes || !isSpec(axes)) return output;

  forEachUnit(output, (unit) => {
    const encoding = unit.encoding;
    if (!isSpec(encoding)) return;

    const channels: Array<[Channel, Shelf]> = [
      ['x', 'columns'],
      ['y', 'rows'],
    ];

    for (const [channel, shelf] of channels) {
      const channelEncoding = encoding[channel];
      if (!isSpec(channelEncoding)) continue;

      const match = matchAxis(axes, channelEncoding, shelf);
      if (match && applyAxisSpec(channelEncoding, match, resolved)) {
        clipUnitMark(unit);
      }
      // A log axis has no zero: bars would collapse to nothing. Draw them from the axis baseline (pixel edge).
      const scaleType = isSpec(channelEncoding.scale) ? channelEncoding.scale.type : undefined;
      const markType = typeof unit.mark === 'string' ? unit.mark : isSpec(unit.mark) ? unit.mark.type : undefined;
      if (scaleType === 'log' && markType === 'bar' && channelEncoding.type === 'quantitative') {
        const second = `${channel}2`;
        if (!hasOwn(encoding, second)) encoding[second] = channel === 'x' ? { value: 0 } : { value: { expr: 'height' } };
        // The baseline is explicit, so the stack (which starts at zero) must not apply.
        channelEncoding.stack = null;
      }
    }
  });

  return output;
}

function referenceDefinitions(
  sheet: SheetSpec,
): Map<string, ReferenceLine> {
  const definitions = new Map<string, ReferenceLine>();
  for (const definition of sheet?.referenceLines ?? []) {
    if (definition && typeof definition.id === 'string') {
      definitions.set(definition.id, definition);
    }
  }
  return definitions;
}

function quantitativeChannels(unit: Spec): Set<Channel> {
  const channels = new Set<Channel>();
  const encoding = unit.encoding;
  if (!isSpec(encoding)) return channels;

  for (const channel of ['x', 'y'] as Channel[]) {
    if (
      isSpec(encoding[channel]) &&
      encoding[channel].type === 'quantitative'
    ) {
      channels.add(channel);
    }
  }
  return channels;
}

function quantitativeLayerChannels(layerParent: Spec): Set<Channel> {
  const channels = quantitativeChannels(layerParent);
  if (!Array.isArray(layerParent.layer)) return channels;

  for (const child of layerParent.layer) {
    if (!isSpec(child)) continue;
    for (const channel of quantitativeChannels(child)) {
      channels.add(channel);
    }
  }
  return channels;
}

interface FixedDomain {
  min: number;
  max: number;
}

interface BandExtent {
  from: number;
  to: number;
}

function fixedDomain(settings: AxisSpec): FixedDomain | undefined {
  if (
    settings.range !== 'fixed' ||
    !isFiniteNumber(settings.min) ||
    !isFiniteNumber(settings.max)
  ) {
    return undefined;
  }

  return {
    min: Math.min(settings.min, settings.max),
    max: Math.max(settings.min, settings.max),
  };
}

/**
 * Resolve a fully fixed domain using the same measure-specific then
 * shelf-wide axis matching as applyAxisSettings. Reference datums must be
 * filtered before adding layers: clipping alone does not prevent a datum
 * from participating in scale-domain and autosize calculations.
 */
function fixedDomainForChannel(
  channel: Channel,
  unit: Spec,
  layerParent: Spec | undefined,
  axes: SheetSpec['axes'],
): FixedDomain | undefined {
  if (!axes || !isSpec(axes)) return undefined;

  const shelf: Shelf = channel === 'x' ? 'columns' : 'rows';
  const domainFromEncoding = (encoding: unknown): FixedDomain | undefined => {
    if (!isSpec(encoding)) return undefined;
    const channelEncoding = encoding[channel];
    if (!isSpec(channelEncoding)) return undefined;

    const match = matchAxis(axes, channelEncoding, shelf);
    return match ? fixedDomain(match.settings) : undefined;
  };

  if (!layerParent) {
    return domainFromEncoding(unit.encoding);
  }

  const inherited = domainFromEncoding(layerParent.encoding);
  if (inherited) return inherited;

  if (Array.isArray(layerParent.layer)) {
    for (const child of layerParent.layer) {
      if (!isSpec(child)) continue;
      const domain = domainFromEncoding(child.encoding);
      if (domain) return domain;
    }
  }

  return undefined;
}

function valueWithinDomain(value: number, domain: FixedDomain): boolean {
  return value >= domain.min && value <= domain.max;
}

function clipBandToDomain(
  from: number,
  to: number,
  domain: FixedDomain | undefined,
): BandExtent | null {
  if (!domain) return { from, to };

  const lower = Math.min(from, to);
  const upper = Math.max(from, to);
  if (upper < domain.min || lower > domain.max) return null;

  const clamp = (value: number): number =>
    Math.min(domain.max, Math.max(domain.min, value));

  // Clamp each endpoint independently so a reversed band remains reversed.
  // A band spanning the entire domain is clamped on both sides rather than
  // being mistaken for a band entirely outside it.
  return { from: clamp(from), to: clamp(to) };
}

const DASH: Record<string, number[]> = { solid: [], dashed: [4, 4], dotted: [1, 3] };

/** Marks of a reference line carry its id (aria-label), so a right-click can find the line. */
function lineTag(def?: ReferenceLine): Spec {
  return def?.id ? { description: `refline:${def.id}` } : {};
}

function ruleLayer(channel: Channel, value: number, def?: ReferenceLine): Spec {
  return {
    mark: {
      ...lineTag(def),
      type: 'rule',
      clip: true,
      strokeDash: DASH[def?.lineStyle ?? 'dashed'] ?? DASH.dashed,
      color: def?.color ?? '#666',
      ...(def?.thickness ? { strokeWidth: def.thickness } : {}),
    },
    encoding: {
      [channel]: {
        datum: value,
        type: 'quantitative',
      },
    },
  };
}

/** A reference line limited to one mark (scope Cell): a short tick at the value on that mark's own row / column. */
function cellTickLayer(
  channel: Channel,
  value: number,
  row: number,
  cross: Spec | undefined,
  def?: ReferenceLine,
): Spec {
  const other: Channel = channel === 'x' ? 'y' : 'x';
  return {
    transform: [{ filter: `datum.__row === ${row}` }],
    mark: {
      ...lineTag(def),
      type: 'tick',
      orient: channel === 'x' ? 'vertical' : 'horizontal',
      thickness: def?.thickness ?? 2,
      color: def?.color ?? '#222',
      clip: true,
    },
    encoding: {
      [channel]: { datum: value, type: 'quantitative' },
      ...(cross ? { [other]: { ...cross, axis: null } } : {}),
    },
  };
}

const BEHIND = new WeakSet<object>();

/** A band limited to one mark (scope Cell): drawn behind the bar on that mark's own row / column. */
function cellBandLayer(
  channel: Channel,
  from: number,
  to: number,
  row: number,
  cross: Spec | undefined,
  def?: ReferenceLine,
): Spec {
  const other: Channel = channel === 'x' ? 'y' : 'x';
  const layer: Spec = {
    transform: [{ filter: `datum.__row === ${row}` }],
    mark: { ...lineTag(def), type: 'bar', clip: true, color: def?.fill ?? '#cfcfcf', ...(channel === 'x' ? { height: { band: 1 } } : { width: { band: 1 } }) },
    encoding: {
      [channel]: { datum: from, type: 'quantitative' },
      [`${channel}2`]: { datum: to },
      ...(cross ? { [other]: { ...cross, axis: null } } : {}),
    },
  };
  BEHIND.add(layer);
  return layer;
}

function labelLayer(
  channel: Channel,
  value: number,
  label: string,
  halo = false,
  def?: ReferenceLine,
): Spec {
  const encoding: Spec = {
    [channel]: {
      datum: value,
      type: 'quantitative',
    },
    text: { value: label },
  };

  if (channel === 'y') {
    // Place horizontal-line labels at the right edge of the view.
    encoding.x = { value: 'width' };
  } else {
    // Keep vertical-line labels attached to the rule while using the same
    // right-aligned text mark configuration.
    encoding.y = { value: 0 };
  }

  // The scaled reference position is datum-driven, while the orthogonal
  // position is a constant value and cannot extend that scale. Fixed domains
  // are inherited through layer scale resolution, so copying a domain onto
  // this label encoding is unnecessary.
  return {
    mark: {
      ...lineTag(def),
      type: 'text',
      clip: true,
      align: 'right',
      // Vertical lines: the label sits inside the plot, just left of the rule
      // and below the top edge; horizontal lines keep it above the rule.
      ...(channel === 'y' ? { dy: -4 } : { dx: -4, dy: 12 }),
      // A white halo (drawn first) keeps the text readable over bars.
      ...(halo ? { color: '#ffffff', stroke: '#ffffff', strokeWidth: 4, strokeJoin: 'round' } : {}),
    },
    encoding,
  };
}

function bandLayer(
  channel: Channel,
  from: number,
  to: number,
  opacity: number,
  fill = '#4e79a7',
): Spec {
  return {
    mark: {
      type: 'rect',
      clip: true,
      opacity,
      color: fill,
    },
    encoding: {
      [channel]: {
        datum: from,
        type: 'quantitative',
      },
      [`${channel}2`]: {
        datum: to,
      },
    },
  };
}

function numericEntryValues(entries: unknown): number[] {
  if (!Array.isArray(entries)) return [];
  const values: number[] = [];
  for (const entry of entries) {
    if (isSpec(entry) && isFiniteNumber(entry.value)) {
      values.push(entry.value);
    }
  }
  return values;
}

function lineAxis(
  line: ComputedReferenceLine,
  definition: ReferenceLine | undefined,
): Shelf | null {
  if (line.axis === 'rows' || line.axis === 'columns') return line.axis;
  return definition?.axis ?? null;
}

function lineKind(
  line: ComputedReferenceLine,
  definition: ReferenceLine | undefined,
): ReferenceKind | null {
  if (
    line.kind === 'line' ||
    line.kind === 'band' ||
    line.kind === 'distribution'
  ) {
    return line.kind;
  }
  return definition?.kind ?? null;
}

function lineLabel(
  line: ComputedReferenceLine,
  definition: ReferenceLine | undefined,
): string | undefined {
  if (typeof line.label === 'string') return line.label;
  if (definition?.label === 'custom') {
    return typeof definition.labelText === 'string'
      ? definition.labelText
      : undefined;
  }
  return definition?.label;
}

/**
 * A compact, deterministic fallback for computed values which do not have an
 * explicit workbook format. Explicit formats always take precedence.
 */
function compactNumber(value: number): string {
  const magnitude = Math.abs(value);
  const units: Array<[number, string]> = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];

  for (const [factor, suffix] of units) {
    if (magnitude < factor) continue;

    const scaled = value / factor;
    const decimals = Math.abs(scaled) >= 100 ? 0 : 1;
    const text = scaled.toFixed(decimals).replace(/\.0$/, '');
    return `${text}${suffix}`;
  }

  // Keep the normal workbook formatting for small values, but avoid needless
  // trailing zeroes in this compact fallback.
  return formatWithSpec(value)
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
}

function formatReferenceValue(
  value: number,
  definition: ReferenceLine | undefined,
): string {
  if (definition?.format) {
    const formatted = formatWithSpec(value, definition.format);
    if (formatted) return formatted;
  }
  return compactNumber(value);
}

function referenceName(definition: ReferenceLine | undefined): string {
  const formula =
    typeof definition?.formula === 'string'
      ? definition.formula.trim().toUpperCase()
      : '';
  const names: Record<string, string> = {
    AVERAGE: 'Average',
    MEDIAN: 'Median',
    MIN: 'Minimum',
    MAX: 'Maximum',
    SUM: 'Total',
  };
  return names[formula] ?? '';
}

function computationDescription(
  definition: ReferenceLine | undefined,
): string {
  if (!definition) return '';

  const formula =
    typeof definition.formula === 'string'
      ? definition.formula.trim().toLowerCase()
      : '';
  const computation = formula
    ? `${formula.charAt(0).toUpperCase()}${formula.slice(1)}`
    : '';
  const field = definition.field ? pillLabel(definition.field) : '';

  if (computation && field) {
    return `${computation} of ${field}`;
  }
  return computation || field;
}

function referenceLabel(
  line: ComputedReferenceLine,
  definition: ReferenceLine | undefined,
  value: number,
): string | undefined {
  const label = lineLabel(line, definition);
  if (label === 'value') {
    return formatReferenceValue(value, definition);
  }

  if (label === 'computation') {
    // Tableau: `Average: 20,075,306` (the full number, like the axis).
    const formatted = definition?.format
      ? formatReferenceValue(value, definition)
      : Number.isInteger(value) || Math.abs(value) >= 1000
        ? Math.round(value).toLocaleString('en-US')
        : compactNumber(value);
    const name = referenceName(definition);
    return name ? `${name}: ${formatted}` : formatted;
  }

  // The engine normally resolves a custom label to its text. Accept the
  // definition's labelText as well for callers providing the unresolved form.
  if (label === 'custom' && definition?.label === 'custom') {
    return definition.labelText;
  }

  return label;
}

type PaneEvidence = 'match' | 'mismatch' | 'unknown';

function sameMember(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) {
    return actual.some((value) => sameMember(value, expected));
  }
  if (actual === expected) return true;
  if (
    actual === null ||
    actual === undefined ||
    expected === null ||
    expected === undefined
  ) {
    return false;
  }
  // Engine pane members and inline Vega data can differ in scalar coercion
  // (for example, a numeric member serialized as a string).
  return String(actual) === String(expected);
}

/**
 * Inspect inline data only. A missing field or a non-inline dataset is not
 * evidence of a mismatch: in those cases we conservatively retain the entry.
 */
function dataEvidence(
  node: Spec,
  key: string,
  member: unknown,
): PaneEvidence | null {
  const data = node.data;
  const values = Array.isArray(data)
    ? data
    : isSpec(data) && Array.isArray(data.values)
      ? data.values
      : null;

  if (!values || values.length === 0) return null;

  const rows = values.filter(isSpec);
  if (!rows.length) return null;

  const present = rows.filter((row) => hasOwn(row, key));
  if (!present.length) return null;

  if (present.some((row) => sameMember(row[key], member))) {
    return 'match';
  }

  // If every row has the dimension and none has the requested member, this
  // dataset cannot satisfy that pane constraint. Partial rows are uncertain.
  return present.length === rows.length ? 'mismatch' : 'unknown';
}

function facetDefinitions(node: Spec): Spec[] {
  const definitions: Spec[] = [];
  const add = (candidate: unknown): void => {
    if (isSpec(candidate)) definitions.push(candidate);
  };

  if (isSpec(node.facet)) {
    add(node.facet.row);
    add(node.facet.column);
    add(node.facet);
  }

  if (isSpec(node.encoding)) {
    add(node.encoding.facet);
    add(node.encoding.row);
    add(node.encoding.column);
  }

  return definitions;
}

function facetEvidence(
  node: Spec,
  key: string,
  member: unknown,
): PaneEvidence | null {
  for (const definition of facetDefinitions(node)) {
    if (definition.field !== key) continue;

    if (hasOwn(definition, 'datum')) {
      return sameMember(definition.datum, member)
        ? 'match'
        : 'mismatch';
    }
    if (hasOwn(definition, 'value')) {
      return sameMember(definition.value, member)
        ? 'match'
        : 'mismatch';
    }
    if (Array.isArray(definition.values)) {
      return definition.values.some((value: unknown) =>
        sameMember(value, member),
      )
        ? 'match'
        : 'mismatch';
    }
  }
  return null;
}

function evidenceForMember(
  nodes: Spec[],
  key: string,
  member: unknown,
): PaneEvidence {
  // Nodes are ordered from the unit outwards, so a unit-level data override
  // takes precedence over a broader dataset inherited from an ancestor.
  for (const node of nodes) {
    const data = dataEvidence(node, key, member);
    if (data) return data;

    const facet = facetEvidence(node, key, member);
    if (facet) return facet;
  }
  return 'unknown';
}

function unitContextNodes(
  unit: Spec,
  layerParent: Spec | undefined,
  ancestors: Spec[],
): Spec[] {
  const nodes: Spec[] = [];
  const seen = new Set<Spec>();
  const add = (node: Spec | undefined): void => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    nodes.push(node);
  };

  add(unit);
  add(layerParent);
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    add(ancestors[index]);
  }
  return nodes;
}

function entryCouldMatch(entry: Spec, nodes: Spec[]): boolean {
  const pane = isSpec(entry.pane) ? entry.pane : undefined;
  if (!pane || Object.keys(pane).length === 0) return true;

  for (const key of Object.keys(pane)) {
    if (evidenceForMember(nodes, key, pane[key]) === 'mismatch') {
      return false;
    }
  }

  // Unknown facet/data shapes deliberately retain the entry. This is safer
  // than dropping a reference line when a spec uses named or generated data.
  return true;
}

function buildReferenceLayers(
  lines: ComputedReferenceLine[],
  channels: Set<Channel>,
  definitions: Map<string, ReferenceLine>,
  domainForChannel: (channel: Channel) => FixedDomain | undefined,
  entryMatches: (entry: Spec) => boolean,
  crossFor: (channel: Channel) => Spec | undefined = () => undefined,
): Spec[] {
  const layers: Spec[] = [];

  for (const line of lines) {
    const definition =
      typeof line.id === 'string' ? definitions.get(line.id) : undefined;
    const axis = lineAxis(line, definition);
    const kind = lineKind(line, definition);
    if (!axis || !kind) continue;

    const channel: Channel = axis === 'rows' ? 'y' : 'x';
    if (!channels.has(channel)) continue;
    const domain = domainForChannel(channel);

    // Validate entries at runtime. In particular, some engine paths attach an
    // entry-level error even though ReferenceLineEntry describes successful
    // entries only.
    const entries: unknown[] = Array.isArray(line.values)
      ? line.values
      : [];
    const seenLineValues = new Set<number>();
    const seenBandExtents = new Set<string>();
    const seenDistributionValues = new Set<number>();
    const seenDistributionBands = new Set<string>();

    for (const rawEntry of entries) {
      if (!isSpec(rawEntry) || rawEntry.error) continue;
      if (!entryMatches(rawEntry)) continue;

      if (kind === 'line' && (definition?.scope ?? line.scope) === 'cell' && isFiniteNumber(rawEntry.row) && isFiniteNumber(rawEntry.value)) {
        // One target per mark (bullet graph), not a rule across the whole view.
        if (!domain || valueWithinDomain(rawEntry.value, domain)) {
          layers.push(cellTickLayer(channel, rawEntry.value, rawEntry.row, crossFor(channel), definition));
        }
        continue;
      }

      if (kind === 'line') {
        const value = rawEntry.value;
        if (!isFiniteNumber(value) || seenLineValues.has(value)) {
          continue;
        }
        if (domain && !valueWithinDomain(value, domain)) continue;
        seenLineValues.add(value);

        layers.push(ruleLayer(channel, value, definition));
        const label = referenceLabel(line, definition, value);
        if (typeof label === 'string' && label.length > 0) {
          layers.push(labelLayer(channel, value, label, true, definition));
          layers.push(labelLayer(channel, value, label, false, definition));
        }
        continue;
      }

      if (kind === 'band') {
        const from = rawEntry.from;
        const to = rawEntry.to;
        if (!isFiniteNumber(from) || !isFiniteNumber(to)) continue;
        if ((definition?.scope ?? line.scope) === 'cell' && isFiniteNumber(rawEntry.row)) {
          // One range per mark (bullet graph), behind its bar.
          layers.push(cellBandLayer(channel, from, to, rawEntry.row, crossFor(channel), definition));
          continue;
        }

        const extent = clipBandToDomain(from, to, domain);
        if (!extent) continue;

        const extentKey = `${extent.from}:${extent.to}`;
        if (seenBandExtents.has(extentKey)) continue;
        seenBandExtents.add(extentKey);
        layers.push(
          bandLayer(channel, extent.from, extent.to, 0.12, definition?.fill),
        );
        continue;
      }

      const values = numericEntryValues(rawEntry.values);
      if (!values.length) continue;

      // A distribution entry owns a rule for each percentile. Scoped entries
      // can repeat percentiles, so retain only the first rule for a value.
      for (const value of values) {
        if (domain && !valueWithinDomain(value, domain)) continue;
        if (seenDistributionValues.has(value)) continue;
        seenDistributionValues.add(value);
        layers.push(ruleLayer(channel, value, definition));
      }

      const extent = clipBandToDomain(
        Math.min(...values),
        Math.max(...values),
        domain,
      );
      if (!extent) continue;

      const extentKey = `${extent.from}:${extent.to}`;
      if (!seenDistributionBands.has(extentKey)) {
        seenDistributionBands.add(extentKey);
        layers.push(
          bandLayer(channel, extent.from, extent.to, 0.08, definition?.fill),
        );
      }
    }
  }

  return layers;
}

/** The encoding of the channel across a reference line's own (the category axis of a bullet bar). */
function crossEncoding(layerParent: Spec | undefined, unit: Spec, channel: Channel): Spec | undefined {
  const other: Channel = channel === 'x' ? 'y' : 'x';
  const sources = [unit.encoding, layerParent?.encoding, ...(Array.isArray(layerParent?.layer) ? layerParent!.layer.map((layer: Spec) => layer.encoding) : [])];
  for (const encoding of sources) {
    const def = isSpec(encoding) ? encoding[other] : undefined;
    if (isSpec(def) && typeof def.field === 'string') return { field: def.field, type: def.type, ...(def.sort ? { sort: def.sort } : {}) };
  }
  return undefined;
}

function addLayersToUnit(unit: Spec, additions: Spec[]): void {
  if (!additions.length) return;

  if (Array.isArray(unit.layer)) {
    unit.layer.unshift(...additions.filter((layer) => BEHIND.has(layer)));
    unit.layer.push(...additions.filter((layer) => !BEHIND.has(layer)));
    return;
  }

  const original: Spec = { mark: unit.mark };
  if (hasOwn(unit, 'encoding')) original.encoding = unit.encoding;
  if (hasOwn(unit, 'params')) original.params = unit.params;

  delete unit.mark;
  delete unit.encoding;
  delete unit.params;

  // Data and transforms deliberately remain on the outer layer spec so every
  // original and reference layer inherits the same dataset.
  unit.layer = [...additions.filter((layer) => BEHIND.has(layer)), original, ...additions.filter((layer) => !BEHIND.has(layer))];
}

export function applyReferenceLines(
  spec: Spec,
  lines: ComputedReferenceLine[] | undefined,
  sheet: SheetSpec,
): Spec {
  const output = structuredClone(spec) as Spec;
  if (!lines?.length) return output;

  const effectiveLines = lines.filter(
    (line) =>
      isSpec(line) &&
      !line.error &&
      Array.isArray(line.values) &&
      line.values.length > 0,
  );
  if (!effectiveLines.length) return output;

  const definitions = referenceDefinitions(sheet);
  const handledLayers = new Set<Spec>();

  forEachUnit(output, (unit, layerParent, ancestors) => {
    const domainForChannel = (channel: Channel): FixedDomain | undefined =>
      fixedDomainForChannel(channel, unit, layerParent, sheet?.axes);

    if (layerParent && Array.isArray(layerParent.layer)) {
      if (handledLayers.has(layerParent)) return;
      handledLayers.add(layerParent);

      const nodes = unitContextNodes(unit, layerParent, ancestors);
      const channels = quantitativeLayerChannels(layerParent);
      const additions = buildReferenceLayers(
        effectiveLines,
        channels,
        definitions,
        domainForChannel,
        (entry) => entryCouldMatch(entry, nodes),
        (channel) => crossEncoding(layerParent, unit, channel),
      );
      layerParent.layer.unshift(...additions.filter((layer) => BEHIND.has(layer)));
      layerParent.layer.push(...additions.filter((layer) => !BEHIND.has(layer)));
      return;
    }

    const nodes = unitContextNodes(unit, layerParent, ancestors);
    const channels = quantitativeChannels(unit);
    const additions = buildReferenceLayers(
      effectiveLines,
      channels,
      definitions,
      domainForChannel,
      (entry) => entryCouldMatch(entry, nodes),
      (channel) => crossEncoding(undefined, unit, channel),
    );
    addLayersToUnit(unit, additions);
  });

  return output;
}
