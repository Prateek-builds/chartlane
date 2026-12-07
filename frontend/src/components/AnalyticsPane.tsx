// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import {
  REFERENCE_ITEMS,
  addReferenceLine,
  removeReferenceLine,
} from '../analytics';
import type { ReferenceItem } from '../analytics';
import {
  FORECAST_ITEM,
  TREND_ITEMS,
  addTrendLine,
  canForecast,
  forecastBlockedReason,
  canTrend,
  defaultForecast,
  setForecast as setSheetForecast,
} from '../analyticsTrend';
import { DescribeForecastDialog } from '../dialogs/DescribeForecastDialog';
import { DescribeTrendDialog } from '../dialogs/DescribeTrendDialog';
import { ForecastDialog } from '../dialogs/ForecastDialog';
import { ReferenceLineDialog } from '../dialogs/ReferenceLineDialog';
import { TrendLineDialog } from '../dialogs/TrendLineDialog';
import { endDrag, startDrag } from '../dnd';
import { useStore } from '../store';
import { addCluster, canCluster, clusterGroupMembers, isClusterPill, removeCluster } from '../cluster';
import { useUi } from '../uiStore';
import { pillLabel } from '../types';
import type {
  ForecastSpec,
  Pill,
  ReferenceLine,
  TrendLineSpec,
} from '../types';
import { useSheetQuery } from '../useSheetQuery';
import './AnalyticsPane.css';

type DialogState = {
  initial?: ReferenceLine;
  defaults?: Partial<ReferenceLine>;
};

type TrendItem = (typeof TREND_ITEMS)[number];

const SUMMARIZE_FORMULAS = [
  'AVERAGE',
  'MEDIAN',
  'CONSTANT',
  'MIN',
  'MAX',
  'SUM',
];

function isSummarizeItem(item: ReferenceItem): boolean {
  return (
    item.key !== 'refline' &&
    (item.kind === 'line' || item.kind === 'distribution') &&
    SUMMARIZE_FORMULAS.includes(item.formula)
  );
}

const SUMMARIZE_ITEMS = REFERENCE_ITEMS.filter(isSummarizeItem);
const CUSTOM_ITEMS = REFERENCE_ITEMS.filter(
  (item) => !isSummarizeItem(item),
);

function isMeasurePill(pill: Pill): boolean {
  return pill.agg !== 'NONE';
}

function isContinuousMeasure(pill: Pill): boolean {
  return (
    !pill.discrete &&
    pill.date == null &&
    Boolean(pill.agg) &&
    pill.agg !== 'NONE'
  );
}

function computationLabel(
  formula: string,
  constant?: number | null,
): string {
  if (formula === 'CONSTANT') {
    return `Constant ${constant ?? 0}`;
  }
  return formula;
}

function describeReferenceLine(line: ReferenceLine): string {
  const field = line.field ? pillLabel(line.field) : 'measure';

  if (line.kind === 'distribution') {
    const percentiles = line.percentiles?.length
      ? ` (${line.percentiles.join(', ')})`
      : '';
    return `Distribution${percentiles} of ${field}`;
  }

  if (line.kind === 'band') {
    const from = line.from
      ? computationLabel(line.from.formula, line.from.constant)
      : 'start';
    const to = line.to
      ? computationLabel(line.to.formula, line.to.constant)
      : 'end';
    return `Band from ${from} to ${to} on ${field}`;
  }

  return `${computationLabel(line.formula, line.constant)} of ${field}`;
}

function trendModelLabel(model: TrendLineSpec['model']): string {
  return TREND_ITEMS.find((item) => item.model === model)?.label ?? model;
}

