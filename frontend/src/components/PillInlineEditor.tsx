// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import * as React from 'react';
import { validateCalc } from '../api';
import { useStore } from '../store';
import type { Pill } from '../types';

/** The text Tableau shows when a pill is edited in place: a calculation's formula, else the pill as an expression. */
export function pillExpression(pill: Pill, formulaOf: (name: string) => string | undefined): string {
  const formula = formulaOf(pill.field);
  const inner = formula ?? `[${pill.field}]`;
  if (pill.agg === 'NONE' || pill.agg === 'AGG') return inner;
  if (pill.agg.startsWith('PERCENTILE:')) return `PERCENTILE(${inner}, ${pill.agg.slice('PERCENTILE:'.length)})`;
  return `${pill.agg}(${inner})`;
}

interface Props {
  pill: Pill;
  datasource: string;
  onCommit: (patch: Partial<Pill>) => void;
  onCancel: () => void;
}

/** Edit in Shelf: edit a pill's formula right in the shelf. Enter applies it, Esc (or leaving the box) cancels. */
export function PillInlineEditor({ pill, datasource, onCommit, onCancel }: Props) {
  const calcs = useStore((state) => state.workbook.calcs);
  const parameters = useStore((state) => state.workbook.parameters);
  const addCalc = useStore((state) => state.addCalc);
  const updateCalc = useStore((state) => state.updateCalc);
  const own = calcs.find((calc) => calc.datasource === datasource && calc.name === pill.field);
  const initial = React.useMemo(
    () => pillExpression(pill, (name) => calcs.find((calc) => calc.datasource === datasource && calc.name === name)?.formula),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [text, setText] = React.useState(initial);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const ref = React.useRef<HTMLInputElement>(null);
  const settled = React.useRef(false);

  React.useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = async () => {
    const formula = text.trim();
    if (!formula || formula === initial.trim()) return onCancel();
    setBusy(true);
    try {
      const result = await validateCalc({ datasource, formula, calcs, parameters });
      if (!result.ok) {
        setError(result.error?.message ?? 'Invalid expression');
        setBusy(false);
        return;
      }
      settled.current = true;
      // A calculation edited in place keeps its name; anything else becomes an ad hoc calculation named by its formula.
      if (own && !pill.agg.match(/^(SUM|AVG|MIN|MAX|COUNT|COUNTD|MEDIAN|STDEV|STDEVP|VAR|VARP|ATTR)$/)) {
        updateCalc(datasource, own.name, { ...own, formula, isAggregate: result.isAggregate });
        onCommit({ agg: result.isAggregate ? 'AGG' : pill.agg });
        return;
      }
      if (!calcs.some((calc) => calc.datasource === datasource && calc.name === formula)) {
        addCalc({ datasource, name: formula, formula, isAggregate: result.isAggregate });
      }
      onCommit({
        field: formula,
        agg: result.isAggregate ? 'AGG' : result.role === 'measure' ? 'SUM' : 'NONE',
        discrete: result.role !== 'measure',
        date: null,
        tableCalc: null,
        alias: null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <input
      ref={ref}
      className={`pill-inline-input${error ? ' pill-inline-error' : ''}`}
      data-testid="pill-inline-input"
      aria-label="Edit pill formula"
      aria-invalid={error ? true : undefined}
      title={error ?? 'Enter to apply, Esc to cancel'}
      value={text}
      disabled={busy}
      size={Math.max(12, text.length + 1)}
      onChange={(event) => {
        setText(event.target.value);
        setError(null);
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          void finish();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          settled.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (!settled.current && !busy) onCancel();
      }}
    />
  );
}
