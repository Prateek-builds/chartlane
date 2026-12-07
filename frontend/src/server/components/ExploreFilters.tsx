// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useState } from 'react';
import { serverApi } from '../serverApi';
import type { TagCount } from '../types';
import '../styles/exploreFilters.css';

export interface ExploreFiltersProps {
  type: 'workbook' | 'datasource' | 'all';
  selectedTags: string[];
  certifiedOnly: boolean;
  onChange(next: { tags: string[]; certifiedOnly: boolean }): void;
}

type TagType = 'workbook' | 'datasource';
type TagsLoader = (type: TagType) => Promise<TagCount[]>;

export function ExploreFilters({
  type,
  selectedTags,
  certifiedOnly,
  onChange,
}: ExploreFiltersProps) {
  const [tagCounts, setTagCounts] = useState<TagCount[]>([]);

  useEffect(() => {
    let cancelled = false;
    setTagCounts([]);

    const loadTags = async () => {
      const loader = (serverApi as unknown as { tags?: TagsLoader }).tags;
      if (typeof loader !== 'function') {
        return;
      }

      try {
        const result = await loader.call(
          serverApi,
          type === 'all' ? 'workbook' : type,
        );
        if (cancelled) {
          return;
        }

        const rows = Array.isArray(result) ? [...result] : [];
        rows.sort((a, b) => b.count - a.count);
        setTagCounts(rows.slice(0, 12));
      } catch {
        if (!cancelled) {
          setTagCounts([]);
        }
      }
    };

    void loadTags();

    return () => {
      cancelled = true;
    };
  }, [type]);

  const filtersActive = selectedTags.length > 0 || certifiedOnly;

  return (
    <div className="srv-explore-filters" data-testid="explore-filters">
      {tagCounts.length > 0 && (
        <div
          className="srv-filter-tags"
          data-testid="filter-tags"
          role="group"
          aria-label="Filter by tag"
        >
          {tagCounts.map(({ tag, count }) => {
            const selected = selectedTags.includes(tag);

            return (
              <button
                key={tag}
                type="button"
                className={`srv-filter-chip${
                  selected ? ' srv-filter-chip-selected' : ''
                }`}
                data-testid={`filter-tag-${tag}`}
                aria-pressed={selected}
                onClick={() => {
                  const tags = selected
                    ? selectedTags.filter((selectedTag) => selectedTag !== tag)
                    : [...selectedTags, tag];
                  onChange({ tags, certifiedOnly });
                }}
              >
                {tag} ({count})
              </button>
            );
          })}
        </div>
      )}

      {type === 'datasource' && (
        <label className="srv-filter-certified">
          <input
            type="checkbox"
            data-testid="filter-certified"
            checked={certifiedOnly}
            onChange={(event) =>
              onChange({
                tags: [...selectedTags],
                certifiedOnly: event.target.checked,
              })
            }
          />
          <span>Certified only</span>
        </label>
      )}

      {filtersActive && (
        <button
          type="button"
          className="srv-filter-clear"
          data-testid="filter-clear"
          onClick={() => onChange({ tags: [], certifiedOnly: false })}
        >
          Clear filters
        </button>
      )}
    </div>
  );
}

export default ExploreFilters;
