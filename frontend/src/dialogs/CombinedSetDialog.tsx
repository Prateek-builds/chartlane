// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { useStore } from '../store';
import type { SetDef } from '../types';
import './dialogs.css';

type Op = NonNullable<SetDef['combine']>['op'];
const OPS: { id: Op; label: string; hint: string }[] = [
  { id: 'union', label: 'All members in both sets', hint: 'Union' },
  { id: 'intersect', label: 'Shared members in both sets', hint: 'Intersection' },
  { id: 'except', label: 'Members in the first set but not the others', hint: 'Difference' },
];

/**
 * Edit a combined-field set (tuples of several dimensions) or create / edit a
 * combined set (union, intersection or difference of other sets).
 */
export function CombinedSetDialog({
  datasource,
  edit,
  seed,
  onClose,
}: {
  datasource: string;
  /** Name of the set being edited. */
  edit?: string;
  /** A set to start a new combined set from. */
  seed?: string;
  onClose: () => void;
}) {
  const sets = useStore((state) => state.workbook.datasources.find((item) => item.id === datasource)?.sets ?? []);
  const upsertSet = useStore((state) => state.upsertSet);
  const initial = edit ? sets.find((item) => item.name === edit) : undefined;
  const combine = initial?.combine;
  const isCombine = Boolean(combine) || (!initial && Boolean(seed));
  const tuples = initial?.tuples ?? [];

  const [name, setName] = useState(initial?.name ?? `${seed ?? 'Combined'} (combined)`);
  const [exclude, setExclude] = useState(Boolean(initial?.exclude));
  const [kept, setKept] = useState<boolean[]>(() => tuples.map(() => true));
  const [op, setOp] = useState<Op>(combine?.op ?? 'union');
  const [chosen, setChosen] = useState<string[]>(combine?.sets ?? (seed ? [seed] : []));

  // A combined set may only use sets listed before it.
  const candidates = sets.filter((item) => item.name !== initial?.name && (!initial || sets.indexOf(item) < sets.indexOf(initial)));
  const taken = sets.filter((item) => item.name !== initial?.name).map((item) => item.name.toLowerCase());
  const nameOk = name.trim() !== '' && !taken.includes(name.trim().toLowerCase());
  const canSave = nameOk && (isCombine ? chosen.length >= 2 : kept.some(Boolean) || exclude);

  const save = () => {
    const trimmed = name.trim();
    if (isCombine) {
      // Keep the chosen order: the first set is the one the others are taken from (difference).
      upsertSet(datasource, { name: trimmed, combine: { op, sets: chosen } }, initial?.name);
    } else if (initial) {
      upsertSet(
        datasource,
        { ...initial, name: trimmed, exclude, tuples: tuples.filter((_, index) => kept[index] ?? true) },
        initial.name,
      );
    }
    onClose();
  };

  return (
    <div className="td-overlay" data-testid="combined-set-overlay">
      <div className="td-dialog" role="dialog" aria-modal="true" aria-label={isCombine ? 'Create Set' : 'Edit Set'} style={{ maxWidth: 520 }}>
        <div className="td-head"><h2>{isCombine ? 'Create Set' : `Edit Set [${(initial?.fields ?? []).join(', ')}]`}</h2></div>
        <div className="td-body" style={{ maxHeight: 360, overflow: 'auto' }}>
          <label>
            Name{' '}
            <input data-testid="combined-set-name" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          {isCombine ? (
            <>
              <fieldset style={{ margin: '8px 0' }}>
                <legend>Combine</legend>
                {OPS.map((item) => (
                  <label key={item.id} style={{ display: 'block' }}>
                    <input type="radio" name="combine-op" data-testid={`combine-op-${item.id}`} checked={op === item.id} onChange={() => setOp(item.id)} /> {item.label}
                  </label>
                ))}
              </fieldset>
              <div>Sets (the first one is the base for a difference)</div>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {candidates.map((item) => (
                  <li key={item.name}>
                    <label>
                      <input
                        type="checkbox"
                        data-testid={`combine-set-${item.name}`}
                        checked={chosen.includes(item.name)}
                        onChange={() => setChosen((current) => (current.includes(item.name) ? current.filter((n) => n !== item.name) : [...current, item.name]))}
                      />{' '}
                      {item.name}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <div role="radiogroup" aria-label="Mode" style={{ display: 'flex', gap: 16, margin: '8px 0' }}>
                <label><input type="radio" name="set-mode" data-testid="tupleset-in" checked={!exclude} onChange={() => setExclude(false)} /> In the combinations</label>
                <label><input type="radio" name="set-mode" data-testid="tupleset-out" checked={exclude} onChange={() => setExclude(true)} /> Out of the combinations</label>
              </div>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {tuples.map((tuple, index) => (
                  <li key={index}>
                    <label>
                      <input
                        type="checkbox"
                        data-testid={`tupleset-item-${index}`}
                        checked={kept[index] ?? true}
                        onChange={() => setKept((current) => current.map((value, at) => (at === index ? !value : value)))}
                      />{' '}
                      {tuple.map((value) => (value === null ? 'Null' : String(value))).join(', ')}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="td-foot">
          <button type="button" className="td-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="td-btn td-btn-primary" data-testid="combined-set-ok" disabled={!canSave} onClick={save}>OK</button>
        </div>
      </div>
    </div>
  );
}
