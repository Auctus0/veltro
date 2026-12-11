import { AlertTriangle } from "lucide-react";

export interface RecoveryBannerProps {
  visible?: boolean;
  fileName?: string;
  savedAt?: string;
  message?: string;
  onRestore: () => void;
  onDismiss: () => void;
}

export function RecoveryBanner({
  visible = true,
  fileName,
  savedAt,
  message = "Kaydedilmemiş bir kurtarma dosyası bulundu",
  onRestore,
  onDismiss,
}: RecoveryBannerProps) {
  if (!visible) return null;

  const details = [fileName, savedAt].filter(Boolean).join(" • ");

  return (
    <div className="veltro-recovery-banner" role="region" aria-label="Kurtarma Bildirimi">
      <div className="veltro-recovery-banner-left">
        <span className="veltro-recovery-banner-icon" aria-hidden="true">
          <AlertTriangle size={15} strokeWidth={1.5} />
        </span>
        <div className="veltro-recovery-banner-text">
          <span>{message}</span>
          {details ? <span className="veltro-recovery-banner-meta">({details})</span> : null}
        </div>
      </div>
      <div className="veltro-recovery-banner-actions">
        <button type="button" className="veltro-btn veltro-btn--sm veltro-btn--primary" onClick={onRestore}>
          Geri Yükle
        </button>
        <button type="button" className="veltro-btn veltro-btn--sm" onClick={onDismiss}>
          Yoksay
        </button>
      </div>
    </div>
  );
}
