// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { fetchFilterValues, memberStrings } from '../authoringApi';
import { AliasDialog } from '../dialogs/AliasDialog';
import { BinDialog } from '../dialogs/BinDialog';
import { GroupDialog } from '../dialogs/GroupDialog';
import { HierarchyDialog } from '../dialogs/HierarchyDialog';
import { SetDialog } from '../dialogs/SetDialog';
import { useStore } from '../store';
import type { BinDef, GroupDef, Hierarchy, SetDef } from '../types';

export function FieldDialogs(props: {
  kind: 'alias' | 'group' | 'set' | 'bin' | 'hierarchy';
  datasource: string;
  field: string;
  /** A second level to prefill (dimension dropped onto another). */
  extraLevel?: string;
  onClose: () => void;
}) {
  const { kind, datasource, field, extraLevel, onClose } = props;
  const { workbook, activeTab, fields } = useStore.getState();
  const sheet = workbook.sheets[activeTab];
  const datasourceSpec = workbook.datasources.find(
    (item) => item.id === datasource,
  );
  const [members, setMembers] = useState<string[]>([]);
  const [range, setRange] = useState<{
    min: number | null;
    max: number | null;
  }>({ min: null, max: null });
  const [loading, setLoading] = useState(kind !== 'hierarchy');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (kind === 'hierarchy') return;
    let active = true;
    setLoading(true);
    setError(null);

    fetchFilterValues(
      workbook,
      sheet,
      { field, agg: 'NONE', discrete: true },
      'database',
    )
      .then((result) => {
        if (!active) return;
        if (kind === 'bin') {
          const numbers = result.values.filter(
            (value): value is number =>
              typeof value === 'number' && Number.isFinite(value),
          );
          setRange({
            min: numbers.length ? Math.min(...numbers) : null,
            max: numbers.length ? Math.max(...numbers) : null,
          });
        } else {
          setMembers(memberStrings(result.values, result.hasNull));
        }
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [field, kind, sheet, workbook]);

  if (kind === 'hierarchy') {
    const dimensions = (fields[datasource] ?? [])
      .filter((item) => item.role === 'dimension')
      .map((item) => item.name);
    return (
      <HierarchyDialog
        dimensions={dimensions}
        seedField={field}
        seedLevels={extraLevel ? [field, extraLevel] : undefined}
        onSave={(hierarchy: Hierarchy) => {
          useStore.getState().upsertHierarchy(datasource, hierarchy);
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  if (loading) {
    return <div data-testid="field-dialog-loading">Loading…</div>;
  }
  if (error !== null) {
    return (
      <div className="td-error" data-testid="field-dialog-error" role="alert">
        {error}
      </div>
    );
  }

  if (kind === 'alias') {
    const aliases = datasourceSpec?.fields?.[field]?.aliases ?? {};
    return (
      <AliasDialog
        field={field}
        members={members}
        aliases={aliases}
        onSave={(next: Record<string, string>) => {
          const actions = useStore.getState();
          const changed = new Set([
            ...Object.keys(aliases),
            ...Object.keys(next),
          ]);
          changed.forEach((member) => {
            if (next[member] !== aliases[member]) {
              actions.setAlias(
                datasource,
                field,
                member,
                next[member] ?? null,
              );
            }
          });
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  if (kind === 'group') {
    const initial = datasourceSpec?.groups?.find(
      (group) => group.field === field,
    );
    return (
      <GroupDialog
        field={field}
        members={members}
        initial={initial}
        onSave={(group: GroupDef) => {
          useStore
            .getState()
            .upsertGroup(datasource, group, initial?.name);
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  if (kind === 'set') {
    const initial = datasourceSpec?.sets?.find((set) => set.field === field);
    return (
      <SetDialog
        field={field}
        members={members}
        initial={initial}
        measures={(fields[datasource] ?? []).filter((item) => item.role === 'measure').map((item) => item.name)}
        onSave={(set: SetDef) => {
          useStore.getState().upsertSet(datasource, set, initial?.name);
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  const initial = datasourceSpec?.bins?.find((bin) => bin.field === field);
  return (
    <BinDialog
      field={field}
      min={range.min}
      max={range.max}
      parameters={workbook.parameters}
      initial={initial}
      onSave={(bin: BinDef) => {
        useStore.getState().upsertBin(datasource, bin, initial?.name);
        onClose();
      }}
      onClose={onClose}
    />
  );
}
