import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ENGLISH_FUNCTIONS_CATALOG,
  type FormulaFunctionDoc,
} from "../data/functionsCatalog.ts";

export interface FormulaTokenMatch {
  prefix: string;
  startIdx: number;
  endIdx: number;
  items: FormulaFunctionDoc[];
}

export function getFormulaAutocompleteMatch(
  draft: string,
  cursorPos: number
): FormulaTokenMatch | null {
  if (!draft.startsWith("=")) return null;
  const pos = Math.max(0, Math.min(cursorPos, draft.length));
  const before = draft.slice(0, pos);

  // Skip if cursor is inside a string literal
  let quoteCount = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === '"') quoteCount++;
  }
  if (quoteCount % 2 === 1) return null;

  const m = /^(.*(?:=|[,(+\-*/^&<>;:\s]))([A-Za-z][A-Za-z0-9_]*)$/.exec(before);
  if (!m) return null;

  const prefix = m[2];
  const upper = prefix.toUpperCase();
  const items = ENGLISH_FUNCTIONS_CATALOG.filter((fn) =>
    fn.name.startsWith(upper)
  ).slice(0, 8);
  if (items.length === 0) return null;

  return {
    prefix,
    startIdx: m[1].length,
    endIdx: pos,
    items,
  };
}

export interface FormulaAutocompleteProps {
  items: FormulaFunctionDoc[];
  selectedIndex: number;
  anchorRect: { left: number; top: number; height: number } | null;
  onSelectIndex: (idx: number) => void;
  onPick: (fnName: string) => void;
}

export function FormulaAutocomplete({
  items,
  selectedIndex,
  anchorRect,
  onSelectIndex,
  onPick,
}: FormulaAutocompleteProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const clampedItems = useMemo(() => items, [items]);

  useLayoutEffect(() => {
    if (!anchorRect || clampedItems.length === 0) return;
    const menuW = 330;
    const estH = Math.min(248, clampedItems.length * 42 + 8);
    let left = anchorRect.left;
    let top = anchorRect.top + anchorRect.height + 2;
    if (left + menuW > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuW - 8);
    }
    if (top + estH > window.innerHeight - 8) {
      top = Math.max(8, anchorRect.top - estH - 2);
    }
    setCoords({ left, top });
  }, [anchorRect, clampedItems.length]);

  useEffect(() => {
    const activeEl = listRef.current?.children[selectedIndex] as HTMLElement | undefined;
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!anchorRect || clampedItems.length === 0) return null;

  return createPortal(
    <div
      ref={listRef}
      className="veltro-formula-autocomplete"
      style={{ left: coords.left, top: coords.top }}
      role="listbox"
      aria-label="Formül Önerileri"
    >
      {clampedItems.map((fn, idx) => {
        const isSelected = idx === selectedIndex;
        return (
          <button
            key={fn.name}
            type="button"
            role="option"
            aria-selected={isSelected}
            className={`veltro-formula-ac-item ${isSelected ? "is-selected" : ""}`}
            onMouseEnter={() => onSelectIndex(idx)}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onPick(fn.name);
            }}
          >
            <div className="veltro-formula-ac-head">
              <span className="veltro-formula-ac-name">{fn.name}</span>
              <span className="veltro-formula-ac-syntax">{fn.syntax}</span>
            </div>
            <div className="veltro-formula-ac-desc">{fn.description}</div>
          </button>
        );
      })}
    </div>,
    document.body
  );
}
