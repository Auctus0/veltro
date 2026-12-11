import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  type AppSettings,
  type CellEdit,
  type CellMutationResult,
  type ChartDataPayload,
  type ChartSpec,
  type GridCell,
  type RecentFileEntry,
  type RecoverySnapshot,
  type SelectionStats,
  type StylePatch,
  type WorkbookMeta,
} from "../types/grid.ts";
import { browserEngine } from "./browserEngine.ts";

const BROWSER_RECENT_KEY = "veltro-grid-browser-recent";
const BROWSER_SETTINGS_KEY = "veltro-grid-browser-settings";
const BROWSER_RECOVERY_KEY = "veltro-grid-browser-recovery";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Tarayıcı önizleme modunda depolama hatalarını yoksay
  }
}

export async function getInitialFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_initial_file");
}

export async function newWorkbook(): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.newWorkbook();
  return invoke<WorkbookMeta>("new_workbook");
}

export async function openXlsx(path: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    throw new Error("Tarayıcı önizleme modunda .xlsx dosya yolu doğrudan açılamaz.");
  }
  return invoke<WorkbookMeta>("open_xlsx", { path });
}

export async function saveXlsx(path: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    const blob = new Blob([JSON.stringify(browserEngine.serializeSnapshot(), null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.endsWith(".xlsx") ? `${path}.veltro.json` : `${path}.veltro.json`;
    a.click();
    URL.revokeObjectURL(url);
    return browserEngine.meta();
  }
  return invoke<WorkbookMeta>("save_xlsx", { path });
}

export async function importCsv(path: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    throw new Error("Tarayıcı önizleme modunda dosya seçici üzerinden CSV yükleyin.");
  }
  return invoke<WorkbookMeta>("import_csv", { path });
}

export async function importCsvFromBrowserFile(file: File): Promise<WorkbookMeta> {
  const text = await file.text();
  return browserEngine.importCsvText(file.name, text);
}

export async function exportCsv(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    const csv = browserEngine.exportCsvText();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.endsWith(".csv") ? path : `${path}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  await invoke<void>("export_csv", { path });
}

export async function exportPdf(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.print();
    return;
  }
  await invoke<void>("export_pdf", { path });
}

export async function getWorkbookMeta(): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.meta();
  return invoke<WorkbookMeta>("get_workbook_meta");
}

export async function setActiveSheet(idx: number): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.setActiveSheet(idx);
  return invoke<WorkbookMeta>("set_active_sheet", { idx });
}

export async function getViewport(
  sheet: number,
  r0: number,
  r1: number,
  c0: number,
  c1: number
): Promise<GridCell[]> {
  if (!isTauriRuntime()) return browserEngine.getViewport(sheet, r0, r1, c0, c1);
  return invoke<GridCell[]>("get_viewport", { sheet, r0, r1, c0, c1 });
}

export async function setCell(
  sheet: number,
  row: number,
  col: number,
  raw: string,
  vp?: [number, number, number, number]
): Promise<CellMutationResult> {
  if (!isTauriRuntime()) return browserEngine.setCell(sheet, row, col, raw, vp);
  return invoke<CellMutationResult>("set_cell", {
    sheet,
    row,
    col,
    raw,
    r0: vp?.[0] ?? null,
    r1: vp?.[1] ?? null,
    c0: vp?.[2] ?? null,
    c1: vp?.[3] ?? null,
  });
}

export async function setCellsBatch(
  sheet: number,
  edits: CellEdit[],
  vp?: [number, number, number, number]
): Promise<CellMutationResult> {
  if (!isTauriRuntime()) return browserEngine.setCellsBatch(sheet, edits, vp);
  return invoke<CellMutationResult>("set_cells_batch", {
    sheet,
    edits,
    r0: vp?.[0] ?? null,
    r1: vp?.[1] ?? null,
    c0: vp?.[2] ?? null,
    c1: vp?.[3] ?? null,
  });
}

export async function setRangeStyle(
  sheet: number,
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number,
  stylePatch: StylePatch
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    return browserEngine.setRangeStyle(sheet, startRow, startCol, endRow, endCol, stylePatch);
  }
  return invoke<WorkbookMeta>("set_range_style", {
    sheet,
    startRow,
    startCol,
    endRow,
    endCol,
    stylePatch,
  });
}

export async function mergeCells(
  sheet: number,
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    return browserEngine.mergeCells(sheet, startRow, startCol, endRow, endCol);
  }
  return invoke<WorkbookMeta>("merge_cells", { sheet, startRow, startCol, endRow, endCol });
}

export async function unmergeCells(
  sheet: number,
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    return browserEngine.unmergeCells(sheet, startRow, startCol, endRow, endCol);
  }
  return invoke<WorkbookMeta>("unmerge_cells", { sheet, startRow, startCol, endRow, endCol });
}

export async function setFreezePanes(
  sheet: number,
  rows: number,
  cols: number
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.setFreezePanes(sheet, rows, cols);
  return invoke<WorkbookMeta>("set_freeze_panes", { sheet, rows, cols });
}

export async function setColWidth(
  sheet: number,
  col: number,
  width: number
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.setColWidth(sheet, col, width);
  return invoke<WorkbookMeta>("set_col_width", { sheet, col, width });
}

export async function setRowHeight(
  sheet: number,
  row: number,
  height: number
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.setRowHeight(sheet, row, height);
  return invoke<WorkbookMeta>("set_row_height", { sheet, row, height });
}

export async function addSheet(name: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.addSheet(name);
  return invoke<WorkbookMeta>("add_sheet", { name });
}

export async function renameSheet(idx: number, name: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.renameSheet(idx, name);
  return invoke<WorkbookMeta>("rename_sheet", { idx, name });
}

export async function deleteSheet(idx: number): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.deleteSheet(idx);
  return invoke<WorkbookMeta>("delete_sheet", { idx });
}

export async function insertRows(sheet: number, row: number, count = 1): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.insertRows(sheet, row, count);
  return invoke<WorkbookMeta>("insert_rows", { sheet, row, count });
}

export async function deleteRows(sheet: number, row: number, count = 1): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.deleteRows(sheet, row, count);
  return invoke<WorkbookMeta>("delete_rows", { sheet, row, count });
}

export async function insertCols(sheet: number, col: number, count = 1): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.insertCols(sheet, col, count);
  return invoke<WorkbookMeta>("insert_cols", { sheet, col, count });
}

export async function deleteCols(sheet: number, col: number, count = 1): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.deleteCols(sheet, col, count);
  return invoke<WorkbookMeta>("delete_cols", { sheet, col, count });
}

export async function findEdgeCell(
  sheet: number,
  row: number,
  col: number,
  dr: number,
  dc: number
): Promise<[number, number]> {
  if (!isTauriRuntime()) return browserEngine.findEdgeCell(sheet, row, col, dr, dc);
  return invoke<[number, number]>("find_edge_cell", { sheet, row, col, dr, dc });
}

export async function sortRange(
  sheet: number,
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number,
  sortCol: number,
  ascending: boolean
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    return browserEngine.sortRange(sheet, startRow, startCol, endRow, endCol, sortCol, ascending);
  }
  return invoke<WorkbookMeta>("sort_range", {
    sheet,
    startRow,
    startCol,
    endRow,
    endCol,
    sortCol,
    ascending,
  });
}

export async function getColumnUniqueValues(sheet: number, col: number): Promise<string[]> {
  if (!isTauriRuntime()) return browserEngine.getColumnUniqueValues(sheet, col);
  return invoke<string[]>("get_column_unique_values", { sheet, col });
}

export async function applyFilter(
  sheet: number,
  col: number,
  allowedValues: string[]
): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.applyFilter(sheet, col, allowedValues);
  return invoke<WorkbookMeta>("apply_filter", { sheet, col, allowedValues });
}

export async function clearFilter(sheet: number): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.clearFilter(sheet);
  return invoke<WorkbookMeta>("clear_filter", { sheet });
}

export async function addChart(sheet: number, chartSpec: ChartSpec): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.addChart(sheet, chartSpec);
  return invoke<WorkbookMeta>("add_chart", { sheet, chartSpec });
}

export async function updateChart(sheet: number, chartSpec: ChartSpec): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.updateChart(sheet, chartSpec);
  return invoke<WorkbookMeta>("update_chart", { sheet, chartSpec });
}

export async function deleteChart(sheet: number, chartId: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.deleteChart(sheet, chartId);
  return invoke<WorkbookMeta>("delete_chart", { sheet, chartId });
}

export async function getChartData(sheet: number, rangeStr: string): Promise<ChartDataPayload> {
  if (!isTauriRuntime()) return browserEngine.getChartData(sheet, rangeStr);
  return invoke<ChartDataPayload>("get_chart_data", { sheet, rangeStr });
}

export async function getSelectionStats(
  sheet: number,
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number
): Promise<SelectionStats> {
  if (!isTauriRuntime()) {
    return browserEngine.getSelectionStats(sheet, startRow, startCol, endRow, endCol);
  }
  return invoke<SelectionStats>("get_selection_stats", {
    sheet,
    startRow,
    startCol,
    endRow,
    endCol,
  });
}

export async function undo(): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.undo();
  return invoke<WorkbookMeta>("undo");
}

export async function redo(): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) return browserEngine.redo();
  return invoke<WorkbookMeta>("redo");
}

export async function getRecentFiles(): Promise<RecentFileEntry[]> {
  if (!isTauriRuntime()) return readLocalJson<RecentFileEntry[]>(BROWSER_RECENT_KEY, []);
  return invoke<RecentFileEntry[]>("get_recent_files");
}

export async function removeRecentFile(path: string): Promise<RecentFileEntry[]> {
  if (!isTauriRuntime()) {
    const next = readLocalJson<RecentFileEntry[]>(BROWSER_RECENT_KEY, []).filter(
      (i) => i.path !== path
    );
    writeLocalJson(BROWSER_RECENT_KEY, next);
    return next;
  }
  return invoke<RecentFileEntry[]>("remove_recent_file", { path });
}

export async function getSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return readLocalJson<AppSettings>(BROWSER_SETTINGS_KEY, {
      theme: "light",
      ribbon_collapsed: false,
      autosave_interval_secs: 30,
      dark_canvas: true,
    });
  }
  return invoke<AppSettings>("get_settings");
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  if (!isTauriRuntime()) {
    writeLocalJson(BROWSER_SETTINGS_KEY, settings);
    return;
  }
  await invoke<void>("save_settings", { settings });
}

export async function saveRecovery(docId: string, title: string): Promise<void> {
  if (!isTauriRuntime()) {
    const snapshot: RecoverySnapshot = {
      doc_id: docId,
      app_id: "grid",
      original_path: null,
      title,
      updated_at: new Date().toISOString(),
      payload: browserEngine.serializeSnapshot(),
    };
    writeLocalJson(BROWSER_RECOVERY_KEY, [snapshot]);
    return;
  }
  await invoke<void>("save_recovery", { docId, title });
}

export async function checkRecovery(): Promise<RecoverySnapshot[]> {
  if (!isTauriRuntime()) return readLocalJson<RecoverySnapshot[]>(BROWSER_RECOVERY_KEY, []);
  return invoke<RecoverySnapshot[]>("check_recovery");
}

export async function clearRecovery(docId: string): Promise<void> {
  if (!isTauriRuntime()) {
    try {
      window.localStorage.removeItem(BROWSER_RECOVERY_KEY);
    } catch {
      // Yoksay
    }
    return;
  }
  await invoke<void>("clear_recovery", { docId });
}

export async function restoreRecovery(docId: string): Promise<WorkbookMeta> {
  if (!isTauriRuntime()) {
    const items = readLocalJson<RecoverySnapshot[]>(BROWSER_RECOVERY_KEY, []);
    const found = items.find((i) => i.doc_id === docId) ?? items[0];
    if (!found) return browserEngine.meta();
    return browserEngine.restoreSnapshot(found.payload);
  }
  return invoke<WorkbookMeta>("restore_recovery", { docId });
}

export async function openNewWindow(filePath?: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(window.location.href, "_blank");
    return;
  }
  await invoke<void>("open_new_window", { filePath: filePath ?? null });
}

export async function pickOpenSpreadsheetPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    title: "Çalışma Kitabı Aç",
    multiple: false,
    filters: [
      { name: "Tablo Dosyaları", extensions: ["xlsx", "csv"] },
      { name: "Excel Çalışma Kitabı", extensions: ["xlsx"] },
      { name: "CSV Dosyası", extensions: ["csv"] },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickImportCsvPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    title: "CSV İçe Aktar",
    multiple: false,
    filters: [{ name: "CSV Dosyası", extensions: ["csv"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveXlsxPath(defaultName = "Adsız Tablo.xlsx"): Promise<string | null> {
  if (!isTauriRuntime()) return defaultName;
  const selected = await saveDialog({
    title: "Çalışma Kitabını Kaydet",
    defaultPath: defaultName,
    filters: [{ name: "Excel Çalışma Kitabı", extensions: ["xlsx"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickExportCsvPath(defaultName = "Adsız Tablo.csv"): Promise<string | null> {
  if (!isTauriRuntime()) return defaultName;
  const selected = await saveDialog({
    title: "CSV Olarak Dışa Aktar",
    defaultPath: defaultName,
    filters: [{ name: "CSV Dosyası", extensions: ["csv"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickExportPdfPath(defaultName = "Adsız Tablo.pdf"): Promise<string | null> {
  if (!isTauriRuntime()) return defaultName;
  const selected = await saveDialog({
    title: "PDF Olarak Dışa Aktar",
    defaultPath: defaultName,
    filters: [{ name: "PDF Belgesi", extensions: ["pdf"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export interface FileAssociationResult {
  supported: boolean;
  registered: boolean;
  message: string;
}

export async function registerFileAssociations(): Promise<FileAssociationResult> {
  if (!isTauriRuntime()) {
    return {
      supported: false,
      registered: false,
      message: "Varsayılan uygulama kaydı yalnızca masaüstü uygulamasında desteklenir.",
    };
  }
  try {
    await invoke<unknown>("register_file_associations");
    return {
      supported: true,
      registered: true,
      message: "Veltro Grid, .xlsx ve .csv dosyaları için varsayılan uygulama olarak ayarlandı.",
    };
  } catch (err) {
    return {
      supported: false,
      registered: false,
      message:
        err instanceof Error ? err.message : "Dosya ilişkilendirmesi şu anda kullanılamıyor.",
    };
  }
}
