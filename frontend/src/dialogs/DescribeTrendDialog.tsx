// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { ComputedTrendLine } from '../types';
import './dialogs.css';

interface DescribeTrendDialogProps {
  lines: ComputedTrendLine[];
  onClose: () => void;
}

type Tab = 'summary' | 'model';

function isPresent(value: number | null | undefined): value is number {
  return value !== null && value !== undefined;
}

function observationCount(line: ComputedTrendLine): number {
  return line.observations ?? line.points.length;
}

function formatRSquared(value: number): string {
  return value.toFixed(2);
}

function formatPValue(value: number): string {
  return value < 0.0001 ? '<0.0001' : value.toFixed(4);
}

function formatCoefficients(
  coefficients: number[] | null | undefined,
): string {
  if (!coefficients || coefficients.length === 0) {
    return '—';
  }

  return coefficients
    .map((coefficient) => coefficient.toPrecision(4))
    .join(', ');
}

export function DescribeTrendDialog({
  lines,
  onClose,
}: DescribeTrendDialogProps) {
  const [tab, setTab] = useState<Tab>('summary');
  const hasColor = lines.some(
    (line) => line.color !== null && line.color !== undefined,
  );
  const columnCount = hasColor ? 8 : 7;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tdm-title"
      >
        <div className="td-head">
          <h2 id="tdm-title">Describe Trend Model</h2>
        </div>

        <div className="td-body">
          <div
            className="td-row"
            role="tablist"
            aria-label="Trend model details"
            style={{ marginBottom: 12 }}
          >
            <button
              type="button"
              id="tdm-tab-summary"
              className={tab === 'summary' ? 'td-btn td-btn-primary' : 'td-btn'}
              role="tab"
              aria-selected={tab === 'summary'}
              aria-controls="tdm-panel-summary"
              data-testid="tdm-tab-summary"
              onClick={() => setTab('summary')}
            >
              Summary
            </button>
            <button
              type="button"
              id="tdm-tab-model"
              className={tab === 'model' ? 'td-btn td-btn-primary' : 'td-btn'}
              role="tab"
              aria-selected={tab === 'model'}
              aria-controls="tdm-panel-model"
              data-testid="tdm-tab-model"
              onClick={() => setTab('model')}
            >
              Model
            </button>
          </div>

          {tab === 'summary' && (
            <div
              id="tdm-panel-summary"
              role="tabpanel"
              aria-labelledby="tdm-tab-summary"
            >
              {lines.map((line) => (
                <div
                  key={line.id}
                  data-testid={`tdm-summary-${line.id}`}
                  style={{ marginBottom: 16 }}
                >
                  <div>
                    A {line.model} trend model is computed for{' '}
                    {observationCount(line)} observations.
                  </div>
                  {line.error ? (
                    <div
                      className="td-muted"
                      data-testid={`tdm-error-${line.id}`}
                    >
                      {line.error}
                    </div>
                  ) : (
                    <>
                      {isPresent(line.r2) && (
                        <div>R-Squared: {formatRSquared(line.r2)}</div>
                      )}
                      {isPresent(line.pValue) && (
                        <div>
                          p-value (Significance): {formatPValue(line.pValue)}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
              {lines.length === 0 && (
                <div className="td-muted">No trend models available.</div>
              )}
            </div>
          )}

          {tab === 'model' && (
            <div
              id="tdm-panel-model"
              role="tabpanel"
              aria-labelledby="tdm-tab-model"
              style={{ overflowX: 'auto' }}
            >
              <table
                data-testid="tdm-model-table"
                style={{ width: '100%', borderCollapse: 'collapse' }}
              >
                <thead>
                  <tr>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      Model formula
                    </th>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      Number of observations
                    </th>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      R-Squared
                    </th>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      p-value (Significance)
                    </th>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      RMSE
                    </th>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      Sum of squared errors
                    </th>
                    <th scope="col" style={{ textAlign: 'left' }}>
                      Coefficients
                    </th>
                    {hasColor && (
                      <th scope="col" style={{ textAlign: 'left' }}>
                        Series color
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) =>
                    line.error ? (
                      <tr key={line.id}>
                        <td
                          colSpan={columnCount}
                          data-testid={`tdm-error-${line.id}`}
                        >
                          {line.error}
                        </td>
                      </tr>
                    ) : (
                      <tr key={line.id}>
                        <td>{line.equation || '—'}</td>
                        <td>{observationCount(line)}</td>
                        <td>
                          {isPresent(line.r2)
                            ? formatRSquared(line.r2)
                            : '—'}
                        </td>
                        <td>
                          {isPresent(line.pValue)
                            ? formatPValue(line.pValue)
                            : '—'}
                        </td>
                        <td>
                          {isPresent(line.rmse) ? String(line.rmse) : '—'}
                        </td>
                        <td>
                          {isPresent(line.sse) ? String(line.sse) : '—'}
                        </td>
                        <td>{formatCoefficients(line.coefficients)}</td>
                        {hasColor && <td>{line.color || '—'}</td>}
                      </tr>
                    ),
                  )}
                  {lines.length === 0 && (
                    <tr>
                      <td colSpan={columnCount} className="td-muted">
                        No trend models available.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="tdm-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
