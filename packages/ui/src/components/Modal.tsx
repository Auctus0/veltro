import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  closeOnEsc?: boolean;
  closeOnBackdrop?: boolean;
  className?: string;
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  size = "md",
  closeOnEsc = true,
  closeOnBackdrop = true,
  className = "",
}: ModalProps) {
  const titleId = useId();
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !closeOnEsc) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeOnEsc, onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modalRef.current?.focus();
    return () => {
      previous?.focus();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (closeOnBackdrop && event.target === event.currentTarget) {
      onClose();
    }
  };

  // Portaled to document.body so no ancestor backdrop-filter/transform/overflow can clip it.
  return createPortal(
    <div className="veltro-modal-backdrop" onMouseDown={handleBackdropClick}>
      <div
        ref={modalRef}
        className={`veltro-modal veltro-modal--${size} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="veltro-modal-header">
          <h2 id={titleId} className="veltro-modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="veltro-modal-close"
            onClick={onClose}
            aria-label="Kapat"
            title="Kapat"
          >
            <X size={15} strokeWidth={1.5} />
          </button>
        </div>
        <div className="veltro-modal-body">{children}</div>
        {footer ? <div className="veltro-modal-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
}
