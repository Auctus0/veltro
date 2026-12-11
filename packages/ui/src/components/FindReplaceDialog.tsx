import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export type FindReplaceMode = "find" | "replace";

export interface FindReplaceDialogProps {
  open: boolean;
  onClose: () => void;
  initialMode?: FindReplaceMode;
  query?: string;
  onQueryChange?: (query: string) => void;
  replaceText?: string;
  onReplaceTextChange?: (text: string) => void;
  matchCase?: boolean;
  onMatchCaseChange?: (matchCase: boolean) => void;
  matchInfo?: string;
  onFindNext: (query: string, matchCase: boolean) => void;
  onFindPrev?: (query: string, matchCase: boolean) => void;
  onReplace?: (query: string, replaceText: string, matchCase: boolean) => void;
  onReplaceAll?: (query: string, replaceText: string, matchCase: boolean) => void;
}

export function FindReplaceDialog({
  open,
  onClose,
  initialMode = "find",
  query: controlledQuery,
  onQueryChange,
  replaceText: controlledReplaceText,
  onReplaceTextChange,
  matchCase: controlledMatchCase,
  onMatchCaseChange,
  matchInfo,
  onFindNext,
  onFindPrev,
  onReplace,
  onReplaceAll,
}: FindReplaceDialogProps) {
  const [mode, setMode] = useState<FindReplaceMode>(initialMode);
  const [uncontrolledQuery, setUncontrolledQuery] = useState("");
  const [uncontrolledReplace, setUncontrolledReplace] = useState("");
  const [uncontrolledMatchCase, setUncontrolledMatchCase] = useState(false);

  const queryInputRef = useRef<HTMLInputElement>(null);

  const query = controlledQuery ?? uncontrolledQuery;
  const replaceText = controlledReplaceText ?? uncontrolledReplace;
  const matchCase = controlledMatchCase ?? uncontrolledMatchCase;

  const setQuery = (next: string) => {
    if (controlledQuery === undefined) setUncontrolledQuery(next);
    onQueryChange?.(next);
  };

  const setReplaceText = (next: string) => {
    if (controlledReplaceText === undefined) setUncontrolledReplace(next);
    onReplaceTextChange?.(next);
  };

  const setMatchCase = (next: boolean) => {
    if (controlledMatchCase === undefined) setUncontrolledMatchCase(next);
    onMatchCaseChange?.(next);
  };

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!open) return;
    queryInputRef.current?.focus();
    queryInputRef.current?.select();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const canReplace = Boolean(onReplace || onReplaceAll);

  return (
    <div className="veltro-find-dialog" role="dialog" aria-label="Bul ve Değiştir">
      <div className="veltro-find-header">
        <div className="veltro-find-tabs" role="tablist" aria-label="Bul ve Değiştir Sekmeleri">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "find"}
            className={`veltro-find-tab${mode === "find" ? " is-active" : ""}`}
            onClick={() => setMode("find")}
          >
            Bul
          </button>
          {canReplace ? (
            <button
              type="button"
              role="tab"
              aria-selected={mode === "replace"}
              className={`veltro-find-tab${mode === "replace" ? " is-active" : ""}`}
              onClick={() => setMode("replace")}
            >
              Değiştir
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className="veltro-modal-close"
          onClick={onClose}
          title="Kapat (Esc)"
          aria-label="Kapat"
        >
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>

      <div className="veltro-find-body">
        <div className="veltro-find-field">
          <label className="veltro-find-label" htmlFor="veltro-find-query">
            Bul
          </label>
          <input
            ref={queryInputRef}
            id="veltro-find-query"
            type="text"
            className="veltro-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey && onFindPrev) {
                  onFindPrev(query, matchCase);
                } else {
                  onFindNext(query, matchCase);
                }
              }
            }}
            placeholder="Aranan metin..."
          />
        </div>

        {mode === "replace" && canReplace ? (
          <div className="veltro-find-field">
            <label className="veltro-find-label" htmlFor="veltro-find-replace">
              Değiştir
            </label>
            <input
              id="veltro-find-replace"
              type="text"
              className="veltro-input"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && onReplace) {
                  e.preventDefault();
                  onReplace(query, replaceText, matchCase);
                }
              }}
              placeholder="Yeni metin..."
            />
          </div>
        ) : null}

        <div className="veltro-find-options">
          <label className="veltro-checkbox-label">
            <input
              type="checkbox"
              checked={matchCase}
              onChange={(e) => setMatchCase(e.target.checked)}
            />
            <span>Büyük/Küçük Harf Eşleştir</span>
          </label>
          {matchInfo ? <span className="veltro-find-match-info">{matchInfo}</span> : null}
        </div>

        <div className="veltro-find-actions">
          {onFindPrev ? (
            <button
              type="button"
              className="veltro-btn veltro-btn--sm"
              disabled={!query}
              onClick={() => onFindPrev(query, matchCase)}
            >
              Önceki
            </button>
          ) : null}
          <button
            type="button"
            className="veltro-btn veltro-btn--sm veltro-btn--primary"
            disabled={!query}
            onClick={() => onFindNext(query, matchCase)}
          >
            Sonrakini Bul
          </button>

          {mode === "replace" && onReplace ? (
            <button
              type="button"
              className="veltro-btn veltro-btn--sm"
              disabled={!query}
              onClick={() => onReplace(query, replaceText, matchCase)}
            >
              Değiştir
            </button>
          ) : null}

          {mode === "replace" && onReplaceAll ? (
            <button
              type="button"
              className="veltro-btn veltro-btn--sm"
              disabled={!query}
              onClick={() => onReplaceAll(query, replaceText, matchCase)}
            >
              Tümünü Değiştir
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