export function AnalyticsPane() {
  const sheet = useStore(
    (state) => state.workbook.sheets[state.activeTab],
  );
  const upsertReferenceLine = useStore(
    (state) => state.upsertReferenceLine,
  );
  const upsertTrendLine = useStore((state) => state.upsertTrendLine);
  const removeTrendLine = useStore((state) => state.removeTrendLine);
  const setForecast = useStore((state) => state.setForecast);
  const replaceSheet = useStore((state) => state.replaceSheet);
  const { result } = useSheetQuery();

  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [trendDialog, setTrendDialog] = useState<TrendLineSpec | null>(
    null,
  );
  const [forecastDialog, setForecastDialog] =
    useState<ForecastSpec | null>(null);
  const [describeTrend, setDescribeTrend] = useState(false);
  const [describeForecast, setDescribeForecast] = useState(false);

  const rowPills = sheet?.rows ?? [];
  const columnPills = sheet?.columns ?? [];
  const columnMeasure = columnPills.find(isMeasurePill);
  const rowMeasure = rowPills.find(isMeasurePill);
  const firstMeasure = columnMeasure ?? rowMeasure;
  const firstAxis = columnMeasure
    ? 'columns'
    : rowMeasure
      ? 'rows'
      : null;
  const firstContinuousMeasure = [...columnPills, ...rowPills].find(
    isContinuousMeasure,
  );

  const measures = [...columnPills, ...rowPills]
    .filter(isMeasurePill)
    .map((pill) => ({
      pill,
      label: pillLabel(pill),
    }));

  const referenceLines = sheet?.referenceLines ?? [];
  const trendLines = sheet?.trendLines ?? [];
  const forecast = sheet?.forecast ?? null;
  const forecasts = result?.forecast ?? [];
  const hasForecasts = forecasts.length > 0;
  const hasMeasure = Boolean(firstMeasure && firstAxis);
  const trendAvailable = sheet ? canTrend(sheet) : false;
  const clusterAvailable = sheet ? canCluster(sheet) : false;
  const clusterOn = Boolean(sheet && isClusterPill(sheet.marks.color));
  const forecastAvailable = sheet ? canForecast(sheet) : false;
  const forecastReason = sheet ? forecastBlockedReason(sheet) : null;
  const forecastError = useUi((state) => state.forecastError);
  const hasColor = sheet?.marks.color != null;

  const addItem = (item: ReferenceItem) => {
    if (!sheet || !firstMeasure || !firstAxis) return;

    const nextSheet = addReferenceLine(
      sheet,
      item,
      firstAxis,
      firstMeasure,
    );
    const nextLines = nextSheet.referenceLines ?? [];
    const createdLine = nextLines[nextLines.length - 1];

    replaceSheet(nextSheet);

    if (createdLine) {
      setDialog({ initial: createdLine });
    }
  };

  const addTrendItem = (item: TrendItem) => {
    if (!sheet || !trendAvailable) return;

    const nextSheet = addTrendLine(
      sheet,
      item.model,
      firstContinuousMeasure ?? null,
    );
    const nextLines = nextSheet.trendLines ?? [];
    const createdLine = nextLines[nextLines.length - 1];

    replaceSheet(nextSheet);

    if (createdLine) {
      setTrendDialog(createdLine);
    }
  };

  const addForecast = () => {
    if (!sheet || !forecastAvailable) return;

    const nextForecast = defaultForecast();
    replaceSheet(setSheetForecast(sheet, nextForecast));
    setForecastDialog(nextForecast);
  };

  const deleteLine = (id: string) => {
    if (!sheet) return;
    replaceSheet(removeReferenceLine(sheet, id));
  };

  const deleteTrendLine = (id: string) => {
    removeTrendLine(id);
    if (trendDialog?.id === id) {
      setTrendDialog(null);
    }
  };

  const deleteForecast = () => {
    setForecast(null);
    setForecastDialog(null);
    setDescribeForecast(false);
  };

  const closeDialog = () => setDialog(null);
  const editingId = dialog?.initial?.id;

  const renderReferenceItem = (item: ReferenceItem) => (
    <button
      type="button"
      data-testid={`an-item-${item.key}`}
      disabled={!hasMeasure}
      draggable
      key={item.key}
      onClick={() => addItem(item)}
      onDragStart={(event) =>
        startDrag(event, { kind: 'analytics', key: item.key })
      }
      onDragEnd={() => endDrag()}
    >
      {item.label}
    </button>
  );

  const renderTrendItem = (item: TrendItem) => (
    <button
      type="button"
      data-testid={`an-item-${item.key}`}
      disabled={!trendAvailable}
      draggable
      key={item.key}
      onClick={() => addTrendItem(item)}
      onDragStart={(event) =>
        startDrag(event, { kind: 'analytics', key: item.key })
      }
      onDragEnd={() => endDrag()}
    >
      {item.label}
    </button>
  );

  return (
    <div className="analytics-pane" data-testid="analytics-pane">
      <section className="analytics-section">
        <h3>Summarize</h3>
        <div className="analytics-actions">
          {SUMMARIZE_ITEMS.map(renderReferenceItem)}
        </div>
        <div className="analytics-actions">
          <button
            type="button"
            data-testid="an-item-totals"
            draggable
            onDragStart={(event) => startDrag(event, { kind: 'analytics', key: 'totals' })}
            onDragEnd={() => endDrag()}
            aria-pressed={Boolean(sheet?.totals.grandRow || sheet?.totals.grandColumn)}
            onClick={() => {
              if (!sheet) return;
              const on = !(sheet.totals.grandRow || sheet.totals.grandColumn);
              useStore.getState().replaceSheet({
                ...sheet,
                totals: { ...sheet.totals, grandRow: on, grandColumn: on },
              });
            }}
          >
            Totals
          </button>
        </div>
        {!hasMeasure && (
          <p className="analytics-hint" data-testid="an-hint">
            Place a measure on Rows or Columns
          </p>
        )}
      </section>

      <section className="analytics-section">
        <h3>Custom</h3>
        <div className="analytics-actions">
          {CUSTOM_ITEMS.map(renderReferenceItem)}
        </div>
      </section>

      <section className="analytics-section">
        <h3>Model</h3>
        <div className="analytics-actions">
          {TREND_ITEMS.map(renderTrendItem)}
          <button
            type="button"
            data-testid={`an-item-${FORECAST_ITEM.key}`}
            disabled={!forecastAvailable}
            title={forecastReason ?? undefined}
            draggable
            key={FORECAST_ITEM.key}
            onClick={addForecast}
            onDragStart={(event) =>
              startDrag(event, {
                kind: 'analytics',
                key: FORECAST_ITEM.key,
              })
            }
            onDragEnd={() => endDrag()}
          >
            {FORECAST_ITEM.label}
          </button>
        </div>
        <div className="analytics-actions">
          <button
            type="button"
            data-testid="an-item-cluster"
            disabled={!clusterAvailable}
            title={clusterAvailable ? 'Drag onto the view, or double-click, to group the marks into clusters' : 'Cluster needs at least two measures in the view'}
            draggable={clusterAvailable}
            onDragStart={(event) => startDrag(event, { kind: 'analytics', key: 'cluster' })}
            onDragEnd={() => endDrag()}
            onDoubleClick={() => {
              if (sheet && clusterAvailable) replaceSheet(addCluster(sheet));
            }}
          >
            Cluster
          </button>
          {clusterOn && sheet && (
            <div className="analytics-cluster" data-testid="an-cluster-options">
              <label>
                Number of clusters
                <select
                  data-testid="an-cluster-k"
                  value={sheet.cluster?.k ?? 'auto'}
                  onChange={(event) =>
                    replaceSheet(addCluster(sheet, event.target.value === 'auto' ? null : Number(event.target.value)))
                  }
                >
                  <option value="auto">Automatic</option>
                  {[2, 3, 4, 5, 6, 7, 8].map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                data-testid="an-cluster-save"
                disabled={!result || !clusterGroupMembers(sheet, result)}
                title="Save the clusters as a group field that filters, other sheets and dashboards can use"
                onClick={() => {
                  const saved = result ? clusterGroupMembers(sheet, result) : null;
                  if (!saved) return;
                  const taken = new Set(useStore.getState().workbook.calcs.map((c) => c.name));
                  const base = `Clusters (${saved.field})`;
                  let name = base;
                  for (let n = 2; taken.has(name) || (useStore.getState().workbook.datasources.find((d) => d.id === sheet.datasource)?.groups ?? []).some((g) => g.name === name); n++) name = `${base} ${n}`;
                  useStore.getState().upsertGroup(sheet.datasource, { name, field: saved.field, members: saved.members });
                }}
              >
                Save as group
              </button>
              <button type="button" data-testid="an-cluster-remove" onClick={() => replaceSheet(removeCluster(sheet))}>
                Remove
              </button>
            </div>
          )}
        </div>
        {!trendAvailable && (
          <p className="analytics-hint" data-testid="an-model-hint">
            Needs a continuous date or measure on both axes
          </p>
        )}
        {!forecastAvailable && forecastReason && (
          <p className="analytics-hint" data-testid="an-forecast-hint">
            Forecast: {forecastReason}
          </p>
        )}
      </section>

      <section className="analytics-section" data-testid="an-list">
        <h3>Reference lines on this sheet</h3>
        {referenceLines.map((line) => (
          <div
            className="analytics-reference-row"
            data-testid={`an-row-${line.id}`}
            key={line.id}
          >
            <span className="analytics-reference-description">
              {describeReferenceLine(line)}
            </span>
            <div className="analytics-reference-actions">
              <button
                type="button"
                data-testid={`an-edit-${line.id}`}
                onClick={() => setDialog({ initial: line })}
              >
                Edit
              </button>
              <button
                type="button"
                data-testid={`an-remove-${line.id}`}
                onClick={() => deleteLine(line.id)}
              >
                Remove
              </button>
            </div>
          </div>
        ))}

        {trendLines.map((line) => (
          <div
            className="analytics-reference-row"
            data-testid={`an-trend-${line.id}`}
            key={`trend-${line.id}`}
          >
            <span className="analytics-reference-description">
              {trendModelLabel(line.model)} trend line
            </span>
            <div className="analytics-reference-actions">
              <button
                type="button"
                data-testid={`an-trend-edit-${line.id}`}
                onClick={() => setTrendDialog(line)}
              >
                Edit
              </button>
              <button
                type="button"
                data-testid={`an-trend-describe-${line.id}`}
                onClick={() => setDescribeTrend(true)}
              >
                Describe
              </button>
              <button
                type="button"
                data-testid={`an-trend-remove-${line.id}`}
                onClick={() => deleteTrendLine(line.id)}
              >
                Remove
              </button>
            </div>
          </div>
        ))}

        {forecast && (
          <div
            className="analytics-reference-row"
            data-testid="an-forecast"
            key="forecast"
          >
            <span className="analytics-reference-description">
              Forecast
            </span>
            {forecastError && (
              <span className="analytics-hint" role="alert" data-testid="an-forecast-error">
                Forecast could not be computed: {forecastError}{' '}
                <button type="button" aria-label="Dismiss" onClick={() => useUi.getState().setForecastError(null)}>
                  ×
                </button>
              </span>
            )}
            <div className="analytics-reference-actions">
              <button
                type="button"
                data-testid="an-forecast-edit"
                onClick={() => setForecastDialog(forecast)}
              >
                Edit
              </button>
              {hasForecasts && (
                <button
                  type="button"
                  data-testid="an-forecast-describe"
                  onClick={() => setDescribeForecast(true)}
                >
                  Describe
                </button>
              )}
              <button
                type="button"
                data-testid="an-forecast-remove"
                onClick={deleteForecast}
              >
                Remove
              </button>
            </div>
          </div>
        )}
      </section>

      {dialog && (
        <ReferenceLineDialog
          key={dialog.initial?.id ?? dialog.defaults?.id ?? 'new-reference'}
          measures={measures}
          initial={dialog.initial}
          defaults={dialog.defaults}
          onClose={closeDialog}
          onSave={(line) => {
            upsertReferenceLine(line);
            closeDialog();
          }}
          onDelete={
            editingId
              ? () => {
                  deleteLine(editingId);
                  closeDialog();
                }
              : undefined
          }
        />
      )}

      {trendDialog && (
        <TrendLineDialog
          key={trendDialog.id}
          value={trendDialog}
          hasColor={hasColor}
          onSave={(value) => {
            upsertTrendLine(value);
            setTrendDialog(null);
          }}
          onDelete={() => deleteTrendLine(trendDialog.id)}
          onClose={() => setTrendDialog(null)}
        />
      )}

      {forecastDialog && (
        <ForecastDialog
          value={forecastDialog}
          hasColor={hasColor}
          onSave={(value) => {
            setForecast(value);
            setForecastDialog(null);
          }}
          onDelete={deleteForecast}
          onClose={() => setForecastDialog(null)}
        />
      )}

      {describeTrend && (
        <DescribeTrendDialog
          lines={result?.trendLines ?? []}
          onClose={() => setDescribeTrend(false)}
        />
      )}

      {describeForecast && hasForecasts && (
        <DescribeForecastDialog
          forecasts={forecasts}
          onClose={() => setDescribeForecast(false)}
        />
      )}
    </div>
  );
}
