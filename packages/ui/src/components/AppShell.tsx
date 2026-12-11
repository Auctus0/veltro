import { useEffect, type CSSProperties, type ReactNode } from "react";
import { AppWindow, Moon, Redo2, Save, Sun, Undo2 } from "lucide-react";
import { applyTheme, deriveAccentTokens, VELTRO_APP_META } from "../theme.ts";
import type { RibbonTab, StatusViewControl, ThemeMode, VeltroAppId } from "../types.ts";
import { RecoveryBanner, type RecoveryBannerProps } from "./RecoveryBanner.tsx";
import { Ribbon } from "./Ribbon.tsx";
import { StatusBar } from "./StatusBar.tsx";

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
  appShortLabel,
  appIcon,
  accentColor,
  documentTitle,
  isDirty = false,
  theme = "light",
  onToggleTheme,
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
  const resolvedShort = appShortLabel ?? meta.shortLabel;
  const resolvedAccent = accentColor ?? meta.accent;
  const resolvedTitle = documentTitle ?? meta.defaultTitle;

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const shellStyle = deriveAccentTokens(resolvedAccent, theme) as CSSProperties;

  return (
    <div className="veltro-shell" data-theme={theme} style={shellStyle}>
      <header className="veltro-titlebar">
        <div className="veltro-titlebar-left">
          <div className="veltro-app-badge">
            <span className="veltro-app-badge-icon" aria-hidden="true">
              {appIcon ?? resolvedShort}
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

            {onToggleTheme ? (
              <button
                type="button"
                className="veltro-qat-btn"
                onClick={onToggleTheme}
                title={theme === "light" ? "Koyu Tema" : "Açık Tema"}
                aria-label={theme === "light" ? "Koyu Temaya Geç" : "Açık Temaya Geç"}
              >
                {theme === "light" ? (
                  <Moon size={14} strokeWidth={1.5} />
                ) : (
                  <Sun size={14} strokeWidth={1.5} />
                )}
              </button>
            ) : null}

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
