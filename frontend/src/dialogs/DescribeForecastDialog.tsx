// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { ComputedForecast } from '../types';
import './dialogs.css';

const NUMBER_FORMAT: Intl.NumberFormatOptions = {
  maximumFractionDigits: 2,
};

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('en-US', NUMBER_FORMAT);
}

function seriesLabel(forecast: ComputedForecast, index: number): string {
  return forecast.color ?? `Series ${index + 1}`;
}

function qualityLabel(forecast: ComputedForecast): string {
  if (forecast.quality === 'good') {
    return 'Good';
  }
  if (forecast.quality === 'poor') {
    return 'Poor';
  }
  return 'OK';
}

export function DescribeForecastDialog({
  forecasts,
  onClose,
}: {
  forecasts: ComputedForecast[];
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'summary' | 'models'>('summary');
  const [selectedSeries, setSelectedSeries] = useState(0);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const selectedIndex =
    forecasts.length > 0
      ? Math.min(Math.max(selectedSeries, 0), forecasts.length - 1)
      : 0;
  const selectedForecast = forecasts[selectedIndex];
  const hasSeveralSeries = forecasts.length > 1;

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="describe-forecast-title"
      >
        <div className="td-head">
          <h2 id="describe-forecast-title">Describe Forecast</h2>
        </div>

        <div className="td-body">
          {!selectedForecast ? (
            <div className="td-muted">No forecasts available.</div>
          ) : (
            <>
              {hasSeveralSeries && (
                <div className="td-row" style={{ marginBottom: 12 }}>
                  <label htmlFor="dfc-series">Colour</label>
                  <select
                    id="dfc-series"
                    data-testid="dfc-series"
                    value={selectedIndex}
                    onChange={(event) =>
                      setSelectedSeries(Number(event.currentTarget.value))
                    }
                    style={{ marginLeft: 8 }}
                  >
                    {forecasts.map((forecast, index) => (
                      <option
                        key={`${seriesLabel(forecast, index)}-${index}`}
                        value={index}
                      >
                        {seriesLabel(forecast, index)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedForecast.error && (
                <div
                  className="td-row"
                  data-testid="dfc-error"
                  role="alert"
                  style={{ color: '#b3261e', marginBottom: 12 }}
                >
                  {selectedForecast.error}
                </div>
              )}

              <div
                className="td-row"
                role="tablist"
                aria-label="Forecast description"
                style={{ marginBottom: 16 }}
              >
                <button
                  type="button"
                  id="dfc-summary-tab"
                  className={
                    activeTab === 'summary' ? 'td-btn td-btn-primary' : 'td-btn'
                  }
                  data-testid="dfc-tab-summary"
                  role="tab"
                  aria-selected={activeTab === 'summary'}
                  aria-controls="dfc-summary-panel"
                  onClick={() => setActiveTab('summary')}
                >
                  Summary
                </button>
                <button
                  type="button"
                  id="dfc-models-tab"
                  className={
                    activeTab === 'models' ? 'td-btn td-btn-primary' : 'td-btn'
                  }
                  data-testid="dfc-tab-models"
                  role="tab"
                  aria-selected={activeTab === 'models'}
                  aria-controls="dfc-models-panel"
                  onClick={() => setActiveTab('models')}
                >
                  Models
                </button>
              </div>

              {forecasts.map((forecast, index) => {
                const isSelected = index === selectedIndex;
                const visibleRows = isSelected
                  ? forecast.rows.slice(0, 20)
                  : [];

                return (
                  <section
                    key={`${seriesLabel(forecast, index)}-${index}`}
                    aria-label={`Forecast ${seriesLabel(forecast, index)}`}
                    hidden={!isSelected}
                  >
                    {hasSeveralSeries && (
                      <h3
                        data-testid={`dfc-color-${index}`}
                        style={{ margin: '0 0 12px' }}
                      >
                        {seriesLabel(forecast, index)}
                      </h3>
                    )}

                    {isSelected &&
                      (activeTab === 'summary' ? (
                        <div
                          id="dfc-summary-panel"
                          role="tabpanel"
                          aria-labelledby="dfc-summary-tab"
                        >
                          <div className="td-row">
                            Forecast length: {forecast.periods ?? 0} periods
                          </div>
                          <div className="td-row">
                            Forecast model: {forecast.model ?? 'auto'}
                          </div>
                          <div className="td-row" data-testid="dfc-quality">
                            Quality: {qualityLabel(forecast)}
                          </div>
                          <div className="td-row">
                            Prediction interval rows: {forecast.rows.length}
                          </div>
                        </div>
                      ) : (
                        <div
                          id="dfc-models-panel"
                          role="tabpanel"
                          aria-labelledby="dfc-models-tab"
                        >
                          <table
                            data-testid="dfc-table"
                            style={{ width: '100%', borderCollapse: 'collapse' }}
                          >
                            <thead>
                              <tr>
                                <th scope="col" style={{ textAlign: 'left' }}>
                                  Period
                                </th>
                                <th scope="col" style={{ textAlign: 'right' }}>
                                  Forecast
                                </th>
                                <th scope="col" style={{ textAlign: 'right' }}>
                                  Lower
                                </th>
                                <th scope="col" style={{ textAlign: 'right' }}>
                                  Upper
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {visibleRows.map((row, rowIndex) => (
                                <tr key={`${String(row.x)}-${rowIndex}`}>
                                  <td>{String(row.x)}</td>
                                  <td style={{ textAlign: 'right' }}>
                                    {formatNumber(row.value)}
                                  </td>
                                  <td style={{ textAlign: 'right' }}>
                                    {formatNumber(row.lower)}
                                  </td>
                                  <td style={{ textAlign: 'right' }}>
                                    {formatNumber(row.upper)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {visibleRows.length === 0 && (
                            <div className="td-muted">
                              No forecast rows available.
                            </div>
                          )}
                        </div>
                      ))}
                  </section>
                );
              })}
            </>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="dfc-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
