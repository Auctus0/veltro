import { useCallback, useEffect, useState } from "react";
import type { ThemeMode, VeltroAppId } from "./types.ts";

export const VELTRO_UI_VERSION = "0.1.0";

export const THEME_MODES: readonly ThemeMode[] = ["light", "dark", "cam-light", "cam-dark"];

export const THEME_META: Record<
  ThemeMode,
  { label: string; shortLabel: string; description: string; isDark: boolean; isGlass: boolean }
> = {
  light: {
    label: "Açık",
    shortLabel: "Açık",
    description: "Standart açık kurumsal görünüm",
    isDark: false,
    isGlass: false,
  },
  dark: {
    label: "Koyu",
    shortLabel: "Koyu",
    description: "Standart koyu kurumsal görünüm",
    isDark: true,
    isGlass: false,
  },
  "cam-light": {
    label: "Cam",
    shortLabel: "Cam",
    description: "Liquid Glass açık cam görünüm",
    isDark: false,
    isGlass: true,
  },
  "cam-dark": {
    label: "Cam Koyu",
    shortLabel: "Cam Koyu",
    description: "Liquid Glass koyu cam görünüm",
    isDark: true,
    isGlass: true,
  },
};

export const VELTRO_ACCENTS: Record<VeltroAppId, string> = {
  write: "#185ABD",
  grid: "#107C41",
  deck: "#C43E1C",
} as const;

export const VELTRO_CAM_DARK_ACCENTS: Record<VeltroAppId, string> = {
  write: "#3B82F6",
  grid: "#1E9E5A",
  deck: "#DC5A38",
} as const;

export function isDarkTheme(theme: ThemeMode): boolean {
  return theme === "dark" || theme === "cam-dark";
}

export function isCamTheme(theme: ThemeMode): boolean {
  return theme === "cam-light" || theme === "cam-dark";
}

export function getNextTheme(theme: ThemeMode): ThemeMode {
  const index = THEME_MODES.indexOf(theme);
  return THEME_MODES[(index + 1) % THEME_MODES.length];
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function adjustHexBrightness(hex: string, factor: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  const toChannel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value * factor)))
      .toString(16)
      .padStart(2, "0");
  return `#${toChannel(rgb[0])}${toChannel(rgb[1])}${toChannel(rgb[2])}`;
}

export function deriveAccentTokens(accentHex: string, theme: ThemeMode): Record<string, string> {
  const rgb = parseHexRgb(accentHex);
  const softAlpha = isDarkTheme(theme) ? 0.22 : theme === "cam-light" ? 0.11 : 0.09;
  const focusAlpha = isDarkTheme(theme) ? 0.5 : theme === "cam-light" ? 0.42 : 0.4;
  return {
    "--veltro-accent": accentHex,
    "--veltro-accent-hover": adjustHexBrightness(accentHex, 0.88),
    "--veltro-accent-pressed": adjustHexBrightness(accentHex, 0.76),
    "--veltro-accent-soft": rgb
      ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${softAlpha})`
      : accentHex,
    "--veltro-focus-ring": rgb
      ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${focusAlpha})`
      : accentHex,
  };
}

export const VELTRO_APP_META: Record<
  VeltroAppId,
  { name: string; shortLabel: string; accent: string; defaultTitle: string; newLabel: string }
> = {
  write: {
    name: "Veltro Write",
    shortLabel: "W",
    accent: VELTRO_ACCENTS.write,
    defaultTitle: "Adsız Belge",
    newLabel: "Yeni Belge",
  },
  grid: {
    name: "Veltro Grid",
    shortLabel: "G",
    accent: VELTRO_ACCENTS.grid,
    defaultTitle: "Adsız Tablo",
    newLabel: "Yeni Tablo",
  },
  deck: {
    name: "Veltro Deck",
    shortLabel: "D",
    accent: VELTRO_ACCENTS.deck,
    defaultTitle: "Adsız Sunum",
    newLabel: "Yeni Sunum",
  },
};

export function applyTheme(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = isDarkTheme(theme) ? "dark" : "light";
  }
}

export function getStoredTheme(storageKey = "veltro-theme", fallback: ThemeMode = "light"): ThemeMode {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === "cam" || raw === "nokta" || raw === "nokta-light") return "cam-light";
    if (raw === "nokta-dark") return "cam-dark";
    if (
      raw === "light" ||
      raw === "dark" ||
      raw === "cam-light" ||
      raw === "cam-dark"
    ) {
      return raw;
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return fallback;
}

export function useTheme(initialTheme?: ThemeMode, storageKey = "veltro-theme") {
  const [theme, setThemeState] = useState<ThemeMode>(() =>
    initialTheme ?? getStoredTheme(storageKey, "light")
  );

  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(storageKey, theme);
    } catch {
      // Ignore storage write errors
    }
  }, [theme, storageKey]);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => getNextTheme(prev));
  }, []);

  return { theme, setTheme: setThemeState, toggleTheme } as const;
}

/* --------------------------------------------------------------------------
   Dark working surface ("Koyu Sayfa / Koyu Tuval")
   Display-only preference: darkens the document page, grid, or slide canvas
   while a dark theme is active. Never affects saved files, PDF, or printing.
   -------------------------------------------------------------------------- */

export const DARK_CANVAS_STORAGE_KEY = "veltro-dark-canvas";

export function getStoredDarkCanvas(
  storageKey = DARK_CANVAS_STORAGE_KEY,
  fallback = true
): boolean {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return fallback;
}

export function applyDarkCanvas(enabled: boolean): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-dark-canvas", enabled ? "true" : "false");
  }
}

/** True when the working surface should actually render dark (dark theme + preference on). */
export function isDarkCanvasActive(theme: ThemeMode, darkCanvas: boolean): boolean {
  return isDarkTheme(theme) && darkCanvas;
}

export function useDarkCanvas(initialValue?: boolean, storageKey = DARK_CANVAS_STORAGE_KEY) {
  const [darkCanvas, setDarkCanvasState] = useState<boolean>(() =>
    initialValue ?? getStoredDarkCanvas(storageKey, true)
  );

  useEffect(() => {
    applyDarkCanvas(darkCanvas);
    try {
      window.localStorage.setItem(storageKey, darkCanvas ? "true" : "false");
    } catch {
      // Ignore storage write errors
    }
  }, [darkCanvas, storageKey]);

  const toggleDarkCanvas = useCallback(() => {
    setDarkCanvasState((prev) => !prev);
  }, []);

  return { darkCanvas, setDarkCanvas: setDarkCanvasState, toggleDarkCanvas } as const;
}
