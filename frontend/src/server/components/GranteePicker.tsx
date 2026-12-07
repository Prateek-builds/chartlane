// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useState } from 'react';
import { User, Users } from 'lucide-react';
import { serverApi } from '../serverApi';
import type { GroupRow, UserRow } from '../types';
import '../styles/dialogs.css';

type GranteeType = 'user' | 'group';

interface ExistingGrantee {
  granteeType: GranteeType;
  granteeId: number;
}

interface NewGrantee extends ExistingGrantee {
  granteeName: string;
}

export interface GranteePickerProps {
  existing: ExistingGrantee[];
  onAdd(grantee: NewGrantee): void;
}

export function GranteePicker({ existing, onAdd }: GranteePickerProps) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NewGrantee[]>([]);

  useEffect(() => {
    const search = query.trim();
    let cancelled = false;

    setResults([]);

    if (!search) {
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(() => {
      const searchGrantees = async (): Promise<void> => {
        const [users, groups] = await Promise.all([
          serverApi.users({ search }).catch((): UserRow[] => []),
          serverApi.groups().catch((): GroupRow[] => []),
        ]);

        if (cancelled) {
          return;
        }

        const normalizedSearch = search.toLowerCase();
        const nextResults: NewGrantee[] = [
          ...users.map((user) => ({
            granteeType: 'user' as const,
            granteeId: user.id,
            granteeName: user.displayName || user.username,
          })),
          ...groups
            .filter((group) =>
              group.name.toLowerCase().includes(normalizedSearch),
            )
            .map((group) => ({
              granteeType: 'group' as const,
              granteeId: group.id,
              granteeName: group.name,
            })),
        ];

        setResults(nextResults);
      };

      void searchGrantees();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const visibleResults = results
    .filter(
      (result) =>
        !existing.some(
          (grantee) =>
            grantee.granteeType === result.granteeType &&
            grantee.granteeId === result.granteeId,
        ),
    )
    .slice(0, 8);

  const handleAdd = (grantee: NewGrantee): void => {
    setQuery('');
    setResults([]);
    onAdd(grantee);
  };

  return (
    <div className="srv-grantee-picker">
      <label className="srv-grantee-picker-label" htmlFor={inputId}>
        Add user or group
      </label>
      <input
        id={inputId}
        data-testid="perm-add-grantee"
        className="srv-grantee-picker-input"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search users and groups"
        autoComplete="off"
      />

      {visibleResults.length > 0 && (
        <div className="srv-grantee-picker-results">
          {visibleResults.map((grantee) => (
            <button
              key={`${grantee.granteeType}-${grantee.granteeId}`}
              type="button"
              className="srv-grantee-picker-result"
              onClick={() => handleAdd(grantee)}
            >
              {grantee.granteeType === 'user' ? (
                <User
                  className="srv-grantee-picker-result-icon"
                  size={16}
                  aria-hidden="true"
                />
              ) : (
                <Users
                  className="srv-grantee-picker-result-icon"
                  size={16}
                  aria-hidden="true"
                />
              )}
              <span className="srv-grantee-picker-result-name">
                {grantee.granteeName}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
