export interface RgbColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

const DEFAULT_DARK_SURFACE = "#1C1E24";
const MIN_TEXT_CONTRAST = 4.5;
const TARGET_TEXT_CONTRAST = 4.55;
const MIN_BORDER_CONTRAST = 3.0;
const TARGET_BORDER_CONTRAST = 3.05;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampByte(value: number): number {
  return Math.round(clamp(value, 0, 255));
}

export function formatHex(color: RgbColor): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

/**
 * Parses CSS color strings (#RGB, #RRGGBB, #RRGGBBAA, rgb(...), rgba(...)).
 * Returns null for empty, "transparent", "none", "auto", or invalid inputs.
 */
export function parseCssColor(input: string | null | undefined): RgbColor | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (
    lower === "transparent" ||
    lower === "none" ||
    lower === "inherit" ||
    lower === "initial" ||
    lower === "unset" ||
    lower === "auto" ||
    lower === "automatic"
  ) {
    return null;
  }

  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
      };
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
      };
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      const a = parseInt(hex.slice(6, 8), 16) / 255;
      if (a <= 0.001) return null;
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a,
      };
    }
    return null;
  }

  const rgbMatch = /^rgba?\((.+)\)$/i.exec(trimmed);
  if (rgbMatch) {
    const body = rgbMatch[1].trim();
    // Support both comma-separated and CSS Color 4 space/slash syntax
    const [colorPart, alphaPart] = body.split("/").map((s) => s.trim());
    const parts = colorPart.includes(",")
      ? colorPart.split(",").map((s) => s.trim())
      : colorPart.split(/\s+/).map((s) => s.trim());

    if (parts.length < 3) return null;
    const parseChannel = (token: string): number => {
      if (token.endsWith("%")) {
        const pct = parseFloat(token.slice(0, -1));
        return Number.isFinite(pct) ? clampByte((pct / 100) * 255) : NaN;
      }
      const num = parseFloat(token);
      return Number.isFinite(num) ? clampByte(num) : NaN;
    };

    const r = parseChannel(parts[0]);
    const g = parseChannel(parts[1]);
    const b = parseChannel(parts[2]);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;

    let a: number | undefined;
    const rawAlpha = alphaPart ?? parts[3];
    if (rawAlpha !== undefined) {
      const parsedA = rawAlpha.endsWith("%")
        ? parseFloat(rawAlpha.slice(0, -1)) / 100
        : parseFloat(rawAlpha);
      if (!Number.isFinite(parsedA)) return null;
      if (parsedA <= 0.001) return null;
      a = clamp(parsedA, 0, 1);
    }
    return a !== undefined ? { r, g, b, a } : { r, g, b };
  }

  return null;
}

export function rgbToHsl(r: number, g: number, b: number): HslColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return { h: 0, s: 0, l };
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h = (h * 60) % 360;
  if (h < 0) h += 360;

  return { h, s, l };
}

export function hslToRgb(h: number, s: number, l: number): RgbColor {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);

  if (sat === 0) {
    const v = clampByte(light * 255);
    return { r: v, g: v, b: v };
  }

  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const hk = hue / 360;

  const hueToRgb = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  return {
    r: clampByte(hueToRgb(hk + 1 / 3) * 255),
    g: clampByte(hueToRgb(hk) * 255),
    b: clampByte(hueToRgb(hk - 1 / 3) * 255),
  };
}

function toRgbOrDefault(color: string | RgbColor, fallbackHex = DEFAULT_DARK_SURFACE): RgbColor {
  if (typeof color !== "string") return color;
  return parseCssColor(color) ?? parseCssColor(fallbackHex) ?? { r: 28, g: 30, b: 36 };
}

/**
 * WCAG 2.1 relative luminance in [0, 1].
 */
export function relativeLuminance(color: string | RgbColor): number {
  const rgb = toRgbOrDefault(color);
  const linearize = (channel: number): number => {
    const c = clamp(channel, 0, 255) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * linearize(rgb.r) +
    0.7152 * linearize(rgb.g) +
    0.0722 * linearize(rgb.b)
  );
}

/**
 * WCAG 2.1 contrast ratio in [1, 21].
 */
