import { useEffect, useId, type ReactNode } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  FileDown,
  FilePlus,
  FolderOpen,
  Printer,
  Save,
  SaveAll,
  Trash2,
  FileText,
} from "lucide-react";
import { isDarkTheme, THEME_META, THEME_MODES } from "../theme.ts";
import type { BackstageAction, RecentFileItem, ThemeMode } from "../types.ts";

export interface FileBackstageProps {
  open: boolean;
  onClose: () => void;
  appName?: string;
  documentTitle?: string;
  documentPath?: string;
  newLabel?: string;
  onNew?: () => void;
  onOpen?: () => void;
  onSave?: () => void;
  saveDisabled?: boolean;
  onSaveAs?: () => void;
  onExportPdf?: () => void;
  onPrint?: () => void;
  onSetDefaultApp?: () => void;
  defaultAppLabel?: string;
  defaultAppStatus?: string;
  extraActions?: BackstageAction[];
  extraSlot?: ReactNode;
  recentFiles?: RecentFileItem[];
  onOpenRecent?: (item: RecentFileItem) => void;
  onRemoveRecent?: (path: string) => void;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  /** Dark working surface preference (display-only). */
  darkCanvas?: boolean;
  onDarkCanvasChange?: (enabled: boolean) => void;
  documentStats?: Array<{ label: string; value: string }>;
}

