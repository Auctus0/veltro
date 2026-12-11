import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import {
  Clipboard,
  Columns2,
  Copy,
  Link as LinkIcon,
  RemoveFormatting,
  Rows2,
  Scissors,
  Trash2,
} from "lucide-react";

export interface ContextMenuState {
  x: number;
  y: number;
}

interface WriteContextMenuProps {
  editor: Editor | null;
  position: ContextMenuState | null;
  onClose: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onOpenLinkModal: () => void;
}

export function WriteContextMenu({
  editor,
  position,
  onClose,
  onCut,
  onCopy,
  onPaste,
  onOpenLinkModal,
}: WriteContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!position) return;
    const menuEl = menuRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = menuEl?.offsetWidth || 220;
    const height = menuEl?.offsetHeight || 260;

    const left = Math.min(Math.max(8, position.x), Math.max(8, vw - width - 8));
    const top = Math.min(Math.max(8, position.y), Math.max(8, vh - height - 8));
    setCoords({ left, top });
  }, [position]);

  useEffect(() => {
    if (!position) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const handleDismiss = () => onClose();

    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [position, onClose]);

  if (!position || !editor || typeof document === "undefined") return null;

  const hasSelection = !editor.state.selection.empty;
  const hasLink = editor.isActive("link");
  const inTable = editor.isActive("table");

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  return createPortal(
    <div
      ref={menuRef}
      className="veltro-dropdown-popover write-context-menu"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      role="menu"
      aria-label="Düzenleyici Bağlam Menüsü"
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="veltro-dropdown-item"
        role="menuitem"
        disabled={!hasSelection}
        onClick={() => runAndClose(onCut)}
      >
        <span className="veltro-dropdown-item-left">
          <Scissors size={14} strokeWidth={1.5} />
          <span>Kes</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+X</span>
      </button>
      <button
        type="button"
        className="veltro-dropdown-item"
        role="menuitem"
        disabled={!hasSelection}
        onClick={() => runAndClose(onCopy)}
      >
        <span className="veltro-dropdown-item-left">
          <Copy size={14} strokeWidth={1.5} />
          <span>Kopyala</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+C</span>
      </button>
      <button
        type="button"
        className="veltro-dropdown-item"
        role="menuitem"
        onClick={() => runAndClose(onPaste)}
      >
        <span className="veltro-dropdown-item-left">
          <Clipboard size={14} strokeWidth={1.5} />
          <span>Yapıştır</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+V</span>
      </button>

      <div className="veltro-dropdown-separator" role="separator" />

      <button
        type="button"
        className="veltro-dropdown-item"
        role="menuitem"
        onClick={() => runAndClose(onOpenLinkModal)}
      >
        <span className="veltro-dropdown-item-left">
          <LinkIcon size={14} strokeWidth={1.5} />
          <span>{hasLink ? "Bağlantıyı Düzenle" : "Bağlantı Ekle"}</span>
        </span>
        <span className="veltro-dropdown-shortcut">Ctrl+K</span>
      </button>
      <button
        type="button"
        className="veltro-dropdown-item"
        role="menuitem"
        onClick={() =>
          runAndClose(() => {
            editor.chain().focus().unsetAllMarks().clearNodes().run();
          })
        }
      >
        <span className="veltro-dropdown-item-left">
          <RemoveFormatting size={14} strokeWidth={1.5} />
          <span>Biçimlendirmeyi Temizle</span>
        </span>
      </button>

      {inTable ? (
        <>
          <div className="veltro-dropdown-separator" role="separator" />
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().addRowBefore().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Rows2 size={14} strokeWidth={1.5} />
              <span>Üste Satır Ekle</span>
            </span>
          </button>
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().addRowAfter().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Rows2 size={14} strokeWidth={1.5} />
              <span>Alta Satır Ekle</span>
            </span>
          </button>
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().addColumnBefore().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Columns2 size={14} strokeWidth={1.5} />
              <span>Sola Sütun Ekle</span>
            </span>
          </button>
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().addColumnAfter().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Columns2 size={14} strokeWidth={1.5} />
              <span>Sağa Sütun Ekle</span>
            </span>
          </button>
          <div className="veltro-dropdown-separator" role="separator" />
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().deleteRow().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Trash2 size={14} strokeWidth={1.5} />
              <span>Satır Sil</span>
            </span>
          </button>
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().deleteColumn().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Trash2 size={14} strokeWidth={1.5} />
              <span>Sütun Sil</span>
            </span>
          </button>
          <button
            type="button"
            className="veltro-dropdown-item"
            role="menuitem"
            onClick={() =>
              runAndClose(() => {
                editor.chain().focus().deleteTable().run();
              })
            }
          >
            <span className="veltro-dropdown-item-left">
              <Trash2 size={14} strokeWidth={1.5} />
              <span>Tablo Sil</span>
            </span>
          </button>
        </>
      ) : null}
    </div>,
    document.body
  );
}
