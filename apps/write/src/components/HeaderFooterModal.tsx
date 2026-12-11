import { useEffect, useState } from "react";
import { Modal } from "@veltro/ui";

interface HeaderFooterModalProps {
  open: boolean;
  headerText: string;
  footerText: string;
  showPageNumbers: boolean;
  onClose: () => void;
  onApply: (next: {
    header_text: string;
    footer_text: string;
    show_page_numbers: boolean;
  }) => void;
}

export function HeaderFooterModal({
  open,
  headerText,
  footerText,
  showPageNumbers,
  onClose,
  onApply,
}: HeaderFooterModalProps) {
  const [header, setHeader] = useState(headerText);
  const [footer, setFooter] = useState(footerText);
  const [pageNumbers, setPageNumbers] = useState(showPageNumbers);

  useEffect(() => {
    if (!open) return;
    setHeader(headerText);
    setFooter(footerText);
    setPageNumbers(showPageNumbers);
  }, [open, headerText, footerText, showPageNumbers]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onApply({
      header_text: header,
      footer_text: footer,
      show_page_numbers: pageNumbers,
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Üstbilgi ve Altbilgi"
      size="sm"
      footer={
        <>
          <button type="button" className="veltro-btn" onClick={onClose}>
            İptal
          </button>
          <button type="submit" form="write-hf-form" className="veltro-btn veltro-btn--primary">
            Kaydet
          </button>
        </>
      }
    >
      <form id="write-hf-form" className="write-hf-modal-form" onSubmit={handleSubmit}>
        <label className="write-modal-field">
          <span>Üstbilgi Metni</span>
          <input
            type="text"
            className="veltro-input"
            value={header}
            onChange={(e) => setHeader(e.target.value)}
            placeholder="Üstbilgi metni"
          />
        </label>
        <label className="write-modal-field">
          <span>Altbilgi Metni</span>
          <input
            type="text"
            className="veltro-input"
            value={footer}
            onChange={(e) => setFooter(e.target.value)}
            placeholder="Altbilgi metni"
          />
        </label>
        <label className="veltro-checkbox-label">
          <input
            type="checkbox"
            checked={pageNumbers}
            onChange={(e) => setPageNumbers(e.target.checked)}
          />
          <span>Altbilgide sayfa numaralarını göster</span>
        </label>
      </form>
    </Modal>
  );
}
