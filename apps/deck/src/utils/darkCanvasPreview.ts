import {
  isDarkTheme,
  mapBorderForDarkCanvas,
  mapFillForDarkCanvas,
  mapTextForDarkCanvas,
  parseCssColor,
  relativeLuminance,
  type ThemeMode,
} from "@veltro/ui";

const DEFAULT_WHITE_SLIDE_BACKGROUNDS = new Set([
  "",
  "#ffffff",
  "#fff",
  "#f8f9fa",
  "#fafafa",
]);

function isOpaqueCssFill(fill: string | null | undefined): fill is string {
  if (!fill) return false;
  const normalized = fill.trim().toLowerCase();
  return normalized !== "" && normalized !== "none" && normalized !== "transparent";
}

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
  const darkSurface = theme === "cam-dark" ? "#1B1D24" : "#23252B";
  const normalized = (rawBackground ?? "").trim().toLowerCase();
  if (DEFAULT_WHITE_SLIDE_BACKGROUNDS.has(normalized)) {
    return {
      backgroundColor: darkSurface,
      darkCanvasPreview: true,
    };
  }
  const parsed = parseCssColor(actual);
  if (parsed && relativeLuminance(parsed) >= 0.72) {
    return {
      backgroundColor: mapFillForDarkCanvas(actual, darkSurface),
      darkCanvasPreview: true,
    };
  }
  return { backgroundColor: actual, darkCanvasPreview: false };
}

/**
 * Adapts default-light shape, textbox, or table cell fills on a darkened editing canvas
 * while leaving darker branded fills, Presenter Mode, `.pptx`, PDF, and print untouched.
 */
export function resolveDarkPreviewFillColor(
  rawFill: string | null | undefined,
  darkCanvasPreview: boolean,
  surfaceBg = "#1B1D24"
): string | null {
  if (!isOpaqueCssFill(rawFill)) return null;
  if (!darkCanvasPreview) return rawFill;
  const parsed = parseCssColor(rawFill);
  if (!parsed) return rawFill;
  if (relativeLuminance(parsed) >= 0.45) {
    return mapFillForDarkCanvas(rawFill, surfaceBg);
  }
  return rawFill;
}

/**
 * Adapts shape, textbox, and table cell strokes for visibility on a darkened editing canvas.
 */
export function resolveDarkPreviewBorderColor(
  rawBorder: string | null | undefined,
  darkCanvasPreview: boolean,
  surfaceBg = "#1B1D24"
): string | null {
  if (!isOpaqueCssFill(rawBorder)) return null;
  if (!darkCanvasPreview) return rawBorder;
  return mapBorderForDarkCanvas(rawBorder, surfaceBg);
}

/**
 * Maps slide text colors using the shared perceptual WCAG engine when the
 * on-screen slide canvas is darkened, ensuring >= 4.5:1 contrast against `effectiveBg`.
 */
export function resolveDarkPreviewTextColor(
  rawColor: string | null | undefined,
  darkCanvasPreview: boolean,
  effectiveBg = "#1B1D24"
): string {
  if (!darkCanvasPreview) {
    return rawColor ?? "#242424";
  }
  return mapTextForDarkCanvas(rawColor, effectiveBg);
}
