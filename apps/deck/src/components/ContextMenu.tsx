import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Scissors,
  Trash2,
} from "lucide-react";

export interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  hasSelection: boolean;
  canPaste: boolean;
  onClose: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
  onReorderZ: (action: "forward" | "backward" | "front" | "back") => void;
  onDelete: () => void;
}

export function ContextMenu({
  open,
  x,
  y,
  hasSelection,
  canPaste,
  onClose,
  onCut,
  onCopy,
  onPaste,
  onDuplicate,
  onReorderZ,
  onDelete,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: x, top: y });

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const margin = 8;
    const width = menu?.offsetWidth ?? 210;
    const height = menu?.offsetHeight ?? 300;
    const left = Math.min(Math.max(margin, x), Math.max(margin, window.innerWidth - width - margin));
    const top = Math.min(Math.max(margin, y), Math.max(margin, window.innerHeight - height - margin));
    setCoords({ left, top });
  }, [open, x, y]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node | null)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    const handleDismiss = () => onClose();

    window.addEventListener("mousedown", handleOutside, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);

    return () => {
      window.removeEventListener("mousedown", handleOutside, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [onClose, open]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const runAction = (fn: () => void) => {
    fn();
    onClose();
  };

  return createPortal(
    <div
      ref={menuRef}
      className="veltro-dropdown-popover deck-context-menu"
      style={{ left: coords.left, top: coords.top }}
      role="menu"
      aria-label="Öğe Bağlam Menüsü"
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(onCut)}
      >
        <span className="veltro-dropdown-item-left">
          <Scissors size={14} strokeWidth={1.5} />
          <span>Kes</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+X</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(onCopy)}
      >
        <span className="veltro-dropdown-item-left">
          <Copy size={14} strokeWidth={1.5} />
          <span>Kopyala</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+C</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!canPaste}
        onClick={() => runAction(onPaste)}
      >
        <span className="veltro-dropdown-item-left">
          <ClipboardPaste size={14} strokeWidth={1.5} />
          <span>Yapıştır</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+V</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(onDuplicate)}
      >
        <span className="veltro-dropdown-item-left">
          <CopyPlus size={14} strokeWidth={1.5} />
          <span>Çoğalt</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+D</span>
      </button>

      <div className="veltro-dropdown-separator" />

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(() => onReorderZ("forward"))}
      >
        <span className="veltro-dropdown-item-left">
          <ArrowUp size={14} strokeWidth={1.5} />
          <span>Öne Getir</span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(() => onReorderZ("backward"))}
      >
        <span className="veltro-dropdown-item-left">
          <ArrowDown size={14} strokeWidth={1.5} />
          <span>Arkaya Gönder</span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(() => onReorderZ("front"))}
      >
        <span className="veltro-dropdown-item-left">
          <ChevronsUp size={14} strokeWidth={1.5} />
          <span>En Öne</span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item"
        disabled={!hasSelection}
        onClick={() => runAction(() => onReorderZ("back"))}
      >
        <span className="veltro-dropdown-item-left">
          <ChevronsDown size={14} strokeWidth={1.5} />
          <span>En Arkaya</span>
        </span>
      </button>

      <div className="veltro-dropdown-separator" />

      <button
        type="button"
        role="menuitem"
        className="veltro-dropdown-item deck-context-menu-danger"
        disabled={!hasSelection}
        onClick={() => runAction(onDelete)}
      >
        <span className="veltro-dropdown-item-left">
          <Trash2 size={14} strokeWidth={1.5} />
          <span>Sil</span>
        </span>
        <span className="veltro-dropdown-shortcut">Del</span>
      </button>
    </div>,
    document.body
  );
}