export function FileBackstage({
  open,
  onClose,
  appName = "Veltro Office",
  documentTitle,
  documentPath,
  newLabel = "Yeni Belge",
  onNew,
  onOpen,
  onSave,
  saveDisabled = false,
  onSaveAs,
  onExportPdf,
  onPrint,
  onSetDefaultApp,
  defaultAppLabel = "Varsayılan Uygulama Olarak Ayarla",
  defaultAppStatus,
  extraActions,
  extraSlot,
  recentFiles = [],
  onOpenRecent,
  onRemoveRecent,
  theme,
  onThemeChange,
  darkCanvas = true,
  onDarkCanvasChange,
  documentStats,
}: FileBackstageProps) {
  const darkCanvasTitleId = useId();
  const darkCanvasDescId = useId();
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const invokeAndClose = (fn?: () => void) => {
    if (!fn) return;
    onClose();
    fn();
  };

  return (
    <div className="veltro-backstage" role="dialog" aria-modal="true" aria-label="Dosya Menüsü">
      <nav className="veltro-backstage-nav" aria-label="Dosya İşlemleri">
        <button type="button" className="veltro-backstage-back" onClick={onClose}>
          <span className="veltro-backstage-back-left">
            <ArrowLeft size={15} strokeWidth={1.5} />
            <span>Geri Dön</span>
          </span>
          <span className="veltro-backstage-kbd">Esc</span>
        </button>

        {onNew ? (
          <button
            type="button"
            className="veltro-backstage-nav-btn"
            onClick={() => invokeAndClose(onNew)}
          >
            <FilePlus size={15} strokeWidth={1.5} />
            <span>{newLabel}</span>
          </button>
        ) : null}

        {onOpen ? (
          <button
            type="button"
            className="veltro-backstage-nav-btn"
            onClick={() => invokeAndClose(onOpen)}
          >
            <FolderOpen size={15} strokeWidth={1.5} />
            <span>Aç</span>
          </button>
        ) : null}

        <div className="veltro-backstage-nav-divider" />

        {onSave ? (
          <button
            type="button"
            className="veltro-backstage-nav-btn"
            disabled={saveDisabled}
            onClick={() => invokeAndClose(onSave)}
          >
            <Save size={15} strokeWidth={1.5} />
            <span>Kaydet</span>
          </button>
        ) : null}

        {onSaveAs ? (
          <button
            type="button"
            className="veltro-backstage-nav-btn"
            onClick={() => invokeAndClose(onSaveAs)}
          >
            <SaveAll size={15} strokeWidth={1.5} />
            <span>Farklı Kaydet</span>
          </button>
        ) : null}

        {onExportPdf ? (
          <button
            type="button"
            className="veltro-backstage-nav-btn"
            onClick={() => invokeAndClose(onExportPdf)}
          >
            <FileDown size={15} strokeWidth={1.5} />
            <span>PDF Olarak Dışa Aktar</span>
          </button>
        ) : null}

        {onPrint ? (
          <button
            type="button"
            className="veltro-backstage-nav-btn"
            onClick={() => invokeAndClose(onPrint)}
          >
            <Printer size={15} strokeWidth={1.5} />
            <span>Yazdır</span>
          </button>
        ) : null}

        {extraActions && extraActions.length > 0 ? (
          <>
            <div className="veltro-backstage-nav-divider" />
            {extraActions.map((action) => (
              <button
                key={action.id}
                type="button"
                className="veltro-backstage-nav-btn"
                disabled={action.disabled}
                onClick={() => invokeAndClose(action.onClick)}
              >
                {action.icon}
                <span>{action.label}</span>
              </button>
            ))}
          </>
        ) : null}

        {extraSlot ? (
          <>
            <div className="veltro-backstage-nav-divider" />
            {extraSlot}
          </>
        ) : null}

        {onSetDefaultApp ? (
          <>
            <div className="veltro-backstage-nav-divider" />
            <button
              type="button"
              className="veltro-backstage-nav-btn"
              onClick={onSetDefaultApp}
              title={defaultAppStatus || defaultAppLabel}
            >
              <CheckCircle2 size={15} strokeWidth={1.5} />
              <span className="veltro-backstage-nav-btn-text">
                <span>{defaultAppLabel}</span>
                {defaultAppStatus ? (
                  <span className="veltro-backstage-nav-sub">{defaultAppStatus}</span>
                ) : null}
              </span>
            </button>
          </>
        ) : null}
      </nav>

      <div className="veltro-backstage-content">
        <div className="veltro-backstage-header">
          <h1 className="veltro-backstage-title">{appName}</h1>
          {documentTitle ? (
            <span className="veltro-backstage-subtitle">Etkin Dosya: {documentTitle}</span>
          ) : null}
        </div>

        <div className="veltro-backstage-grid">
          <section className="veltro-backstage-card" aria-label="Son Kullanılan Dosyalar">
            <h2 className="veltro-backstage-section-title">Son Kullanılan Dosyalar</h2>
            {recentFiles.length === 0 ? (
              <div className="veltro-empty-state">Henüz son kullanılan dosya yok.</div>
            ) : (
              <div className="veltro-recent-list">
                {recentFiles.map((item) => (
                  <div key={item.path} className="veltro-recent-item">
                    <button
                      type="button"
                      className="veltro-recent-open-btn"
                      onClick={() => {
                        onClose();
                        onOpenRecent?.(item);
                      }}
                    >
                      <span className="veltro-recent-icon" aria-hidden="true">
                        <FileText size={15} strokeWidth={1.5} />
                      </span>
                      <span className="veltro-recent-meta">
                        <span className="veltro-recent-name">{item.name}</span>
                        <span className="veltro-recent-path">
                          {item.lastOpened ? `${item.path} • ${item.lastOpened}` : item.path}
                        </span>
                      </span>
                    </button>
                    {onRemoveRecent ? (
                      <button
                        type="button"
                        className="veltro-recent-remove-btn"
                        onClick={() => onRemoveRecent(item.path)}
                        title="Listeden Kaldır"
                        aria-label={`${item.name} dosyasını listeden kaldır`}
                      >
                        <Trash2 size={14} strokeWidth={1.5} />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <section className="veltro-backstage-card" aria-label="Görünüm Teması">
              <h2 className="veltro-backstage-section-title">Görünüm Teması</h2>
              <div className="veltro-theme-cards">
                {THEME_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`veltro-theme-card${theme === mode ? " is-selected" : ""}`}
                    onClick={() => onThemeChange(mode)}
                    aria-pressed={theme === mode}
                  >
                    <div className={`veltro-theme-preview veltro-theme-preview--${mode}`}>
                      <div className="veltro-theme-preview-bar">
                        {THEME_META[mode].isGlass ? (
                          <span className="veltro-theme-preview-pill" />
                        ) : null}
                      </div>
                    </div>
                    <span>{THEME_META[mode].label}</span>
                  </button>
                ))}
              </div>

              {onDarkCanvasChange ? (
                <div
                  className={`veltro-setting-row${isDarkTheme(theme) ? "" : " is-inactive"}`}
                >
                  <div className="veltro-setting-text">
                    <span id={darkCanvasTitleId} className="veltro-setting-title">
                      Koyu temada çalışma alanını karart
                    </span>
                    <span id={darkCanvasDescId} className="veltro-setting-desc">
                      Koyu ve Cam Koyu temalarında sayfa veya tuval yüzeyini koyu gösterir.
                      Yazdırma ve PDF çıktısı etkilenmez.
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={darkCanvas}
                    aria-labelledby={darkCanvasTitleId}
                    aria-describedby={darkCanvasDescId}
                    className={`veltro-switch${darkCanvas ? " is-on" : ""}`}
                    onClick={() => onDarkCanvasChange(!darkCanvas)}
                  >
                    <span className="veltro-switch-track" aria-hidden="true">
                      <span className="veltro-switch-thumb" />
                    </span>
                    <span className="veltro-switch-state" aria-hidden="true">
                      {darkCanvas ? "Açık" : "Kapalı"}
                    </span>
                  </button>
                </div>
              ) : null}
            </section>

            {documentTitle || documentPath || (documentStats && documentStats.length > 0) ? (
              <section className="veltro-backstage-card" aria-label="Dosya Bilgileri">
                <h2 className="veltro-backstage-section-title">Dosya Bilgileri</h2>
                <div className="veltro-doc-info-list">
                  {documentTitle ? (
                    <div className="veltro-doc-info-row">
                      <span className="veltro-doc-info-label">Ad</span>
                      <span className="veltro-doc-info-value">{documentTitle}</span>
                    </div>
                  ) : null}
                  {documentPath ? (
                    <div className="veltro-doc-info-row">
                      <span className="veltro-doc-info-label">Konum</span>
                      <span className="veltro-doc-info-value">{documentPath}</span>
                    </div>
                  ) : null}
                  {documentStats?.map((stat) => (
                    <div key={stat.label} className="veltro-doc-info-row">
                      <span className="veltro-doc-info-label">{stat.label}</span>
                      <span className="veltro-doc-info-value">{stat.value}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
