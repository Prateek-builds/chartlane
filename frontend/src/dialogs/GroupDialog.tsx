// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import type { GroupDef } from '../types';
import './dialogs.css';

export function GroupDialog(props: {
  field: string;
  members: string[];
  initial?: GroupDef;
  onSave: (g: GroupDef) => void;
  onClose: () => void;
}) {
  const { field, members, initial, onSave, onClose } = props;
  const [name, setName] = useState(initial?.name ?? `${field} (group)`);
  const [groups, setGroups] = useState<Record<string, string[]>>(() => {
    const copy: Record<string, string[]> = {};
    Object.entries(initial?.members ?? {}).forEach(([group, values]) => {
      copy[group] = [...values];
    });
    return copy;
  });
  const [includeOther, setIncludeOther] = useState(
    initial?.includeOther ?? false,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [prompting, setPrompting] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const selectMember = (member: string, additive: boolean) => {
    setSelected((current) => {
      if (!additive) return [member];
      return current.includes(member)
        ? current.filter((value) => value !== member)
        : [...current, member];
    });
  };

  const beginGroup = () => {
    if (!selected.length) return;
    setDraft(selected.join(', '));
    setPrompting(true);
  };

  const makeGroup = () => {
    const groupName = draft.trim();
    if (!groupName || !selected.length) return;

    setGroups((current) => {
      const next: Record<string, string[]> = {};
      Object.entries(current).forEach(([group, values]) => {
        const remaining = values.filter((value) => !selected.includes(value));
        if (remaining.length) next[group] = remaining;
      });

      const combined = [...(next[groupName] ?? [])];
      selected.forEach((member) => {
        if (!combined.includes(member)) combined.push(member);
      });
      next[groupName] = combined;
      return next;
    });

    setSelected([]);
    setSelectedGroup(groupName);
    setPrompting(false);
  };

  const ungroup = () => {
    if (!selectedGroup) return;
    setGroups((current) => {
      const next = { ...current };
      delete next[selectedGroup];
      return next;
    });
    setSelectedGroup(null);
  };

  const save = () => {
    const savedMembers: Record<string, string[]> = {};
    Object.entries(groups).forEach(([group, values]) => {
      savedMembers[group] = [...values];
    });
    onSave({
      name: name.trim(),
      field,
      members: savedMembers,
      includeOther,
    });
  };

  return (
    <div className="td-overlay">
      <div
        className="td-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-dialog-title"
      >
        <div className="td-head">
          <span id="group-dialog-title">Create Group [{field}]</span>
          <button
            type="button"
            className="td-btn"
            data-testid="group-close"
            aria-label="Close"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="td-body">
          <label className="td-label" htmlFor="group-dialog-name">
            Name
          </label>
          <input
            id="group-dialog-name"
            className="td-input"
            data-testid="group-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />

          <div className="td-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="td-label">Members</div>
              <div className="td-list">
                {members.map((member) => (
                  <button
                    type="button"
                    key={member}
                    className={`td-item${
                      selected.includes(member) ? ' td-item-selected' : ''
                    }`}
                    data-testid={`group-member-${member}`}
                    aria-pressed={selected.includes(member)}
                    onClick={(event) =>
                      selectMember(member, event.ctrlKey || event.metaKey)
                    }
                  >
                    {member}
                  </button>
                ))}
                {!members.length && (
                  <div className="td-item td-muted">No members</div>
                )}
              </div>
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="td-label">Groups</div>
              <div className="td-list">
                {Object.entries(groups).map(([group, values]) => (
                  <button
                    type="button"
                    key={group}
                    className={`td-item${
                      selectedGroup === group ? ' td-item-selected' : ''
                    }`}
                    data-testid={`group-${group}`}
                    aria-pressed={selectedGroup === group}
                    onClick={() => setSelectedGroup(group)}
                  >
                    <strong>{group}</strong>
                    <div className="td-muted">{values.join(', ')}</div>
                  </button>
                ))}
                {!Object.keys(groups).length && (
                  <div className="td-item td-muted">No groups</div>
                )}
              </div>
            </div>
          </div>

          <div className="td-row">
            <button
              type="button"
              className="td-btn"
              data-testid="group-make"
              disabled={!selected.length || prompting}
              onClick={beginGroup}
            >
              Group
            </button>
            <button
              type="button"
              className="td-btn"
              data-testid="group-ungroup"
              disabled={!selectedGroup || prompting}
              onClick={ungroup}
            >
              Ungroup
            </button>
          </div>

          {prompting && (
            <form
              className="td-row"
              onSubmit={(event) => {
                event.preventDefault();
                makeGroup();
              }}
            >
              <input
                className="td-input"
                data-testid="group-new-name"
                aria-label="New group name"
                value={draft}
                autoFocus
                onChange={(event) => setDraft(event.target.value)}
              />
              <button
                type="submit"
                className="td-btn td-btn-primary"
                data-testid="group-confirm"
                disabled={!draft.trim() || !selected.length}
              >
                OK
              </button>
              <button
                type="button"
                className="td-btn"
                data-testid="group-prompt-cancel"
                onClick={() => setPrompting(false)}
              >
                Cancel
              </button>
            </form>
          )}

          <label className="td-label td-row">
            <input
              type="checkbox"
              data-testid="group-include-other"
              checked={includeOther}
              onChange={(event) => setIncludeOther(event.target.checked)}
            />
            <span>Include Other</span>
          </label>
        </div>

        <div className="td-foot">
          <button
            type="button"
            className="td-btn"
            data-testid="group-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="td-btn td-btn-primary"
            data-testid="group-save"
            disabled={!name.trim()}
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
