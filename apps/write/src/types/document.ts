import type { ThemeMode } from "@veltro/ui";

export type PageSize = "A4" | "Letter";

export type Orientation = "Portrait" | "Landscape";

export interface PageSetup {
  size: PageSize;
  orientation: Orientation;
  margin_top_mm: number;
  margin_bottom_mm: number;
  margin_left_mm: number;
  margin_right_mm: number;
}

export type TextAlign = "Left" | "Center" | "Right" | "Justify";

export interface TextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  font_family: string | null;
  font_size_pt: number | null;
  color: string | null;
  highlight: string | null;
  superscript?: boolean;
  subscript?: boolean;
  link?: string | null;
}

export interface DocTableCell {
  runs: TextRun[];
  align: TextAlign;
  background: string | null;
}

export interface DocTableRow {
  cells: DocTableCell[];
  is_header: boolean;
}

export type DocBlock =
  | {
      Paragraph: {
        heading_level: number | null;
        align: TextAlign;
        line_spacing: number;
        runs: TextRun[];
        blockquote?: boolean;
        horizontal_rule?: boolean;
        indent_level?: number;
      };
    }
  | { BulletList: { items: TextRun[][] } }
  | { OrderedList: { items: TextRun[][] } }
  | { Table: { rows: DocTableRow[] } }
  | {
      Image: {
        data_base64: string;
        mime: string;
        width_px: number;
        height_px: number;
        alt: string;
      };
    }
  | "PageBreak";

export interface WordDocument {
  page_setup: PageSetup;
  header_text: string;
  footer_text: string;
  show_page_numbers: boolean;
  blocks: DocBlock[];
}

export interface DocumentMetadata {
  page_setup: PageSetup;
  header_text: string;
  footer_text: string;
  show_page_numbers: boolean;
}

export interface RecentFileEntry {
  path: string;
  title: string;
  app_id: "write" | "grid" | "deck";
  opened_at: string;
}

export interface AppSettings {
  theme: ThemeMode;
  ribbon_collapsed: boolean;
  autosave_interval_secs: number;
  /** Darken the working surface in dark themes (display-only; defaults to true). */
  dark_canvas?: boolean;
}

export interface RecoverySnapshot {
  doc_id: string;
  app_id: "write" | "grid" | "deck";
  original_path: string | null;
  title: string;
  updated_at: string;
  payload: WordDocument;
}

export type MarginPresetId = "normal" | "narrow" | "wide" | "custom";

export function createDefaultPageSetup(): PageSetup {
  return {
    size: "A4",
    orientation: "Portrait",
    margin_top_mm: 25.4,
    margin_bottom_mm: 25.4,
    margin_left_mm: 25.4,
    margin_right_mm: 25.4,
  };
}

export function createDefaultWordDocument(): WordDocument {
  return {
    page_setup: createDefaultPageSetup(),
    header_text: "",
    footer_text: "",
    show_page_numbers: false,
    blocks: [],
  };
}

export function getPageDimensionsMm(setup: PageSetup): { widthMm: number; heightMm: number } {
  const [w, h] = setup.size === "Letter" ? [215.9, 279.4] : [210, 297];
  return setup.orientation === "Landscape"
    ? { widthMm: h, heightMm: w }
    : { widthMm: w, heightMm: h };
}
