import { useEffect, useState } from "react";
import { colToLetters } from "../types/grid.ts";

export interface FilterPopoverProps {
  open: boolean;
  col: number;
  anchorX: number;
  anchorY: number;
  uniqueValues: string[];
  currentAllowed: string[] | null;
  onApply: (col: number, allowed: string[]) => void;
  onClose: () => void;
}

export function FilterPopover({
  open,
  col,
  anchorX,
  anchorY,
  uniqueValues,
  currentAllowed,
  onApply,
  onClose,
}: FilterPopoverProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    if (currentAllowed) {
      setSelected(new Set(currentAllowed));
    } else {
      setSelected(new Set(uniqueValues));
    }
  }, [open, uniqueValues, currentAllowed]);

  if (!open) return null;

  const left = Math.min(window.innerWidth - 252, Math.max(8, anchorX - 180));
  const top = Math.min(window.innerHeight - 280, Math.max(8, anchorY + 6));

  const toggleVal = (val: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(val)) next.delete(val);
      else next.add(val);
      return next;
    });
  };

  return (
    <div
      className="veltro-filter-popover"
      style={{ left, top }}
      role="dialog"
      aria-label={`${colToLetters(col)} Sütun Filtresi`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong style={{ fontSize: 12 }}>{colToLetters(col)} Sütunu Filtresi</strong>
        <button
          type="button"
          className="veltro-btn veltro-btn--sm"
          onClick={() =>
            setSelected(selected.size === uniqueValues.length ? new Set() : new Set(uniqueValues))
          }
        >
          {selected.size === uniqueValues.length ? "Tümünü Kaldır" : "Tümünü Seç"}
        </button>
      </div>

      <div className="veltro-filter-list">
        {uniqueValues.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--veltro-text-muted)", padding: 6 }}>
            Filtrelenecek değer yok.
          </div>
        ) : (
          uniqueValues.map((val) => (
            <label key={val || "__blank__"} className="veltro-filter-item">
              <input
                type="checkbox"
                checked={selected.has(val)}
                onChange={() => toggleVal(val)}
              />
              <span>{val === "" ? "(Boş)" : val}</span>
            </label>
          ))
        )}
      </div>

      <div className="veltro-filter-actions">
        <button type="button" className="veltro-btn veltro-btn--sm" onClick={onClose}>
          İptal
        </button>
        <button
          type="button"
          className="veltro-btn veltro-btn--sm veltro-btn--primary"
          onClick={() => {
            onApply(col, Array.from(selected));
            onClose();
          }}
        >
          Uygula
        </button>
      </div>
    </div>
  );
}
