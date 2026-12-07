// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { fetchFilterValues, memberStrings } from '../authoringApi';
import { useStore } from '../store';

const NO_SETS: never[] = [];

/** Set control cards shown on the sheet (Tableau's Show Set): tick the members that are In the set. */
export function SetCards() {
  const sheet = useStore((state) => state.workbook.sheets[state.activeTab]);
  const setsOrNone = useStore((state) => state.workbook.datasources.find((item) => item.id === state.workbook.sheets[state.activeTab]?.datasource)?.sets);
  const sets = setsOrNone ?? NO_SETS;
  const replaceSheet = useStore((state) => state.replaceSheet);
  const upsertSet = useStore((state) => state.upsertSet);
  const [members, setMembers] = useState<Record<string, string[]>>({});

  const shown = (sheet?.shownSets ?? [])
    .map((name) => sets.find((item) => item.name === name))
    .filter((item): item is NonNullable<typeof item> => item !== undefined);

  const needed = shown
    .filter((item) => item.field && !item.condition && !item.top && members[item.name] === undefined)
    .map((item) => `${item.name}\u0001${item.field}`)
    .join('\u0002');
  useEffect(() => {
    if (!needed || !sheet) return;
    const state = useStore.getState();
    for (const entry of needed.split('\u0002')) {
      const [name, field] = entry.split('\u0001');
      fetchFilterValues(state.workbook, sheet, { field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }, 'database')
        .then((result) => setMembers((current) => ({ ...current, [name]: memberStrings(result.values, result.hasNull) })))
        .catch(() => setMembers((current) => ({ ...current, [name]: [] })));
    }
  }, [needed, sheet]);

  if (!sheet || shown.length === 0) return null;
  const datasource = sheet.datasource;

  return (
    <div className="set-cards" data-testid="set-cards">
      {shown.map((item) => {
        const inSet = new Set((item.members ?? []).map(String));
        const list = members[item.name] ?? [];
        return (
          <section key={item.name} className="set-card" data-testid={`set-card-${item.name}`} style={{ border: '1px solid #d4d4d4', background: '#fff', padding: 8, marginBottom: 8, fontSize: 12 }}>
            <header style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
              <span>{item.name}</span>
              <button
                type="button"
                aria-label={`Hide ${item.name}`}
                data-testid={`set-card-hide-${item.name}`}
                style={{ border: 0, background: 'transparent', cursor: 'pointer' }}
                onClick={() => replaceSheet({ ...sheet, shownSets: (sheet.shownSets ?? []).filter((n) => n !== item.name) })}
              >
                ×
              </button>
            </header>
            {item.field && !item.condition && !item.top ? (
              <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 0', maxHeight: 200, overflow: 'auto' }}>
                {list.map((member) => (
                  <li key={member}>
                    <label>
                      <input
                        type="checkbox"
                        data-testid={`set-card-member-${item.name}-${member}`}
                        checked={item.exclude ? !inSet.has(member) : inSet.has(member)}
                        onChange={() => {
                          const next = new Set(inSet);
                          // "exclude" sets hold the members that are Out
                          if (next.has(member)) next.delete(member);
                          else next.add(member);
                          upsertSet(datasource, { ...item, members: [...next] }, item.name);
                        }}
                      />{' '}
                      {member}
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <div style={{ marginTop: 4, color: '#555' }}>
                {item.fields ? `${item.tuples?.length ?? 0} combinations of ${item.fields.join(', ')}` : item.combine ? `${item.combine.op}: ${item.combine.sets.join(', ')}` : 'Set by condition'}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
