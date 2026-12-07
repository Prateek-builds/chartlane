// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { QueryResult, SheetSpec } from '../types';
import { statusInfo } from './statusInfo';
import './StatusBar.css';

export interface StatusBarProps {
  sheet: SheetSpec;
  result: QueryResult | null;
}

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

export function StatusBar({ sheet, result }: StatusBarProps) {
  const info = statusInfo(sheet, result);

  let summary = 'No data';
  if (result !== null) {
    const parts = [
      `${formatNumber(info.marks)} ${info.marks === 1 ? 'mark' : 'marks'}`,
      `${formatNumber(info.rows)} ${info.rows === 1 ? 'row' : 'rows'} by ${formatNumber(info.columns)} ${info.columns === 1 ? 'column' : 'columns'}`,
    ];

    if (info.sum !== null) {
      parts.push(
        `${info.sum.label}: ${formatNumber(Math.round(info.sum.value))}`,
      );
    }

    summary = parts.join(' | ');
  }

  return (
    <footer className="status-bar" data-testid="status-bar">
      <span>{summary}</span>
      <span data-testid="status-ms">
        {info.ms === null ? '' : `${formatNumber(info.ms)} ms`}
      </span>
    </footer>
  );
}

export default StatusBar;
