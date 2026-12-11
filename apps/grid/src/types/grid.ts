import type { ThemeMode } from "@veltro/ui";

export type ValueType = "Empty" | "Number" | "Text" | "Bool" | "Error";

export type HorizontalAlign = "General" | "Left" | "Center" | "Right";
export type VerticalAlign = "Top" | "Middle" | "Bottom";

export type CurrencySymbol = "Try" | "Usd" | "Eur" | { Custom: string };

export type DateFormat =
  | "DdMmYyyyDot"
  | "YyyyMmDd"
  | "MmDdYyyy"
  | "DdMmYyyySlash"
  | "DateTimeDot";

export type NumberFormat =
  | "General"
  | { Number: { decimals: number; thousands_sep: boolean } }
  | { Currency: { symbol: CurrencySymbol; decimals: number } }
  | { Percentage: { decimals: number } }
  | { Date: { format: DateFormat } }
  | { Scientific: { decimals: number } };

export interface CellBorders {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
  color: string | null;
}

export interface CellStyle {
  font_family: string;
  font_size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  text_color: string | null;
  fill_color: string | null;
  h_align: HorizontalAlign;
  v_align: VerticalAlign;
  wrap_text: boolean;
  number_format: NumberFormat;
  borders: CellBorders;
}

export interface StylePatch {
  font_family?: string;
  font_size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  text_color?: string | null;
  fill_color?: string | null;
  h_align?: HorizontalAlign;
  v_align?: VerticalAlign;
  wrap_text?: boolean;
  number_format?: NumberFormat;
  borders?: CellBorders;
}

export interface GridCell {
  row: number;
  col: number;
  raw: string;
  display: string;
  value: unknown;
  value_type: ValueType;
  is_error: boolean;
  style: CellStyle;
}

export interface CellRange {
  start_row: number;
  start_col: number;
  end_row: number;
  end_col: number;
}

export type ChartType = "Bar" | "Line" | "Pie";

export interface ChartSpec {
  id: string;
  chart_type: ChartType;
  title: string;
  data_range: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ActiveFilterState {
  header_row: number;
  start_col: number;
  end_col: number;
  end_row: number;
  col_filters: Record<number, string[]>;
}

export interface SheetMeta {
  name: string;
  freeze_rows: number;
  freeze_cols: number;
  col_widths: Record<number, number>;
  row_heights: Record<number, number>;
  merges: CellRange[];
  charts: ChartSpec[];
  hidden_rows: number[];
  active_filter: ActiveFilterState | null;
  used_max_row: number;
  used_max_col: number;
}

export interface WorkbookMeta {
  sheets: SheetMeta[];
  active_sheet: number;
  dirty: boolean;
  file_path: string | null;
  can_undo: boolean;
  can_redo: boolean;
}

export interface CellMutationResult {
  meta: WorkbookMeta;
  cells: GridCell[];
}

export interface CellEdit {
  row: number;
  col: number;
  raw: string;
}

export interface SelectionStats {
  count: number;
  numeric_count: number;
  sum: number;
  average: number | null;
  min: number | null;
  max: number | null;
}

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartDataPayload {
  range: string;
  categories: string[];
  series: ChartSeries[];
}

export interface RecentFileEntry {
  app_id: "write" | "grid" | "deck";
  path: string;
  title: string;
  last_opened: string;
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
  payload: unknown;
}

export const GRID_MAX_ROWS = 1_048_576;
export const GRID_MAX_COLS = 16_384;
export const DEFAULT_COL_WIDTH = 104;
export const DEFAULT_ROW_HEIGHT = 24;

export function createDefaultCellStyle(): CellStyle {
  return {
    font_family: "Calibri",
    font_size: 11,
    bold: false,
    italic: false,
    underline: false,
    text_color: null,
    fill_color: null,
    h_align: "General",
    v_align: "Bottom",
    wrap_text: false,
    number_format: "General",
    borders: {
      top: false,
      bottom: false,
      left: false,
      right: false,
      color: null,
    },
  };
}

export function colToLetters(col: number): string {
  let c = col;
  let result = "";
  while (c >= 0) {
    result = String.fromCharCode(65 + (c % 26)) + result;
    c = Math.floor(c / 26) - 1;
  }
  return result;
}

export function lettersToCol(letters: string): number | null {
  const clean = letters.trim().toUpperCase();
  if (!clean || !/^[A-Z]{1,3}$/.test(clean)) return null;
  let col = 0;
  for (let i = 0; i < clean.length; i++) {
    col = col * 26 + (clean.charCodeAt(i) - 64);
  }
  const idx = col - 1;
  return idx >= 0 && idx < 16_384 ? idx : null;
}

export function toA1(row: number, col: number): string {
  return `${colToLetters(col)}${row + 1}`;
}

export function parseA1(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const col = lettersToCol(m[1]);
  const row1 = Number(m[2]);
  if (col === null || !Number.isInteger(row1) || row1 < 1 || row1 > 1_048_576) {
    return null;
  }
  return { row: row1 - 1, col };
}

export function parseRangeA1(ref: string): CellRange | null {
  const parts = ref.trim().split(":");
  if (parts.length === 1) {
    const single = parseA1(parts[0]);
    if (!single || single.row >= GRID_MAX_ROWS || single.col >= GRID_MAX_COLS) {
      return null;
    }
    return {
      start_row: single.row,
      start_col: single.col,
      end_row: single.row,
      end_col: single.col,
    };
  }
  if (parts.length === 2) {
    const start = parseA1(parts[0]);
    const end = parseA1(parts[1]);
    if (
      !start ||
      !end ||
      start.row >= GRID_MAX_ROWS ||
      start.col >= GRID_MAX_COLS ||
      end.row >= GRID_MAX_ROWS ||
      end.col >= GRID_MAX_COLS
    ) {
      return null;
    }
    return normalizeRange({
      start_row: start.row,
      start_col: start.col,
      end_row: end.row,
      end_col: end.col,
    });
  }
  return null;
}

export function normalizeRange(range: CellRange): CellRange {
  return {
    start_row: Math.min(range.start_row, range.end_row),
    start_col: Math.min(range.start_col, range.end_col),
    end_row: Math.max(range.start_row, range.end_row),
    end_col: Math.max(range.start_col, range.end_col),
  };
}

export function formatRangeA1(range: CellRange): string {
  const n = normalizeRange(range);
  if (n.start_row === n.end_row && n.start_col === n.end_col) {
    return toA1(n.start_row, n.start_col);
  }
  return `${toA1(n.start_row, n.start_col)}:${toA1(n.end_row, n.end_col)}`;
}

export function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}
