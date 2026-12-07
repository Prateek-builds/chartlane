// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Search, Trash2, X } from 'lucide-react';
import { listFunctions, validateCalc } from '../api';
import { highlightFormula } from './highlight';
import { endDrag, getDragging } from '../dnd';
import { useStore } from '../store';
import type { Calc, CalcValidation, FunctionInfo } from '../types';
import './CalcEditor.css';

export interface CalcEditorProps {
  open: boolean;
  datasource: string;
  initial?: Calc;
  onClose: () => void;
}

interface IdentifierContext {
  start: number;
  end: number;
  prefix: string;
}

interface CalcSuggestion {
  key: string;
  label: string;
  insertion: string;
  functionInfo?: FunctionInfo;
}

interface ErrorSnippet {
  before: string;
  text: string;
  after: string;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function isIdentifierStart(character: string | undefined): boolean {
  return character !== undefined && /[A-Za-z_]/.test(character);
}

function isIdentifierCharacter(character: string | undefined): boolean {
  return character !== undefined && /[A-Za-z0-9_]/.test(character);
}

function isInsideString(text: string, end: number): boolean {
  let quote: string | null = null;

  for (let index = 0; index < end; index += 1) {
    const character = text[index];
    if (quote) {
      if (character === '\\') {
        index += 1;
      } else if (character === quote) {
        if (text[index + 1] === quote) index += 1;
        else quote = null;
      }
    } else if (character === "'" || character === '"') {
      quote = character;
    }
  }

  return quote !== null;
}

/**
 * Returns the identifier belonging to the innermost unclosed opening
 * parenthesis at the caret. Parentheses in strings and bracketed fields are
 * ignored, and an empty entry on the stack represents a plain parenthesis.
 */
function functionNameAtCaret(formula: string, caret: number): string | null {
  const limit = Math.max(0, Math.min(caret, formula.length));
  const stack: string[] = [];
  let quote: string | null = null;
  let insideBrackets = false;

  for (let index = 0; index < limit; index += 1) {
    const character = formula[index];

    if (quote) {
      if (character === '\\') {
        index += 1;
      } else if (character === quote) {
        if (formula[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }

    if (insideBrackets) {
      if (character === ']') insideBrackets = false;
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === '[') {
      insideBrackets = true;
      continue;
    }
    if (character === '(') {
      let identifierEnd = index - 1;
      while (identifierEnd >= 0 && /\s/.test(formula[identifierEnd])) {
        identifierEnd -= 1;
      }
      const end = identifierEnd + 1;
      while (
        identifierEnd >= 0 &&
        isIdentifierCharacter(formula[identifierEnd])
      ) {
        identifierEnd -= 1;
      }
      stack.push(formula.slice(identifierEnd + 1, end));
      continue;
    }
    if (character === ')' && stack.length > 0) {
      stack.pop();
    }
  }

  if (stack.length === 0) return null;
  return stack[stack.length - 1] || null;
}

function identifierAtCaret(
  formula: string,
  caret: number,
): IdentifierContext | null {
  const safeCaret = Math.max(0, Math.min(caret, formula.length));
  let tokenStart = safeCaret;

  while (
    tokenStart > 0 &&
    isIdentifierCharacter(formula[tokenStart - 1])
  ) {
    tokenStart -= 1;
  }

  const prefix = formula.slice(tokenStart, safeCaret);
  const letterCount = (prefix.match(/[A-Za-z]/g) ?? []).length;
  if (
    letterCount < 2 ||
    !isIdentifierStart(prefix[0]) ||
    isInsideString(formula, tokenStart)
  ) {
    return null;
  }

  let end = safeCaret;
  while (end < formula.length && isIdentifierCharacter(formula[end])) {
    end += 1;
  }

  const beforeToken = formula.slice(0, tokenStart);
  const openBracket = beforeToken.lastIndexOf('[');
  const closeBracket = beforeToken.lastIndexOf(']');
  const bracketed = openBracket > closeBracket;

  if (bracketed) {
    const closing = formula.indexOf(']', safeCaret);
    return {
      start: openBracket,
      end: closing === -1 ? end : closing + 1,
      prefix,
    };
  }

  return { start: tokenStart, end, prefix };
}

function errorSnippetAt(formula: string, pos: number): ErrorSnippet {
  const numericPosition = Number.isFinite(pos) ? Math.trunc(pos) : 0;
  const position = Math.max(
    0,
    Math.min(numericPosition, formula.length),
  );

  if (formula.length === 0 || position >= formula.length) {
    return {
      before: formula.slice(Math.max(0, position - 12), position),
      text: 'End of formula',
      after: '',
    };
  }

  let start = position;
  let end = position + 1;

  const openBracket = formula.lastIndexOf('[', position);
  if (openBracket !== -1) {
    const closeBracket = formula.indexOf(']', openBracket + 1);
    if (closeBracket !== -1 && position <= closeBracket) {
      start = openBracket;
      end = closeBracket + 1;
    }
  }

  if (
    start === position &&
    end === position + 1 &&
    isIdentifierCharacter(formula[position])
  ) {
    while (start > 0 && isIdentifierCharacter(formula[start - 1])) {
      start -= 1;
    }
    while (end < formula.length && isIdentifierCharacter(formula[end])) {
      end += 1;
    }
  }

  return {
    before: formula.slice(Math.max(0, start - 12), start),
    text: formula.slice(start, end),
    after: formula.slice(end, Math.min(formula.length, end + 12)),
  };
}

export function CalcEditor({
  open,
  datasource,
  initial,
  onClose,
}: CalcEditorProps) {
  const calcs = useStore((state) => state.workbook.calcs);
  const parameters = useStore((state) => state.workbook.parameters);
  const datasources = useStore((state) => state.workbook.datasources);
  const storeFields = useStore(
    (state) => (state as { fields?: unknown }).fields,
  );
  const addCalc = useStore((state) => state.addCalc);
  const updateCalc = useStore((state) => state.updateCalc);
  const deleteCalc = useStore((state) => state.deleteCalc);

  const initialName = initial?.name;
  const initialFormula = initial?.formula;
  const [name, setName] = useState(initialName ?? '');
  const [formula, setFormula] = useState(initialFormula ?? '');
  const [search, setSearch] = useState('');
  const [functions, setFunctions] = useState<FunctionInfo[]>([]);
  const [functionsLoading, setFunctionsLoading] = useState(open);
  const [functionsError, setFunctionsError] = useState<string | null>(null);
  const [activeFunction, setActiveFunction] = useState<FunctionInfo | null>(
    null,
  );
  const [result, setResult] = useState<CalcValidation | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [validating, setValidating] = useState(open);
  const [caretPosition, setCaretPosition] = useState<number | null>(null);
  const [helpSource, setHelpSource] = useState<'caret' | 'list'>('caret');
  const [suggestionActive, setSuggestionActive] = useState(false);
  const [suggestionIndex, setSuggestionIndex] = useState(0);

  const highlightRef = useRef<HTMLPreElement>(null);
  const formulaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCursor = useRef<number | null>(null);
  const autocompleteOpenRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setName(initialName ?? '');
    setFormula(initialFormula ?? '');
    setSearch('');
    setActiveFunction(null);
    setResult(null);
    setRequestError(null);
    setCaretPosition(null);
    setHelpSource('caret');
    setSuggestionActive(false);
    setSuggestionIndex(0);
  }, [open, datasource, initialName, initialFormula]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (autocompleteOpenRef.current) {
        event.preventDefault();
        autocompleteOpenRef.current = false;
        setSuggestionActive(false);
        setSuggestionIndex(0);
        return;
      }
      onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setFunctions([]);
    setFunctionsError(null);
    setFunctionsLoading(true);

    listFunctions()
      .then((items) => {
        if (cancelled) return;
        setFunctions(items);
        setActiveFunction(items[0] ?? null);
        setFunctionsLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFunctionsError(errorText(error, 'Unable to load functions.'));
        setFunctionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setResult(null);
    setRequestError(null);
    setValidating(true);

    const timer = window.setTimeout(async () => {
      try {
        const next = await validateCalc({
          datasource,
          formula,
          calcs,
          parameters,
        });
        if (!cancelled) {
          setResult(next);
          setValidating(false);
        }
      } catch (error: unknown) {
        if (!cancelled) {
          setResult(null);
          setRequestError(
            errorText(error, 'Unable to validate the calculation.'),
          );
          setValidating(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, datasource, formula, calcs, parameters]);

  useEffect(() => {
    const position = pendingCursor.current;
    if (position === null) return;
    pendingCursor.current = null;
    const textarea = formulaRef.current;
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(position, position);
      setCaretPosition(position);
    }
  }, [formula]);

  const groupedFunctions = useMemo(() => {
    const query = search.trim().toLowerCase();
    const groups = new Map<string, FunctionInfo[]>();

    for (const fn of functions) {
      const matches =
        !query ||
        [fn.name, fn.category, fn.syntax, fn.description].some((value) =>
          value.toLowerCase().includes(query),
        );
      if (!matches) continue;
      const group = groups.get(fn.category);
      if (group) group.push(fn);
      else groups.set(fn.category, [fn]);
    }

    return Array.from(groups.entries());
  }, [functions, search]);

  const fieldAndCalcNames = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();

    const addName = (value: unknown) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const key = value.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      names.push(value);
    };

    const addFieldSource = (source: unknown) => {
      if (!source) return;
      if (typeof source === 'string') {
        addName(source);
        return;
      }
      if (Array.isArray(source)) {
        for (const item of source) {
          if (typeof item === 'string') addName(item);
          else if (item && typeof item === 'object') {
            addName((item as { name?: unknown }).name);
          }
        }
        return;
      }
      if (typeof source !== 'object') return;

      const record = source as Record<string, unknown>;
      if (typeof record.name === 'string') {
        addName(record.name);
        return;
      }
      if (record.fields !== undefined) {
        addFieldSource(record.fields);
        return;
      }

      for (const [key, value] of Object.entries(record)) {
        if (key === 'loading' || key === 'error') continue;
        if (
          value &&
          typeof value === 'object' &&
          typeof (value as { name?: unknown }).name === 'string'
        ) {
          addName((value as { name: string }).name);
        } else {
          addName(key);
        }
      }
    };

    let selectedFields = storeFields;
    if (
      storeFields &&
      !Array.isArray(storeFields) &&
      typeof storeFields === 'object'
    ) {
      const record = storeFields as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(record, datasource)) {
        selectedFields = record[datasource];
      } else if (
        record.fields === undefined &&
        Object.values(record).some((value) => Array.isArray(value))
      ) {
        selectedFields = null;
      }
    }
    addFieldSource(selectedFields);

    const metadata = datasources.find((item) => item.id === datasource)?.fields;
    if (metadata) {
      for (const fieldName of Object.keys(metadata)) addName(fieldName);
    }

    for (const calc of calcs) {
      if (calc.datasource === datasource) addName(calc.name);
    }

    return names;
  }, [storeFields, datasources, calcs, datasource]);

  const caretFunctionName = useMemo(
    () =>
      caretPosition === null
        ? null
        : functionNameAtCaret(formula, caretPosition),
    [formula, caretPosition],
  );

  const caretFunction = useMemo(() => {
    if (!caretFunctionName) return null;
    const query = caretFunctionName.toLowerCase();
    return (
      functions.find((fn) => fn.name.toLowerCase() === query) ?? null
    );
  }, [functions, caretFunctionName]);

  const identifierContext = useMemo(
    () =>
      caretPosition === null
        ? null
        : identifierAtCaret(formula, caretPosition),
    [formula, caretPosition],
  );

  const suggestionPrefix = identifierContext?.prefix ?? '';
  const suggestions = useMemo<CalcSuggestion[]>(() => {
    if (!identifierContext) return [];
    const query = suggestionPrefix.toLowerCase();
    const next: CalcSuggestion[] = [];
    const functionNames = new Set<string>();

    for (const fn of functions) {
      const key = fn.name.toLowerCase();
      if (functionNames.has(key) || !key.startsWith(query)) continue;
      functionNames.add(key);
      next.push({
        key: `function:${key}`,
        label: fn.name,
        insertion: `${fn.name}(`,
        functionInfo: fn,
      });
    }

    for (const fieldName of fieldAndCalcNames) {
      if (!fieldName.toLowerCase().startsWith(query)) continue;
      const label = `[${fieldName}]`;
      next.push({
        key: `field:${fieldName.toLowerCase()}`,
        label,
        insertion: label,
      });
    }

    return next.slice(0, 8);
  }, [functions, fieldAndCalcNames, identifierContext, suggestionPrefix]);

  const showSuggestions =
    open &&
    suggestionActive &&
    identifierContext !== null &&
    suggestions.length > 0;
  const activeSuggestionIndex =
    suggestions.length === 0
      ? 0
      : Math.min(suggestionIndex, suggestions.length - 1);
  const helpFunction =
    helpSource === 'list' && activeFunction
      ? activeFunction
      : caretFunction ?? activeFunction;

  autocompleteOpenRef.current = showSuggestions;

  if (!open) return null;

  let statusText = 'Validating…';
  if (!validating) {
    if (requestError) {
      statusText = requestError;
    } else if (result?.ok) {
      statusText = 'The calculation is valid.';
    } else if (result?.error) {
      const position =
        result.error.pos == null ? '' : ` at position ${result.error.pos}`;
      statusText = `${result.error.message}${position}`;
    } else if (result) {
      statusText = 'The calculation is invalid.';
    }
  }

  const statusKind =
    !validating && (requestError || (result && !result.ok))
      ? 'error'
      : !validating && result?.ok
        ? 'valid'
        : 'pending';

  const errorPosition =
    !validating &&
    result &&
    !result.ok &&
    result.error?.pos != null &&
    Number.isFinite(result.error.pos)
      ? result.error.pos
      : null;
  const errorSnippet =
    errorPosition === null ? null : errorSnippetAt(formula, errorPosition);

  const insertFunction = (fn: FunctionInfo) => {
    setActiveFunction(fn);
    setHelpSource('list');
    setSuggestionActive(false);
    const textarea = formulaRef.current;
    const start = textarea?.selectionStart ?? formula.length;
    const end = textarea?.selectionEnd ?? start;
    setFormula(formula.slice(0, start) + fn.syntax + formula.slice(end));
    pendingCursor.current = start + fn.syntax.length;
  };

  const acceptSuggestion = (suggestion: CalcSuggestion) => {
    if (!identifierContext) return;
    const nextFormula =
      formula.slice(0, identifierContext.start) +
      suggestion.insertion +
      formula.slice(identifierContext.end);
    const nextCaret = identifierContext.start + suggestion.insertion.length;

    if (suggestion.functionInfo) setActiveFunction(suggestion.functionInfo);
    setHelpSource('caret');
    setFormula(nextFormula);
    setCaretPosition(nextCaret);
    setSuggestionActive(false);
    setSuggestionIndex(0);
    autocompleteOpenRef.current = false;
    pendingCursor.current = nextCaret;
  };

  const handleFormulaKeyDown = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (!showSuggestions) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setSuggestionIndex((current) => {
        const base = Math.min(Math.max(current, 0), suggestions.length - 1);
        return (
          (base + direction + suggestions.length) % suggestions.length
        );
      });
      return;
    }

    if (event.key === 'Tab' || event.key === 'Enter') {
      event.preventDefault();
      const suggestion = suggestions[activeSuggestionIndex];
      if (suggestion) acceptSuggestion(suggestion);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      autocompleteOpenRef.current = false;
      setSuggestionActive(false);
      setSuggestionIndex(0);
    }
  };

  // a prefilled calculation that is not in the workbook yet (e.g. from the data source grid) is a new one
  const editing = !!initial && calcs.some((c) => c.datasource === datasource && c.name === initial.name);

  const handleOk = () => {
    if (!name.trim() || validating || !result?.ok) return;
    const calc: Calc = { datasource, name: name.trim(), formula };
    if (
      initial &&
      calcs.some(
        (c) => c.datasource === datasource && c.name === initial.name,
      )
    ) {
      updateCalc(datasource, initial.name, calc);
    } else {
      addCalc(calc);
    }
    onClose();
  };

  const handleDelete = () => {
    if (!initial) return;
    deleteCalc(datasource, initial.name);
    onClose();
  };

  return (
    <div
      className="calc-editor-backdrop"
    >
      <div
        className="calc-editor-dialog"
        role="dialog"
        aria-modal="false"
        aria-labelledby="calc-editor-title"
      >
        <header className="calc-editor-header">
          <h2 id="calc-editor-title">
            {editing ? 'Edit calculation' : 'Create calculation'}
          </h2>
          <button
            type="button"
            className="calc-icon-button"
            aria-label="Close calculation editor"
            onClick={() => onClose()}
          >
            <X size={16} />
          </button>
        </header>

        <div className="calc-editor-body">
          <main className="calc-editor-main">
            <label className="calc-field" htmlFor="calc-name-input">
              <span>Name</span>
              <input
                id="calc-name-input"
                data-testid="calc-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
                autoComplete="off"
                spellCheck={false}
              />
            </label>

            <label className="calc-field" htmlFor="calc-formula-input">
              <span>Formula</span>
              <div className="calc-formula-wrap">
              <pre className="calc-formula-hl" data-testid="calc-formula-hl" aria-hidden="true" ref={highlightRef}>{highlightFormula(formula)}</pre>
              <textarea
                onScroll={(event) => {
                  if (highlightRef.current) highlightRef.current.scrollTop = event.currentTarget.scrollTop;
                }}
                id="calc-formula-input"
                ref={formulaRef}
                data-testid="calc-formula"
                className="calc-formula-input"
                value={formula}
                onChange={(event) => {
                  const target = event.currentTarget;
                  setFormula(target.value);
                  setCaretPosition(target.selectionStart);
                  setSuggestionActive(true);
                  setSuggestionIndex(0);
                  setHelpSource('caret');
                }}
                onDragOver={(event) => {
                  if (getDragging()?.kind === 'field') event.preventDefault();
                }}
                onDrop={(event) => {
                  // A field dragged in from the data pane is written as [Field] at the caret.
                  const drag = getDragging();
                  if (drag?.kind !== 'field') return;
                  event.preventDefault();
                  endDrag();
                  const target = event.currentTarget;
                  const at = target.selectionStart ?? formula.length;
                  const names = (drag.fields?.length ? drag.fields : [drag.field]).map((f) => `[${f.name}]`).join(', ');
                  const next = formula.slice(0, at) + names + formula.slice(target.selectionEnd ?? at);
                  setFormula(next);
                  setCaretPosition(at + names.length);
                }}
                onKeyDown={handleFormulaKeyDown}
                onKeyUp={(event) => {
                  setCaretPosition(event.currentTarget.selectionStart);
                  setHelpSource('caret');
                }}
                onFocus={(event) => {
                  setCaretPosition(event.currentTarget.selectionStart);
                }}
                onBlur={() => setSuggestionActive(false)}
                onClick={(event) => {
                  setCaretPosition(event.currentTarget.selectionStart);
                  setSuggestionActive(false);
                  setHelpSource('caret');
                }}
                onSelect={(event) => {
                  setCaretPosition(event.currentTarget.selectionStart);
                  setHelpSource('caret');
                }}
                rows={12}
                spellCheck={false}
                autoComplete="off"
                aria-autocomplete="list"
                aria-controls={
                  showSuggestions ? 'calc-suggest-list' : undefined
                }
                aria-activedescendant={
                  showSuggestions
                    ? `calc-suggest-option-${activeSuggestionIndex}`
                    : undefined
                }
              />
              </div>
            </label>

            {showSuggestions && (
              <div
                id="calc-suggest-list"
                data-testid="calc-suggest"
                className="calc-suggest"
                role="listbox"
                aria-label="Formula suggestions"
              >
                {suggestions.map((suggestion, index) => (
                  <button
                    type="button"
                    id={`calc-suggest-option-${index}`}
                    key={suggestion.key}
                    className={`calc-suggest-item${
                      index === activeSuggestionIndex ? ' active' : ''
                    }`}
                    role="option"
                    aria-selected={index === activeSuggestionIndex}
                    tabIndex={-1}
                    onMouseEnter={() => setSuggestionIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => acceptSuggestion(suggestion)}
                  >
                    {suggestion.label}
                  </button>
                ))}
              </div>
            )}

            <div
              data-testid="calc-fn-help"
              className="calc-fn-description calc-fn-help"
              aria-live="polite"
              aria-label="Function help"
            >
              {helpFunction ? (
                <>
                  <strong>{helpFunction.name}</strong>
                  <code>{helpFunction.syntax}</code>
                  <p>{helpFunction.description}</p>
                </>
              ) : (
                <p>Hover or select a function to see its description.</p>
              )}
            </div>

            <div
              data-testid="calc-status"
              className={`calc-status ${statusKind}`}
              aria-live="polite"
            >
              {statusText}
              {errorPosition !== null && errorSnippet && (
                <div className="calc-error-details">
                  <div>at character {errorPosition}</div>
                  <code className="calc-error-snippet">
                    {errorSnippet.before}
                    <mark data-testid="calc-error-pos">
                      {errorSnippet.text}
                    </mark>
                    {errorSnippet.after}
                  </code>
                </div>
              )}
            </div>
          </main>

          <aside className="calc-functions" aria-label="Functions">
            <label className="calc-search">
              <Search size={14} aria-hidden="true" />
              <input
                aria-label="Search functions"
                placeholder="Search functions"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>

            <div className="calc-fn-list">
              {functionsLoading ? (
                <p className="calc-fn-message">Loading functions…</p>
              ) : functionsError ? (
                <p className="calc-fn-message error">{functionsError}</p>
              ) : groupedFunctions.length === 0 ? (
                <p className="calc-fn-message">No functions found.</p>
              ) : (
                groupedFunctions.map(([category, items]) => (
                  <section className="calc-fn-group" key={category}>
                    <h3>{category}</h3>
                    {items.map((fn) => (
                      <button
                        type="button"
                        key={`${fn.category}:${fn.name}`}
                        data-testid={`fn-${fn.name}`}
                        className={`calc-fn-item${
                          activeFunction === fn ? ' active' : ''
                        }`}
                        onMouseEnter={() => {
                          setActiveFunction(fn);
                          setHelpSource('list');
                        }}
                        onFocus={() => {
                          setActiveFunction(fn);
                          setHelpSource('list');
                        }}
                        onClick={() => insertFunction(fn)}
                      >
                        <span>{fn.name}</span>
                        <code>{fn.syntax}</code>
                      </button>
                    ))}
                  </section>
                ))
              )}
            </div>
          </aside>
        </div>

        <footer className="calc-editor-footer">
          <div>
            {editing && (
              <button
                type="button"
                data-testid="calc-delete"
                className="calc-button danger"
                onClick={handleDelete}
              >
                <Trash2 size={14} />
                Delete
              </button>
            )}
          </div>
          <div className="calc-footer-actions">
            <button
              type="button"
              className="calc-button secondary"
              onClick={() => onClose()}
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="calc-ok"
              className="calc-button primary"
              disabled={!name.trim() || validating || !result?.ok}
              onClick={handleOk}
            >
              OK
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
