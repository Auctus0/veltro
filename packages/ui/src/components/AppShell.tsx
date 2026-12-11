import { useEffect, useMemo, type CSSProperties, type ReactNode } from "react";
import { AppWindow, Contrast, Layers, Moon, Redo2, Save, Sun, Undo2 } from "lucide-react";
import {
  applyDarkCanvas,
  applyTheme,
  deriveAccentTokens,
  getNextTheme,
  THEME_META,
  VELTRO_APP_META,
  VELTRO_CAM_DARK_ACCENTS,
} from "../theme.ts";
import type { RibbonTab, StatusViewControl, ThemeMode, VeltroAppId } from "../types.ts";
import { RecoveryBanner, type RecoveryBannerProps } from "./RecoveryBanner.tsx";
import { Ribbon } from "./Ribbon.tsx";
import { StatusBar } from "./StatusBar.tsx";

function VeltroAppSvgBadge({ appId }: { appId: VeltroAppId }) {
  if (appId === "write") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="7" y="2" width="15" height="20" rx="2" fill="#41A5EE" />
        <path d="M7 7H22V12H7V7Z" fill="#2B7CD3" />
        <path d="M7 12H22V17H7V12Z" fill="#185ABD" />
        <path d="M7 17H22V20C22 21.1046 21.1046 22 20 22H9C7.89543 22 7 21.1046 7 20V17Z" fill="#104A9E" />
        <rect x="15.8" y="6.2" width="4.2" height="1.3" rx="0.65" fill="#FFFFFF" fillOpacity="0.88" />
        <rect x="15.8" y="9.8" width="4.2" height="1.3" rx="0.65" fill="#FFFFFF" fillOpacity="0.88" />
        <rect x="15.8" y="13.4" width="4.2" height="1.3" rx="0.65" fill="#FFFFFF" fillOpacity="0.88" />
        <rect x="2.8" y="5.8" width="12.5" height="14" rx="2" fill="#000000" fillOpacity="0.18" />
        <rect x="2" y="5" width="12.5" height="14" rx="2" fill="#185ABD" />
        <path
          d="M4.1 8.3H5.6L6.6 13.4L7.8 8.3H9L10.2 13.4L11.2 8.3H12.7L11.1 15.7H9.6L8.4 10.8L7.2 15.7H5.7L4.1 8.3Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  if (appId === "grid") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="7" y="2" width="15" height="20" rx="2" fill="#33C481" />
        <path d="M14.5 2H20C21.1046 2 22 2.89543 22 4V7H14.5V2Z" fill="#33C481" />
        <path d="M14.5 7H22V12H14.5V7Z" fill="#21A366" />
        <path d="M14.5 12H22V17H14.5V12Z" fill="#107C41" />
        <path d="M7 17H22V20C22 21.1046 21.1046 22 20 22H9C7.89543 22 7 21.1046 7 20V17Z" fill="#185C37" />
        <path d="M7 2H14.5V17H7V2Z" fill="#107C41" />
        <rect x="15.8" y="4.2" width="4.4" height="1.2" rx="0.6" fill="#FFFFFF" fillOpacity="0.55" />
        <rect x="15.8" y="8.9" width="4.4" height="1.2" rx="0.6" fill="#FFFFFF" fillOpacity="0.55" />
        <rect x="15.8" y="13.9" width="4.4" height="1.2" rx="0.6" fill="#FFFFFF" fillOpacity="0.55" />
        <rect x="2.8" y="5.8" width="12.5" height="14" rx="2" fill="#000000" fillOpacity="0.18" />
        <rect x="2" y="5" width="12.5" height="14" rx="2" fill="#107C41" />
        <path
          d="M11.6 9.8C11.1 8.8 10.0 8.1 8.5 8.1C6.4 8.1 4.9 9.7 4.9 12.0C4.9 14.3 6.4 15.9 8.6 15.9C10.5 15.9 11.8 14.7 11.9 12.7V11.4H8.5V12.7H10.4C10.2 13.9 9.5 14.5 8.6 14.5C7.3 14.5 6.5 13.5 6.5 12.0C6.5 10.5 7.3 9.5 8.5 9.5C9.4 9.5 10.0 9.9 10.4 10.6L11.6 9.8Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="6" y="3.5" width="16" height="17" rx="2" fill="#F3704B" />
      <path d="M6 12H22V18.5C22 19.6046 21.1046 20.5 20 20.5H8C6.89543 20.5 6 19.6046 6 18.5V12Z" fill="#D24726" />
      <circle cx="17.2" cy="10.2" r="2.8" fill="#FFFFFF" fillOpacity="0.88" />
      <path d="M17.2 7.4A2.8 2.8 0 0 1 20 10.2H17.2V7.4Z" fill="#C43E1C" />
      <rect x="15.2" y="14.8" width="4.6" height="1.3" rx="0.65" fill="#FFFFFF" fillOpacity="0.82" />
      <rect x="2.8" y="5.8" width="12.5" height="14" rx="2" fill="#000000" fillOpacity="0.18" />
      <rect x="2" y="5" width="12.5" height="14" rx="2" fill="#C43E1C" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M5.1 8.2H8.2C10.6 8.2 11.9 9.6 11.9 12.0C11.9 14.4 10.6 15.8 8.2 15.8H5.1V8.2ZM6.7 9.6V14.4H8.1C9.6 14.4 10.3 13.5 10.3 12.0C10.3 10.5 9.6 9.6 8.1 9.6H6.7Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export interface AppShellProps {
  appId?: VeltroAppId;
  appName?: string;
  appShortLabel?: string;
  appIcon?: ReactNode;
  accentColor?: string;

  documentTitle?: string;
  isDirty?: boolean;

  theme?: ThemeMode;
  onToggleTheme?: () => void;
  /** Darken the working surface while a dark theme is active (display-only). Defaults to true. */
  darkCanvas?: boolean;

  /* Quick Access Toolbar */
  onSave?: () => void;
  canSave?: boolean;
  onUndo?: () => void;
  canUndo?: boolean;
  onRedo?: () => void;
  canRedo?: boolean;
  onNewWindow?: () => void;
  quickAccessExtra?: ReactNode;
  titleBarRight?: ReactNode;

  /* Ribbon */
  tabs: RibbonTab[];
  activeTab?: string;
  defaultTab?: string;
  onTabChange?: (tabId: string) => void;
  ribbonCollapsed?: boolean;
  onRibbonCollapsedChange?: (collapsed: boolean) => void;
  onFileClick?: () => void;
  fileButtonLabel?: string;
  ribbonRight?: ReactNode;

  /* Slots */
  recoveryBanner?: ReactNode;
  recovery?: RecoveryBannerProps;
  topBar?: ReactNode;
  children: ReactNode;
  backstage?: ReactNode;

  /* StatusBar */
  statusBar?: ReactNode;
  statusLeft?: ReactNode;
  statusRight?: ReactNode;
  viewControls?: StatusViewControl[];
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
  onZoomChange?: (zoom: number) => void;
}

export function AppShell({
  appId = "write",
  appName,
  appShortLabel: _appShortLabel,
  appIcon,
  accentColor,
  documentTitle,
  isDirty = false,
  theme = "light",
  onToggleTheme,
  darkCanvas = true,
  onSave,
  canSave = true,
  onUndo,
  canUndo = true,
  onRedo,
  canRedo = true,
  onNewWindow,
  quickAccessExtra,
  titleBarRight,
  tabs,
  activeTab,
  defaultTab,
  onTabChange,
  ribbonCollapsed,
  onRibbonCollapsedChange,
  onFileClick,
  fileButtonLabel = "Dosya",
  ribbonRight,
  recoveryBanner,
  recovery,
  topBar,
  children,
  backstage,
  statusBar,
  statusLeft,
  statusRight,
  viewControls,
  zoom,
  minZoom,
  maxZoom,
  zoomStep,
  onZoomChange,
}: AppShellProps) {
  const meta = VELTRO_APP_META[appId];
  const resolvedName = appName ?? meta.name;
  const resolvedAccent =
    theme === "cam-dark"
      ? VELTRO_CAM_DARK_ACCENTS[appId]
      : (accentColor ?? meta.accent);
  const resolvedTitle = documentTitle ?? meta.defaultTitle;

  const accentTokens = useMemo(
    () => deriveAccentTokens(resolvedAccent, theme),
    [resolvedAccent, theme]
  );

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    applyDarkCanvas(darkCanvas);
  }, [darkCanvas]);

  // Mirror per-app accent tokens onto <html> so content portaled to document.body
  // (dropdown popovers, modals, toasts) inherits the same accent as the shell.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const rootStyle = document.documentElement.style;
    for (const [name, value] of Object.entries(accentTokens)) {
      rootStyle.setProperty(name, value);
    }
  }, [accentTokens]);

  const shellStyle = accentTokens as CSSProperties;

  return (
    <div
      className="veltro-shell"
      data-theme={theme}
      data-dark-canvas={darkCanvas ? "true" : "false"}
      style={shellStyle}
    >
      <header className="veltro-titlebar">
        <div className="veltro-titlebar-left">
          <div className="veltro-app-badge">
            <span
              className={`veltro-app-badge-icon${appIcon ? "" : " veltro-app-badge-icon--svg"}`}
              aria-hidden="true"
            >
              {appIcon ?? <VeltroAppSvgBadge appId={appId} />}
            </span>
            <span>{resolvedName}</span>
          </div>

          <div className="veltro-qat" role="toolbar" aria-label="Hızlı Erişim Araç Çubuğu">
            {onSave ? (
              <button
                type="button"
                className="veltro-qat-btn"
                onClick={onSave}
                disabled={!canSave}
                title="Kaydet (Ctrl+S)"
                aria-label="Kaydet"
              >
                <Save size={14} strokeWidth={1.5} />
              </button>
            ) : null}

            {onUndo ? (
              <button
                type="button"
                className="veltro-qat-btn"
                onClick={onUndo}
                disabled={!canUndo}
                title="Geri Al (Ctrl+Z)"
                aria-label="Geri Al"
              >
                <Undo2 size={14} strokeWidth={1.5} />
              </button>
            ) : null}

            {onRedo ? (
              <button
                type="button"
                className="veltro-qat-btn"
                onClick={onRedo}
                disabled={!canRedo}
                title="Yinele (Ctrl+Y)"
                aria-label="Yinele"
              >
                <Redo2 size={14} strokeWidth={1.5} />
              </button>
            ) : null}

            {onNewWindow ? (
              <button
                type="button"
                className="veltro-qat-btn"
                onClick={onNewWindow}
                title="Yeni Pencere"
                aria-label="Yeni Pencere"
              >
                <AppWindow size={14} strokeWidth={1.5} />
              </button>
            ) : null}

            {onToggleTheme ? (() => {
              const nextTheme = getNextTheme(theme);
              const ThemeIcon =
                theme === "light"
                  ? Sun
                  : theme === "dark"
                    ? Moon
                    : theme === "cam-light"
                      ? Layers
                      : Contrast;
              return (
                <button
                  type="button"
                  className="veltro-qat-btn"
                  onClick={onToggleTheme}
                  title={`Tema: ${THEME_META[theme].label} → ${THEME_META[nextTheme].label}`}
                  aria-label={`Temayı değiştir: ${THEME_META[nextTheme].label}`}
                >
                  <ThemeIcon size={14} strokeWidth={1.5} />
                </button>
              );
            })() : null}

            {quickAccessExtra}
          </div>
        </div>

        <div className="veltro-titlebar-center">
          <span className="veltro-doc-title" title={resolvedTitle}>
            {resolvedTitle}
          </span>
          {isDirty ? (
            <span
              className="veltro-dirty-dot"
              title="Kaydedilmemiş değişiklikler"
              aria-label="Kaydedilmemiş değişiklikler"
            >
              •
            </span>
          ) : null}
        </div>

        <div className="veltro-titlebar-right">{titleBarRight}</div>
      </header>

      <Ribbon
        tabs={tabs}
        activeTab={activeTab}
        defaultTab={defaultTab}
        onTabChange={onTabChange}
        collapsed={ribbonCollapsed}
        onCollapsedChange={onRibbonCollapsedChange}
        onFileClick={onFileClick}
        fileButtonLabel={fileButtonLabel}
        rightSlot={ribbonRight}
      />

      {recoveryBanner ?? (recovery ? <RecoveryBanner {...recovery} /> : null)}

      {topBar}

      <main className="veltro-workspace">{children}</main>

      {statusBar ?? (
        <StatusBar
          left={statusLeft}
          right={statusRight}
          viewControls={viewControls}
          zoom={zoom}
          minZoom={minZoom}
          maxZoom={maxZoom}
          zoomStep={zoomStep}
          onZoomChange={onZoomChange}
        />
      )}

      {backstage}
    </div>
  );
}
