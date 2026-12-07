// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import { ParameterControl } from '../calc/ParameterDialog';
import { useStore } from '../store';
import { TextFormatDialog, fontStyle } from '../dialogs/TextFormatDialog';

/** Parameter control cards shown on the sheet (Tableau's Show Parameter Control). */
export function ParameterCards() {
  const sheet = useStore((state) => state.workbook.sheets[state.activeTab]);
  const parameters = useStore((state) => state.workbook.parameters);
  const replaceSheet = useStore((state) => state.replaceSheet);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [formatFor, setFormatFor] = useState<string | null>(null);

  const shown = (sheet?.shownParameters ?? [])
    .map((name) => parameters.find((p) => p.name === name))
    .filter((p): p is NonNullable<typeof p> => p !== undefined);
  if (!sheet || shown.length === 0) return null;

  const hide = (name: string) => {
    replaceSheet({ ...sheet, shownParameters: (sheet.shownParameters ?? []).filter((n) => n !== name) });
    setMenuFor(null);
  };

  return (
    <div className="parameter-cards" data-testid="parameter-cards">
      {formatFor && (
        <TextFormatDialog
          heading="Format Parameter Card"
          value={sheet.parameterFormat?.[formatFor] ?? {}}
          defaultTitle={formatFor}
          onSave={(value) => {
            const next = { ...(sheet.parameterFormat ?? {}) };
            if (Object.keys(value).length) next[formatFor] = value;
            else delete next[formatFor];
            replaceSheet({ ...sheet, parameterFormat: Object.keys(next).length ? next : undefined });
            setFormatFor(null);
          }}
          onClose={() => setFormatFor(null)}
        />
      )}
      {shown.map((parameter) => (
        <section key={parameter.name} className="parameter-card" data-testid={`param-card-${parameter.name}`} style={{ border: '1px solid #d4d4d4', background: '#fff', padding: 8, marginBottom: 8, position: 'relative', ...fontStyle(sheet.parameterFormat?.[parameter.name]?.labelFont) }}>
          <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, fontSize: 12 }}>
            <span data-testid="param-card-title" style={fontStyle(sheet.parameterFormat?.[parameter.name]?.titleFont)}>{sheet.parameterFormat?.[parameter.name]?.title || parameter.name}</span>
            <button type="button" aria-label="Parameter card menu" data-testid={`param-card-menu-${parameter.name}`} style={{ border: 0, background: 'transparent', cursor: 'pointer' }}
              onClick={() => setMenuFor(menuFor === parameter.name ? null : parameter.name)}>
              ▾
            </button>
          </header>
          {menuFor === parameter.name && (
            <div role="menu" style={{ position: 'absolute', right: 6, top: 28, zIndex: 20, background: '#fff', border: '1px solid #c8c8c8', boxShadow: '0 2px 8px rgba(0,0,0,.2)' }}>
              <button type="button" role="menuitem" style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 0, background: 'transparent' }}
                onClick={() => {
                  setMenuFor(null);
                  window.dispatchEvent(new CustomEvent('chartlane:edit-parameter', { detail: { name: parameter.name } }));
                }}>
                Edit Parameter…
              </button>
              <button type="button" role="menuitem" data-testid={`param-card-format-${parameter.name}`} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 0, background: 'transparent' }}
                onClick={() => { setMenuFor(null); setFormatFor(parameter.name); }}>
                Format…
              </button>
              <button type="button" role="menuitem" data-testid={`param-card-hide-${parameter.name}`} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 0, background: 'transparent' }}
                onClick={() => hide(parameter.name)}>
                Hide Card
              </button>
            </div>
          )}
          <ParameterControl parameter={parameter} />
        </section>
      ))}
    </div>
  );
}
