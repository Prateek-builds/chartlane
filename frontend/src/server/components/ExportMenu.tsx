// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { serverApi } from '../serverApi';
import type { ExportFormat } from '../jobsTypes';
import '../styles/export.css';

export interface ExportMenuProps {
  workbookId: number;
  view: string;
  kind: 'sheet' | 'dashboard';
  capabilities: string[];
}

type ExportMenuFormat = ExportFormat | 'underlying';

interface ExportOption {
  format: ExportMenuFormat;
  testId: string;
  label: string;
}

const IMAGE_OPTIONS: readonly ExportOption[] = [
  { format: 'png', testId: 'export-png', label: 'Image (PNG)' },
  { format: 'pdf', testId: 'export-pdf', label: 'PDF' },
];

const DATA_OPTIONS: readonly ExportOption[] = [
  { format: 'xlsx', testId: 'export-xlsx', label: 'Crosstab (Excel)' },
  { format: 'csv', testId: 'export-csv', label: 'Data (CSV)' },
];

const UNDERLYING_OPTIONS: readonly ExportOption[] = [
  {
    format: 'underlying',
    testId: 'export-underlying',
    label: 'Underlying data (CSV)',
  },
];

interface ExportMenuContentProps {
  workbookId: number;
  view: string;
  options: readonly ExportOption[];
}

function ExportMenuContent({
  workbookId,
  view,
  options,
}: ExportMenuContentProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const buttonId = `${id}-button`;
  const menuId = `${id}-menu`;

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handleOutsideClick = (event: Event) => {
      const root = rootRef.current;
      const target = event.target;

      if (
        !root ||
        !(target instanceof Node) ||
        !root.contains(target)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('click', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('click', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div className="srv-export" ref={rootRef}>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        className="srv-export-trigger"
        data-testid="export-menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <Download
          className="srv-export-trigger-icon"
          size={14}
          strokeWidth={1.8}
          aria-hidden="true"
        />
        <span>Download</span>
        <ChevronDown
          className={`srv-export-chevron${
            open ? ' srv-export-chevron-open' : ''
          }`}
          size={13}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          id={menuId}
          className="srv-export-popover"
          role="menu"
          aria-labelledby={buttonId}
        >
          {options.map((option) => (
            <a
              key={option.format}
              className="srv-export-option"
              data-testid={option.testId}
              role="menuitem"
              download
              href={serverApi.exportUrl(workbookId, view, option.format)}
              onClick={() => setOpen(false)}
            >
              {option.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function ExportMenu({
  workbookId,
  view,
  kind,
  capabilities,
}: ExportMenuProps) {
  const allowImage = capabilities.includes('ExportImage');
  const allowData =
    kind === 'sheet' && capabilities.includes('ExportData');
  const allowUnderlying =
    kind === 'sheet' && capabilities.includes('ViewUnderlyingData');

  if (!allowImage && !allowData && !allowUnderlying) {
    return null;
  }

  const options: ExportOption[] = [
    ...(allowImage ? IMAGE_OPTIONS : []),
    ...(allowData ? DATA_OPTIONS : []),
    ...(allowUnderlying ? UNDERLYING_OPTIONS : []),
  ];

  return (
    <ExportMenuContent
      workbookId={workbookId}
      view={view}
      options={options}
    />
  );
}
