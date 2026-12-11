import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { SheetMeta } from "../types/grid.ts";

export interface SheetTabsBarProps {
  sheets: SheetMeta[];
  activeSheet: number;
  onSelectSheet: (idx: number) => void;
  onAddSheet: () => void;
  onRenameSheet: (idx: number, nextName: string) => void;
  onDeleteSheet: (idx: number) => void;
}

export function SheetTabsBar({
  sheets,
  activeSheet,
  onSelectSheet,
  onAddSheet,
  onRenameSheet,
  onDeleteSheet,
}: SheetTabsBarProps) {
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");

  const commitRename = () => {
    if (renamingIdx === null) return;
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== sheets[renamingIdx]?.name) {
      onRenameSheet(renamingIdx, trimmed);
    }
    setRenamingIdx(null);
  };

  return (
    <div className="veltro-sheet-tabs" role="tablist" aria-label="Çalışma Sayfaları">
      <div className="veltro-sheet-tabs-list">
        {sheets.map((sheet, idx) => {
          const isActive = idx === activeSheet;
          if (renamingIdx === idx) {
            return (
              <input
                key={idx}
                type="text"
                className="veltro-sheet-rename-input"
                value={draftName}
                autoFocus
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitRename();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setRenamingIdx(null);
                  }
                }}
                aria-label="Sayfa adını düzenle"
              />
            );
          }

          return (
            <div
              key={`${sheet.name}-${idx}`}
              className={`veltro-sheet-tab${isActive ? " is-active" : ""}`}
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectSheet(idx)}
              onDoubleClick={() => {
                setRenamingIdx(idx);
                setDraftName(sheet.name);
              }}
              title="Sayfayı seçin (yeniden adlandırmak için çift tıklayın)"
            >
              <span className="veltro-sheet-tab-label">{sheet.name}</span>
              {sheets.length > 1 ? (
                <button
                  type="button"
                  className="veltro-sheet-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteSheet(idx);
                  }}
                  title="Sayfayı Sil"
                  aria-label={`${sheet.name} sayfasını sil`}
                >
                  <X size={11} />
                </button>
              ) : null}
            </div>
          );
        })}

        <button
          type="button"
          className="veltro-sheet-add-btn"
          onClick={onAddSheet}
          title="Yeni Sayfa Ekle"
          aria-label="Yeni Sayfa Ekle"
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}
