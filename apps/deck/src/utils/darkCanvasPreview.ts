import { isDarkTheme, type ThemeMode } from "@veltro/ui";

const DEFAULT_LIGHT_SLIDE_BACKGROUNDS = new Set([
  "",
  "#ffffff",
  "#fff",
  "#f8f9fa",
  "#fafafa",
]);

const DARK_CANVAS_DEFAULT_INK_MAP: Record<string, string> = {
  "#18181b": "#F3F2F1",
  "#242424": "#F3F2F1",
  "#52525b": "#B8BAC2",
  "#605e5c": "#B8BAC2",
};

/**
 * Resolves the on-screen editing surface color for a slide.
 * Never mutates slide state so `.pptx`, PDF export, print, and Presenter Mode stay faithful.
 */
export function resolveSlideEditorSurface(
  rawBackground: string | undefined,
  theme: ThemeMode,
  darkCanvas: boolean
): { backgroundColor: string; darkCanvasPreview: boolean } {
  const actual = rawBackground || "#FFFFFF";
  if (!isDarkTheme(theme) || !darkCanvas) {
    return { backgroundColor: actual, darkCanvasPreview: false };
  }
  const normalized = (rawBackground ?? "").trim().toLowerCase();
  if (!DEFAULT_LIGHT_SLIDE_BACKGROUNDS.has(normalized)) {
    return { backgroundColor: actual, darkCanvasPreview: false };
  }
  return {
    backgroundColor: theme === "cam-dark" ? "#1B1D24" : "#23252B",
    darkCanvasPreview: true,
  };
}

/**
 * Maps default dark slide text colors to legible light editing ink when the
 * on-screen slide canvas is darkened. Explicit accent or light colors pass through unchanged.
 */
export function resolveDarkPreviewTextColor(
  rawColor: string | null | undefined,
  darkCanvasPreview: boolean,
  hasOpaqueFill = false
): string {
  const base = rawColor ?? "#242424";
  if (!darkCanvasPreview || hasOpaqueFill) {
    return base;
  }
  return DARK_CANVAS_DEFAULT_INK_MAP[base.trim().toLowerCase()] ?? base;
}
