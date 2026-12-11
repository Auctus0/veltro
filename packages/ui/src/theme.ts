import { useCallback, useEffect, useState } from "react";
import type { ThemeMode, VeltroAppId } from "./types.ts";

export const VELTRO_UI_VERSION = "0.1.0";

export const THEME_MODES: readonly ThemeMode[] = ["light", "dark", "nokta-light", "nokta-dark"];

export const THEME_META: Record<
  ThemeMode,
  { label: string; shortLabel: string; description: string; isDark: boolean; isNokta: boolean }
> = {
  light: {
    label: "Açık",
    shortLabel: "Açık",
    description: "Standart açık kurumsal görünüm",
    isDark: false,
    isNokta: false,
  },
  dark: {
    label: "Koyu",
    shortLabel: "Koyu",
    description: "Standart koyu kurumsal görünüm",
    isDark: true,
    isNokta: false,
  },
  "nokta-light": {
    label: "Nokta Cam",
    shortLabel: "Cam",
    description: "Nokta Liquid Glass açık cam görünüm",
    isDark: false,
    isNokta: true,
  },
  "nokta-dark": {
    label: "Nokta Koyu",
    shortLabel: "Nokta Koyu",
    description: "Nokta Liquid Glass koyu cam görünüm",
    isDark: true,
    isNokta: true,
  },
};

export const VELTRO_ACCENTS: Record<VeltroAppId, string> = {
  write: "#185ABD",
  grid: "#107C41",
  deck: "#C43E1C",
} as const;

export const VELTRO_NOKTA_ACCENTS: Record<VeltroAppId, { light: string; dark: string }> = {
  write: { light: "#0A6CFF", dark: "#2563EB" },
  grid: { light: "#047857", dark: "#047857" },
  deck: { light: "#E11D48", dark: "#E11D48" },
} as const;

export function isDarkTheme(theme: ThemeMode): boolean {
  return theme === "dark" || theme === "nokta-dark";
}

export function isNoktaTheme(theme: ThemeMode): boolean {
  return theme === "nokta-light" || theme === "nokta-dark";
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
  const softAlpha = isDarkTheme(theme) ? 0.22 : theme === "nokta-light" ? 0.11 : 0.09;
  const focusAlpha = isDarkTheme(theme) ? 0.5 : theme === "nokta-light" ? 0.42 : 0.4;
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
    if (raw === "nokta") return "nokta-light";
    if (
      raw === "light" ||
      raw === "dark" ||
      raw === "nokta-light" ||
      raw === "nokta-dark"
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