export function contrastRatio(fg: string | RgbColor, bg: string | RgbColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function adjustLightnessForContrast(
  h: number,
  s: number,
  startL: number,
  bgRgb: RgbColor,
  minRatio: number,
  direction: "up" | "down"
): RgbColor {
  let lo = direction === "up" ? startL : 0.02;
  let hi = direction === "up" ? 0.98 : startL;
  let best = hslToRgb(h, s, direction === "up" ? hi : lo);

  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = hslToRgb(h, s, mid);
    const ratio = contrastRatio(candidate, bgRgb);
    if (ratio >= minRatio) {
      best = candidate;
      if (direction === "up") {
        hi = mid;
      } else {
        lo = mid;
      }
    } else if (direction === "up") {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return best;
}

/**
 * Adapts a cell, shape, or table fill color for a darkened editing canvas while
 * preserving hue identity and avoiding harsh naive RGB inversion.
 */
export function mapFillForDarkCanvas(
  rawFill: string | null | undefined,
  darkSurfaceBg = DEFAULT_DARK_SURFACE
): string {
  const parsed = parseCssColor(rawFill);
  if (!parsed) return darkSurfaceBg;

  const { h, s, l } = rgbToHsl(parsed.r, parsed.g, parsed.b);
  const bgRgb = toRgbOrDefault(darkSurfaceBg);
  const bgHsl = rgbToHsl(bgRgb.r, bgRgb.g, bgRgb.b);

  if (s < 0.08) {
    // Smooth lightness inversion into [0.13, 0.85]: white/light grays become calm charcoal surfaces.
    const invL = clamp(0.16 + (1 - l) * (0.85 - 0.16), 0.13, 0.85);
    const tintS = invL < 0.35 && bgHsl.s > 0.04 ? Math.min(0.08, bgHsl.s * 0.65) : 0;
    const tintH = tintS > 0 ? bgHsl.h : 0;
    return formatHex(hslToRgb(tintH, tintS, invL));
  }

  // Chromatic fills: preserve Hue, dampen saturation, map lightness into [0.18, 0.36].
  const mappedS = clamp(s * 0.78, 0.08, 0.78);
  let mappedL =
    l >= 0.5
      ? 0.32 - ((l - 0.5) / 0.5) * 0.12
      : 0.18 + (l / 0.5) * 0.14;
  mappedL = clamp(mappedL, 0.18, 0.36);

  let candidate = hslToRgb(h, mappedS, mappedL);
  // Keep high-luminance hues (yellow/lime/cyan) comfortable and >= 4.5:1 below light text.
  while (relativeLuminance(candidate) > 0.135 && mappedL > 0.18) {
    mappedL = Math.max(0.18, mappedL - 0.02);
    candidate = hslToRgb(h, mappedS, mappedL);
  }

  return formatHex(candidate);
}

/**
 * Adapts Word-style text highlighter colors for a dark page surface so highlighted
 * runs stay hue-true (e.g. yellow -> warm amber-gold) and keep >= 4.5:1 text contrast.
 */
export function mapHighlightForDarkCanvas(
  rawHighlight: string | null | undefined,
  darkSurfaceBg = DEFAULT_DARK_SURFACE
): string {
  const parsed = parseCssColor(rawHighlight);
  if (!parsed) return darkSurfaceBg;

  const { h, s, l } = rgbToHsl(parsed.r, parsed.g, parsed.b);
  if (s < 0.08) {
    return mapFillForDarkCanvas(rawHighlight, darkSurfaceBg);
  }

  // Warm pure highlighter yellows slightly toward amber-gold (~#6E5A14) for comfort on dark pages.
  const effectiveHue = h >= 52 && h <= 68 && s > 0.6 ? 47 : h;
  let mappedS = clamp(s * 0.69, 0.35, 0.72);
  let mappedL = clamp(0.32 - (l - 0.4) * 0.12, 0.24, 0.34);

  let candidate = hslToRgb(effectiveHue, mappedS, mappedL);
  while (relativeLuminance(candidate) > 0.135 && mappedL > 0.24) {
    mappedL = Math.max(0.24, mappedL - 0.015);
    candidate = hslToRgb(effectiveHue, mappedS, mappedL);
  }
  while (relativeLuminance(candidate) > 0.135 && mappedS > 0.45) {
    mappedS = Math.max(0.45, mappedS - 0.04);
    candidate = hslToRgb(effectiveHue, mappedS, mappedL);
  }

  return formatHex(candidate);
}

/**
 * Adapts foreground text color for legibility against `effectiveBg` (dark sheet,
 * darkened cell fill, or mapped highlight) with a guaranteed WCAG >= 4.5:1 contrast ratio.
 */
export function mapTextForDarkCanvas(
  rawText: string | null | undefined,
  effectiveBg = DEFAULT_DARK_SURFACE
): string {
  const bgRgb = toRgbOrDefault(effectiveBg);
  const bgLum = relativeLuminance(bgRgb);
  const isBgDark = bgLum < 0.35;

  const parsed = parseCssColor(rawText);
  let candidateRgb: RgbColor;
  let h = 0;
  let s = 0;
  let l = isBgDark ? 0.92 : 0.1;

  if (!parsed) {
    candidateRgb = isBgDark ? { r: 234, g: 234, b: 234 } : { r: 26, g: 26, b: 26 };
    l = isBgDark ? 0.918 : 0.102;
  } else {
    const hsl = rgbToHsl(parsed.r, parsed.g, parsed.b);
    h = hsl.h;
    s = hsl.s;
    l = hsl.l;

    if (s < 0.1 && l < 0.45 && isBgDark) {
      const mappedL = clamp(1 - l * 0.88, 0.58, 0.93);
      candidateRgb = hslToRgb(h, s, mappedL);
      l = mappedL;
    } else {
      candidateRgb = parsed;
    }
  }

  if (contrastRatio(candidateRgb, bgRgb) < MIN_TEXT_CONTRAST) {
    const whiteRatio = contrastRatio({ r: 255, g: 255, b: 255 }, bgRgb);
    const blackRatio = contrastRatio({ r: 0, g: 0, b: 0 }, bgRgb);
    const direction: "up" | "down" =
      isBgDark || whiteRatio > blackRatio ? "up" : "down";

    candidateRgb = adjustLightnessForContrast(
      h,
      s,
      l,
      bgRgb,
      TARGET_TEXT_CONTRAST,
      direction
    );

    if (contrastRatio(candidateRgb, bgRgb) < MIN_TEXT_CONTRAST) {
      candidateRgb =
        whiteRatio >= blackRatio
          ? { r: 255, g: 255, b: 255 }
          : { r: 0, g: 0, b: 0 };
    }
  }

  return formatHex(candidateRgb);
}

/**
 * Adapts cell and shape borders for dark-canvas editing so black/charcoal strokes
 * become crisp medium-light grays and dark chromatic strokes achieve >= 3.0:1 contrast.
 */
export function mapBorderForDarkCanvas(
  rawBorder: string | null | undefined,
  darkSurfaceBg = DEFAULT_DARK_SURFACE
): string {
  const bgRgb = toRgbOrDefault(darkSurfaceBg);
  const parsed = parseCssColor(rawBorder);

  if (!parsed) {
    const fallback = { r: 156, g: 163, b: 175 }; // #9CA3AF
    if (contrastRatio(fallback, bgRgb) >= MIN_BORDER_CONTRAST) {
      return formatHex(fallback);
    }
    return formatHex(
      adjustLightnessForContrast(218, 0.11, 0.65, bgRgb, TARGET_BORDER_CONTRAST, "up")
    );
  }

  const { s, l } = rgbToHsl(parsed.r, parsed.g, parsed.b);
  let candidateRgb: RgbColor;

  if (s < 0.1 && l < 0.45) {
    const mappedL = clamp(0.65 + (l / 0.45) * 0.08, 0.62, 0.76);
    candidateRgb = hslToRgb(220, 0.08, mappedL);
  } else {
    candidateRgb = parsed;
  }

  if (contrastRatio(candidateRgb, bgRgb) < MIN_BORDER_CONTRAST) {
    const bgLum = relativeLuminance(bgRgb);
    const direction: "up" | "down" = bgLum < 0.35 ? "up" : "down";
    const curHsl = rgbToHsl(candidateRgb.r, candidateRgb.g, candidateRgb.b);
    candidateRgb = adjustLightnessForContrast(
      curHsl.h,
      curHsl.s,
      curHsl.l,
      bgRgb,
      TARGET_BORDER_CONTRAST,
      direction
    );
  }

  return formatHex(candidateRgb);
}
