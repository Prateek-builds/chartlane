// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useUi } from '../uiStore';

/** The highlighter card: marks whose members do not contain the text fade. */
export function HighlighterCard() {
  const open = useUi((state) => state.highlighterOpen);
  const query = useUi((state) => state.highlightQuery);
  if (!open) return null;
  return (
    <section className="ws-card highlighter-card" data-testid="highlighter-card" aria-label="Highlighter">
      <div className="ws-card-title">
        <span>Highlighter</span>
        <button
          type="button"
          aria-label="Close highlighter"
          onClick={() => useUi.getState().setHighlighterOpen(false)}
          style={{ marginLeft: 'auto', border: 0, background: 'transparent', cursor: 'pointer' }}
        >
          ×
        </button>
      </div>
      <input
        type="search"
        data-testid="highlighter-input"
        aria-label="Search to highlight"
        placeholder="Search"
        value={query}
        autoFocus
        onChange={(event) => useUi.getState().setHighlightQuery(event.target.value)}
        style={{ width: '100%', boxSizing: 'border-box', height: 24, padding: '0 6px', border: '1px solid #d4d4d4', borderRadius: 2 }}
      />
    </section>
  );
}

export default HighlighterCard;
