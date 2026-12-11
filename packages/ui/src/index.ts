export const VELTRO_UI_VERSION = "0.1.0";

export const VELTRO_ACCENTS = {
  write: "#2563EB",
  grid: "#059669",
  deck: "#EA580C",
} as const;

export type VeltroAppId = keyof typeof VELTRO_ACCENTS;
