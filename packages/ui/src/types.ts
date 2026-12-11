import type { ReactNode } from "react";

export type VeltroAppId = "write" | "grid" | "deck";

export type ThemeMode = "light" | "dark" | "nokta-light" | "nokta-dark";

export interface RibbonTab {
  id: string;
  label: string;
  content: ReactNode;
}

export interface RecentFileItem {
  path: string;
  name: string;
  lastOpened?: string;
}

export interface BackstageAction {
  id: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

export interface StatusViewControl {
  id: string;
  label: string;
  icon?: ReactNode;
  active?: boolean;
  onClick: () => void;
}

export interface ShortcutBinding {
  key: string;
  /** Matches Ctrl on Windows/Linux and Cmd on macOS when true. */
  mod?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  handler: (event: KeyboardEvent) => void;
  disabled?: boolean;
  /** Allow firing even while focus is inside an input/textarea/contentEditable. */
  allowInInputs?: boolean;
  preventDefault?: boolean;
}
