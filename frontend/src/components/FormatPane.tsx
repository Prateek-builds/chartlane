// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { PaneFormatDialog } from '../dialogs/PaneFormatDialog';
import { LinesFormat } from './LinesFormat';
import type { LinesFormatValue } from './LinesFormat';
import { useStore } from '../store';
import type { Workbook } from '../types';
import './FormatPane.css';

type FormatArea = 'workbook' | 'worksheet' | 'rows' | 'columns' | 'grid' | 'lines';

const AREAS: ReadonlyArray<{ id: FormatArea; label: string }> = [
  { id: 'workbook', label: 'Workbook' },
  { id: 'worksheet', label: 'Worksheet' },
  { id: 'rows', label: 'Rows' },
  { id: 'columns', label: 'Columns' },
  { id: 'grid', label: 'Grid' },
  { id: 'lines', label: 'Lines' },
];

export function FormatPane() {
  const workbook = useStore((state) => state.workbook);
  const sheet = useStore(
    (state) => state.workbook.sheets[state.activeTab],
  );
  const setFormatPane = useStore((state) => state.setFormatPane);
  const setWorkbookTheme = useStore((state) => state.setWorkbookTheme);
  const [area, setArea] = useState<FormatArea>('worksheet');

  return (
    <div className="format-pane" data-testid="format-pane">
      <div
        className="format-pane-areas"
        role="group"
        aria-label="Format area"
      >
        {AREAS.map(({ id, label }) => {
          const selected = area === id;

          return (
            <button
              type="button"
              key={id}
              className={`format-pane-area${selected ? ' active' : ''}`}
              data-testid={`fp-area-${id}`}
              aria-pressed={selected}
              onClick={() => setArea(id)}
            >
              {label}
            </button>
          );
        })}
      </div>

      {area === 'workbook' ? (
        <div className="format-pane-editor">
          <PaneFormatDialog
            inline
            area="worksheet"
            value={workbook.theme ?? {}}
            onSave={(v) =>
              setWorkbookTheme(v as NonNullable<Workbook['theme']>)
            }
            onClose={() => {}}
          />
        </div>
      ) : area === 'lines' ? (
        sheet && (
          <div className="format-pane-editor">
            <LinesFormat
              value={(sheet.formatPanes?.lines ?? {}) as LinesFormatValue}
              onChange={(next) => setFormatPane('lines', next)}
            />
          </div>
        )
      ) : (
        sheet && (
          <div className="format-pane-editor">
            <PaneFormatDialog
              key={area}
              inline
              area={area as 'worksheet' | 'rows' | 'columns' | 'grid'}
              value={sheet.formatPanes?.[area] ?? {}}
              onSave={(v) => setFormatPane(area, v)}
              onClose={() => {}}
            />
          </div>
        )
      )}
    </div>
  );
}
