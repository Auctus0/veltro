import { useMemo, useState } from "react";
import { Modal } from "@veltro/ui";
import {
  ENGLISH_FUNCTIONS_CATALOG,
  type FormulaFunctionDoc,
} from "../data/functionsCatalog.ts";

export interface FormulaHelpModalProps {
  open: boolean;
  onClose: () => void;
  onInsertTemplate: (template: string) => void;
}

const CATEGORIES: Array<"Tümü" | FormulaFunctionDoc["category"]> = [
  "Tümü",
  "Matematik ve İstatistik",
  "Mantıksal",
  "Arama ve Başvuru",
  "Metin",
  "Tarih ve Saat",
];

export function FormulaHelpModal({
  open,
  onClose,
  onInsertTemplate,
}: FormulaHelpModalProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"Tümü" | FormulaFunctionDoc["category"]>("Tümü");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ENGLISH_FUNCTIONS_CATALOG.filter((fn) => {
      if (category !== "Tümü" && fn.category !== category) return false;
      if (!q) return true;
      return (
        fn.name.toLowerCase().includes(q) ||
        fn.description.toLowerCase().includes(q) ||
        fn.syntax.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="İngilizce İşlev Rehberi"
      size="lg"
    >
      <div className="veltro-fn-modal">
        <div className="veltro-fn-toolbar">
          <input
            type="text"
            className="veltro-input veltro-fn-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="İşlev adı veya açıklama ara (ör. SUM, VLOOKUP, IF)..."
            aria-label="İşlev ara"
          />
          <select
            className="veltro-select"
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as "Tümü" | FormulaFunctionDoc["category"])
            }
            aria-label="Kategori"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="veltro-fn-list">
          {filtered.map((fn) => (
            <div key={fn.name} className="veltro-fn-row">
              <div className="veltro-fn-info">
                <div className="veltro-fn-head">
                  <code className="veltro-fn-name">{fn.name}</code>
                  <span className="veltro-fn-cat">{fn.category}</span>
                </div>
                <div className="veltro-fn-syntax">
                  <code>{fn.syntax}</code>
                </div>
                <div className="veltro-fn-desc">{fn.description}</div>
              </div>
              <button
                type="button"
                className="veltro-btn veltro-btn--sm veltro-btn--primary"
                onClick={() => {
                  onInsertTemplate(fn.template);
                  onClose();
                }}
              >
                Ekle
              </button>
            </div>
          ))}
          {filtered.length === 0 ? (
            <div className="veltro-empty-state">Eşleşen işlev bulunamadı.</div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
