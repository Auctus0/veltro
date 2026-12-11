import { useEffect, useState } from "react";
import { Modal } from "@veltro/ui";
import type { PageSetup } from "../types/document.ts";

interface MarginModalProps {
  open: boolean;
  pageSetup: PageSetup;
  onClose: () => void;
  onApply: (margins: Pick<PageSetup, "margin_top_mm" | "margin_bottom_mm" | "margin_left_mm" | "margin_right_mm">) => void;
}

export function MarginModal({ open, pageSetup, onClose, onApply }: MarginModalProps) {
  const [top, setTop] = useState(String(pageSetup.margin_top_mm));
  const [bottom, setBottom] = useState(String(pageSetup.margin_bottom_mm));
  const [left, setLeft] = useState(String(pageSetup.margin_left_mm));
  const [right, setRight] = useState(String(pageSetup.margin_right_mm));

  useEffect(() => {
    if (!open) return;
    setTop(String(pageSetup.margin_top_mm));
    setBottom(String(pageSetup.margin_bottom_mm));
    setLeft(String(pageSetup.margin_left_mm));
    setRight(String(pageSetup.margin_right_mm));
  }, [open, pageSetup]);

  const clampMm = (raw: string, fallback: number) => {
    const val = parseFloat(raw.replace(",", "."));
    if (!Number.isFinite(val)) return fallback;
    return Math.min(80, Math.max(5, Math.round(val * 10) / 10));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onApply({
      margin_top_mm: clampMm(top, pageSetup.margin_top_mm),
      margin_bottom_mm: clampMm(bottom, pageSetup.margin_bottom_mm),
      margin_left_mm: clampMm(left, pageSetup.margin_left_mm),
      margin_right_mm: clampMm(right, pageSetup.margin_right_mm),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Özel Kenar Boşlukları (mm)"
      size="sm"
      footer={
        <>
          <button type="button" className="veltro-btn" onClick={onClose}>
            İptal
          </button>
          <button type="submit" form="write-margin-form" className="veltro-btn veltro-btn--primary">
            Uygula
          </button>
        </>
      }
    >
      <form id="write-margin-form" className="write-modal-grid" onSubmit={handleSubmit}>
        <label className="write-modal-field">
          <span>Üst (mm)</span>
          <input
            type="number"
            min={5}
            max={80}
            step={0.5}
            className="veltro-input"
            value={top}
            onChange={(e) => setTop(e.target.value)}
          />
        </label>
        <label className="write-modal-field">
          <span>Alt (mm)</span>
          <input
            type="number"
            min={5}
            max={80}
            step={0.5}
            className="veltro-input"
            value={bottom}
            onChange={(e) => setBottom(e.target.value)}
          />
        </label>
        <label className="write-modal-field">
          <span>Sol (mm)</span>
          <input
            type="number"
            min={5}
            max={80}
            step={0.5}
            className="veltro-input"
            value={left}
            onChange={(e) => setLeft(e.target.value)}
          />
        </label>
        <label className="write-modal-field">
          <span>Sağ (mm)</span>
          <input
            type="number"
            min={5}
            max={80}
            step={0.5}
            className="veltro-input"
            value={right}
            onChange={(e) => setRight(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}
