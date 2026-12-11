import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ClipboardCopy,
  ClipboardPaste,
  Columns3,
  Eraser,
  Rows3,
  Scissors,
  Trash2,
} from "lucide-react";

export interface GridContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  onClose: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onInsertRow: () => void;
  onDeleteRow: () => void;
  onInsertCol: () => void;
  onDeleteCol: () => void;
  onClear: () => void;
}

export function GridContextMenu({
  open,
  x,
  y,
  onClose,
  onCut,
  onCopy,
  onPaste,
  onInsertRow,
  onDeleteRow,
  onInsertCol,
  onDeleteCol,
  onClear,
}: GridContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (!open) return;
    const el = menuRef.current;
    const w = el?.offsetWidth ?? 210;
    const h = el?.offsetHeight ?? 280;
    const left = Math.max(8, Math.min(x, window.innerWidth - w - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - h - 8));
    setPos({ left, top });
  }, [open, x, y]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDismiss = () => onClose();
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onDismiss);
    };
  }, [open, onClose]);

  if (!open) return null;

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  return createPortal(
    <div
      ref={menuRef}
      className="veltro-grid-context-menu"
      style={{ left: pos.left, top: pos.top }}
      role="menu"
      aria-label="Hücre Bağlam Menüsü"
      onContextMenu={(e) => e.preventDefault()}
    >
      <button type="button" className="veltro-ctx-item" role="menuitem" onClick={() => run(onCut)}>
        <Scissors size={14} />
        <span className="veltro-ctx-label">Kes</span>
        <span className="veltro-ctx-shortcut">Ctrl+X</span>
      </button>
      <button type="button" className="veltro-ctx-item" role="menuitem" onClick={() => run(onCopy)}>
        <ClipboardCopy size={14} />
        <span className="veltro-ctx-label">Kopyala</span>
        <span className="veltro-ctx-shortcut">Ctrl+C</span>
      </button>
      <button type="button" className="veltro-ctx-item" role="menuitem" onClick={() => run(onPaste)}>
        <ClipboardPaste size={14} />
        <span className="veltro-ctx-label">Yapıştır</span>
        <span className="veltro-ctx-shortcut">Ctrl+V</span>
      </button>

      <div className="veltro-ctx-divider" role="separator" />

      <button
        type="button"
        className="veltro-ctx-item"
        role="menuitem"
        onClick={() => run(onInsertRow)}
      >
        <Rows3 size={14} />
        <span className="veltro-ctx-label">Satır Ekle</span>
      </button>
      <button
        type="button"
        className="veltro-ctx-item"
        role="menuitem"
        onClick={() => run(onDeleteRow)}
      >
        <Trash2 size={14} />
        <span className="veltro-ctx-label">Satır Sil</span>
      </button>
      <button
        type="button"
        className="veltro-ctx-item"
        role="menuitem"
        onClick={() => run(onInsertCol)}
      >
        <Columns3 size={14} />
        <span className="veltro-ctx-label">Sütun Ekle</span>
      </button>
      <button
        type="button"
        className="veltro-ctx-item"
        role="menuitem"
        onClick={() => run(onDeleteCol)}
      >
        <Trash2 size={14} />
        <span className="veltro-ctx-label">Sütun Sil</span>
      </button>

      <div className="veltro-ctx-divider" role="separator" />

      <button
        type="button"
        className="veltro-ctx-item"
        role="menuitem"
        onClick={() => run(onClear)}
      >
        <Eraser size={14} />
        <span className="veltro-ctx-label">İçeriği Temizle</span>
        <span className="veltro-ctx-shortcut">Del</span>
      </button>
    </div>,
    document.body
  );
}
