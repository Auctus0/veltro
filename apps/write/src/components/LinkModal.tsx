import { useEffect, useRef, useState } from "react";
import { Modal } from "@veltro/ui";

interface LinkModalProps {
  open: boolean;
  initialText: string;
  initialUrl: string;
  hasExistingLink: boolean;
  onClose: () => void;
  onApply: (text: string, url: string) => void;
  onRemove: () => void;
}

function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^javascript:/i.test(trimmed)) return "";
  if (/^(https?:\/\/|mailto:|tel:|#|\/)/i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function LinkModal({
  open,
  initialText,
  initialUrl,
  hasExistingLink,
  onClose,
  onApply,
  onRemove,
}: LinkModalProps) {
  const [text, setText] = useState(initialText);
  const [url, setUrl] = useState(initialUrl);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setUrl(initialUrl);
    const id = window.requestAnimationFrame(() => {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, initialText, initialUrl]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeLinkUrl(url);
    if (!normalized) return;
    onApply(text.trim() || normalized, normalized);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={hasExistingLink ? "Bağlantıyı Düzenle" : "Bağlantı Ekle"}
      size="sm"
      footer={
        <>
          {hasExistingLink ? (
            <button
              type="button"
              className="veltro-btn"
              onClick={() => {
                onRemove();
                onClose();
              }}
            >
              Bağlantıyı Kaldır
            </button>
          ) : null}
          <button type="button" className="veltro-btn" onClick={onClose}>
            İptal
          </button>
          <button
            type="submit"
            form="write-link-form"
            className="veltro-btn veltro-btn--primary"
            disabled={!normalizeLinkUrl(url)}
          >
            {hasExistingLink ? "Güncelle" : "Ekle"}
          </button>
        </>
      }
    >
      <form id="write-link-form" className="write-hf-modal-form" onSubmit={handleSubmit}>
        <label className="write-modal-field">
          <span>Görüntülenecek Metin</span>
          <input
            type="text"
            className="veltro-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Bağlantı metni (isteğe bağlı)"
          />
        </label>
        <label className="write-modal-field">
          <span>Bağlantı Adresi (URL)</span>
          <input
            ref={urlInputRef}
            type="text"
            className="veltro-input"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://ornek.com"
          />
        </label>
      </form>
    </Modal>
  );
}
