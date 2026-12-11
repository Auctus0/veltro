import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownZA,
  ArrowUpAZ,
  BarChart3,
  Bold,
  BookOpen,
  Calculator,
  ClipboardCopy,
  ClipboardPaste,
  Columns3,
  Contrast,
  Eye,
  FileSpreadsheet,
  Filter,
  FilterX,
  Grid3x3,
  Italic,
  Layers,
  LineChart,
  Moon,
  MoonStar,
  PaintBucket,
  Percent,
  PieChart,
  Rows3,
  Scissors,
  Snowflake,
  Sun,
  TableProperties,
  Trash2,
  Underline,
  Upload,
} from "lucide-react";
import {
  AppShell,
  ColorPicker,
  FileBackstage,
  FontPicker,
  FontSizePicker,
  isDarkTheme,
  mapFillForDarkCanvas,
  mapTextForDarkCanvas,
  RibbonButton,
  RibbonDivider,
  RibbonDropdown,
  RibbonGroup,
  useDarkCanvas,
  useShortcuts,
  useTheme,
  useToast,
  type RecentFileItem,
  type RibbonTab,
} from "@veltro/ui";
import { CanvasGrid } from "./components/CanvasGrid.tsx";
import { ChartDialogModal } from "./components/ChartDialogModal.tsx";
import { ChartOverlayCard } from "./components/ChartOverlay.tsx";
import { FilterPopover } from "./components/FilterPopover.tsx";
import { FormulaHelpModal } from "./components/FormulaHelpModal.tsx";
import { SheetTabsBar } from "./components/SheetTabsBar.tsx";
import * as api from "./tauri/commands.ts";
import {
  cellKey,
  colToLetters,
  createDefaultCellStyle,
  formatRangeA1,
  GRID_MAX_COLS,
  GRID_MAX_ROWS,
  normalizeRange,
  parseRangeA1,
  toA1,
  type CellBorders,
  type CellEdit,
  type CellRange,
  type ChartDataPayload,
  type ChartSpec,
  type ChartType,
  type GridCell,
  type NumberFormat,
  type RecentFileEntry,
  type RecoverySnapshot,
  type SelectionStats,
  type StylePatch,
  type WorkbookMeta,
} from "./types/grid.ts";

const GRID_CORPORATE_ACCENT = "#107C41";

function fileNameFromPath(path: string | null): string {
  if (!path) return "Adsız Tablo";
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || "Adsız Tablo";
}

function formatNumberTr(n: number): string {
  return new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 4 }).format(n);
}

export default function App() {
  const { theme, setTheme, toggleTheme } = useTheme("light", "veltro-grid-theme");
  const { darkCanvas, setDarkCanvas } = useDarkCanvas();
  const { showToast } = useToast();

  const [meta, setMeta] = useState<WorkbookMeta | null>(null);
  const [cellsMap, setCellsMap] = useState<Map<string, GridCell>>(new Map());
  const [activeCell, setActiveCell] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [selection, setSelection] = useState<CellRange>({
    start_row: 0,
    start_col: 0,
    end_row: 0,
    end_col: 0,
  });

  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [formulaBarDraft, setFormulaBarDraft] = useState("");
  const [nameBoxDraft, setNameBoxDraft] = useState("A1");

  const [showGridlines, setShowGridlines] = useState(true);
  const [showFormulaBar, setShowFormulaBar] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [ribbonCollapsed, setRibbonCollapsed] = useState(false);
  const [backstageOpen, setBackstageOpen] = useState(false);

  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([]);
  const [recoverySnapshot, setRecoverySnapshot] = useState<RecoverySnapshot | null>(null);
  const [defaultAppStatus, setDefaultAppStatus] = useState<string>("");
  const [selectionStats, setSelectionStats] = useState<SelectionStats>({
    count: 0,
    numeric_count: 0,
    sum: 0,
    average: null,
    min: null,
    max: null,
  });

  const [chartDataMap, setChartDataMap] = useState<Record<string, ChartDataPayload>>({});
  const [chartModalOpen, setChartModalOpen] = useState(false);
  const [chartModalType, setChartModalType] = useState<ChartType>("Bar");
  const [editingChart, setEditingChart] = useState<ChartSpec | null>(null);

  const [formulaHelpOpen, setFormulaHelpOpen] = useState(false);
  const [scrollToCellRequest, setScrollToCellRequest] = useState<{
    row: number;
    col: number;
    nonce: number;
  } | null>(null);

  const [filterPopover, setFilterPopover] = useState<{
    open: boolean;
    col: number;
    anchorX: number;
    anchorY: number;
    values: string[];
  }>({ open: false, col: 0, anchorX: 0, anchorY: 0, values: [] });

  const browserCsvInputRef = useRef<HTMLInputElement>(null);
  const lastViewportRef = useRef<[number, number, number, number]>([0, 45, 0, 20]);
  const internalClipboardRef = useRef<string[][] | null>(null);
  const recoveryDocIdRef = useRef<string>("grid-autosave-current");
  const settingsLoadedRef = useRef<boolean>(false);

  const activeSheetIdx = meta?.active_sheet ?? 0;
  const activeSheetMeta = meta?.sheets[activeSheetIdx] ?? {
    name: "Sayfa1",
    freeze_rows: 0,
    freeze_cols: 0,
    col_widths: {},
    row_heights: {},
    merges: [],
    charts: [],
    hidden_rows: [],
    active_filter: null,
    used_max_row: 0,
    used_max_col: 0,
  };

  const applyViewportCells = useCallback(
    (cells: GridCell[], replace = false, bounds?: [number, number, number, number]) => {
      setCellsMap((prev) => {
        const next = replace ? new Map<string, GridCell>() : new Map(prev);
        if (!replace && bounds) {
          const [r0, r1, c0, c1] = bounds;
          next.forEach((cell, key) => {
            if (cell.row >= r0 && cell.row <= r1 && cell.col >= c0 && cell.col <= c1) {
              next.delete(key);
            }
          });
        }
        for (const cell of cells) {
          if (
            cell.raw === "" &&
            cell.display === "" &&
            cell.value_type === "Empty" &&
            !cell.style.fill_color &&
            !cell.style.text_color &&
            !cell.style.bold &&
            !cell.style.italic &&
            !cell.style.underline &&
            !cell.style.borders.top &&
            !cell.style.borders.bottom &&
            !cell.style.borders.left &&
            !cell.style.borders.right
          ) {
            next.delete(cellKey(cell.row, cell.col));
          } else {
            next.set(cellKey(cell.row, cell.col), cell);
          }
        }
        return next;
      });
    },
    []
  );

  const refreshViewport = useCallback(
    async (sheetIdx: number, vp?: [number, number, number, number], replace = false) => {
      const bounds = vp ?? lastViewportRef.current;
      const [r0, r1, c0, c1] = bounds;
      const cells = await api.getViewport(sheetIdx, r0, r1, c0, c1);
      applyViewportCells(cells, replace, bounds);
    },
    [applyViewportCells]
  );

  const refreshChartsData = useCallback(
    async (nextMeta: WorkbookMeta) => {
      const sheet = nextMeta.sheets[nextMeta.active_sheet];
      if (!sheet || sheet.charts.length === 0) {
        setChartDataMap({});
        return;
      }
      const entries = await Promise.all(
        sheet.charts.map(async (ch) => {
          try {
            const payload = await api.getChartData(nextMeta.active_sheet, ch.data_range);
            return [ch.id, payload] as const;
          } catch {
            return [ch.id, { range: ch.data_range, categories: [], series: [] }] as const;
          }
        })
      );
      setChartDataMap(Object.fromEntries(entries));
    },
    []
  );

  const syncAfterMeta = useCallback(
    async (nextMeta: WorkbookMeta, replaceCells = true) => {
      setMeta(nextMeta);
      await refreshViewport(nextMeta.active_sheet, lastViewportRef.current, replaceCells);
      await refreshChartsData(nextMeta);
    },
    [refreshViewport, refreshChartsData]
  );

  // Initial load: settings, recents, recovery, CLI initial file
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [settings, recents, recoveries, initialFile] = await Promise.all([
          api.getSettings(),
          api.getRecentFiles(),
          api.checkRecovery(),
          api.getInitialFile(),
        ]);
        if (!active) return;

        setTheme(settings.theme);
        if (typeof settings.dark_canvas === "boolean") {
          setDarkCanvas(settings.dark_canvas);
        }
        setRibbonCollapsed(settings.ribbon_collapsed);
        setRecentFiles(recents);
        settingsLoadedRef.current = true;

        let initialMeta: WorkbookMeta;
        if (initialFile) {
          try {
            initialMeta = initialFile.toLowerCase().endsWith(".csv")
              ? await api.importCsv(initialFile)
              : await api.openXlsx(initialFile);
            const updatedRecents = await api.getRecentFiles();
            if (active) {
              setRecentFiles(updatedRecents);
            }
          } catch (openErr) {
            showToast({
              title: "Dosya Açılamadı",
              message: openErr instanceof Error ? openErr.message : String(openErr),
              variant: "error",
            });
            initialMeta = await api.getWorkbookMeta();
          }
        } else {
          if (recoveries.length > 0) {
            setRecoverySnapshot(recoveries[0]);
          }
          initialMeta = await api.getWorkbookMeta();
        }
        if (!active) return;
        await syncAfterMeta(initialMeta, true);
      } catch (err) {
        showToast({
          title: "Başlatma Hatası",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [setDarkCanvas, setTheme, showToast, syncAfterMeta]);

  // Persist settings when theme, darkCanvas, or ribbonCollapsed changes
  useEffect(() => {
    if (!settingsLoadedRef.current) return;
    api
      .saveSettings({
        theme,
        ribbon_collapsed: ribbonCollapsed,
        autosave_interval_secs: 30,
        dark_canvas: darkCanvas,
      })
      .catch(() => {});
  }, [theme, darkCanvas, ribbonCollapsed]);

  // 30s Auto-Recovery timer
  useEffect(() => {
    if (!meta?.dirty) return;
    const timer = window.setInterval(() => {
      const title = fileNameFromPath(meta.file_path);
      api.saveRecovery(recoveryDocIdRef.current, title).catch(() => {});
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [meta?.dirty, meta?.file_path]);

  // Keep Formula Bar & Name Box synced with active cell
  useEffect(() => {
    if (editingCell) {
      setFormulaBarDraft(editDraft);
    } else {
      const cell = cellsMap.get(cellKey(activeCell.row, activeCell.col));
      setFormulaBarDraft(cell?.raw ?? "");
    }
    const norm = normalizeRange(selection);
    if (norm.start_row === norm.end_row && norm.start_col === norm.end_col) {
      setNameBoxDraft(toA1(activeCell.row, activeCell.col));
    } else {
      setNameBoxDraft(formatRangeA1(norm));
    }
  }, [activeCell, selection, cellsMap, editingCell, editDraft]);

  // Live StatusBar selection stats
  useEffect(() => {
    if (!meta) return;
    const norm = normalizeRange(selection);
    api
      .getSelectionStats(
        activeSheetIdx,
        norm.start_row,
        norm.start_col,
        norm.end_row,
        norm.end_col
      )
      .then(setSelectionStats)
      .catch(() => {});
  }, [meta, activeSheetIdx, selection]);

  const handleRequestViewport = useCallback(
    (r0: number, r1: number, c0: number, c1: number) => {
      lastViewportRef.current = [r0, r1, c0, c1];
      refreshViewport(activeSheetIdx, [r0, r1, c0, c1], false).catch(() => {});
    },
    [activeSheetIdx, refreshViewport]
  );

  const handleCommitCell = useCallback(
    async (row: number, col: number, raw: string) => {
      try {
        const res = await api.setCell(activeSheetIdx, row, col, raw, lastViewportRef.current);
        setMeta(res.meta);
        applyViewportCells(res.cells, false, lastViewportRef.current);
        await refreshChartsData(res.meta);
      } catch (err) {
        showToast({
          title: "Hücre Güncellenemedi",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    },
    [activeSheetIdx, applyViewportCells, refreshChartsData, showToast]
  );

  const handleStartEdit = useCallback(
    (row: number, col: number, initialText?: string) => {
      const currentRaw = cellsMap.get(cellKey(row, col))?.raw ?? "";
      setEditingCell({ row, col });
      setEditDraft(initialText !== undefined ? initialText : currentRaw);
    },
    [cellsMap]
  );

  const handleCommitEdit = useCallback(
    async (moveDir: "down" | "right" | "left" | "up" | "none" = "down") => {
      if (!editingCell) return;
      const { row, col } = editingCell;
      const draft = editDraft;
      setEditingCell(null);
      await handleCommitCell(row, col, draft);

      if (moveDir !== "none") {
        let nr = row;
        let nc = col;
        if (moveDir === "down") nr = Math.min(GRID_MAX_ROWS - 1, row + 1);
        else if (moveDir === "up") nr = Math.max(0, row - 1);
        else if (moveDir === "right") nc = Math.min(GRID_MAX_COLS - 1, col + 1);
        else if (moveDir === "left") nc = Math.max(0, col - 1);
        setActiveCell({ row: nr, col: nc });
        setSelection({ start_row: nr, start_col: nc, end_row: nr, end_col: nc });
      }
    },
    [editingCell, editDraft, handleCommitCell]
  );

  const handleCancelEdit = useCallback(() => {
    setEditingCell(null);
    const cell = cellsMap.get(cellKey(activeCell.row, activeCell.col));
    setFormulaBarDraft(cell?.raw ?? "");
  }, [cellsMap, activeCell]);

  const handleBatchEdit = useCallback(
    async (edits: CellEdit[]) => {
      if (edits.length === 0) return;
      try {
        const res = await api.setCellsBatch(activeSheetIdx, edits, lastViewportRef.current);
        setMeta(res.meta);
        applyViewportCells(res.cells, false, lastViewportRef.current);
        await refreshChartsData(res.meta);
      } catch (err) {
        showToast({
          title: "Toplu Düzenleme Hatası",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    },
    [activeSheetIdx, applyViewportCells, refreshChartsData, showToast]
  );

  const handleClearSelection = useCallback(() => {
    const norm = normalizeRange(selection);
    const edits: CellEdit[] = [];
    cellsMap.forEach((cell) => {
      if (
        cell.row >= norm.start_row &&
        cell.row <= norm.end_row &&
        cell.col >= norm.start_col &&
        cell.col <= norm.end_col
      ) {
        edits.push({ row: cell.row, col: cell.col, raw: "" });
      }
    });
    if (edits.length > 0) {
      handleBatchEdit(edits);
    }
  }, [selection, cellsMap, handleBatchEdit]);

  const handleCopySelection = useCallback(async () => {
    const norm = normalizeRange(selection);
    const area = (norm.end_row - norm.start_row + 1) * (norm.end_col - norm.start_col + 1);
    const endRow =
      area > 50_000
        ? Math.min(norm.end_row, Math.max(norm.start_row, activeSheetMeta.used_max_row))
        : norm.end_row;
    const endCol =
      area > 50_000
        ? Math.min(norm.end_col, Math.max(norm.start_col, activeSheetMeta.used_max_col))
        : norm.end_col;
    const matrix: string[][] = [];
    for (let r = norm.start_row; r <= endRow; r++) {
      const rowVals: string[] = [];
      for (let c = norm.start_col; c <= endCol; c++) {
        rowVals.push(cellsMap.get(cellKey(r, c))?.raw ?? "");
      }
      matrix.push(rowVals);
    }
    internalClipboardRef.current = matrix;
    const tsv = matrix.map((r) => r.join("\t")).join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
    } catch {
      // İzin kısıtlı ortamlarda dahili pano kullanılır
    }
  }, [selection, cellsMap, activeSheetMeta.used_max_row, activeSheetMeta.used_max_col]);

  const handleCutSelection = useCallback(async () => {
    await handleCopySelection();
    handleClearSelection();
  }, [handleCopySelection, handleClearSelection]);

  const handlePasteAtActive = useCallback(async () => {
    let matrix: string[][] | null = null;
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        matrix = text.replace(/\r\n/g, "\n").split("\n").map((line) => line.split("\t"));
      }
    } catch {
      matrix = internalClipboardRef.current;
    }
    if (!matrix || matrix.length === 0) matrix = internalClipboardRef.current;
    if (!matrix || matrix.length === 0) return;

    const edits: CellEdit[] = [];
    for (let r = 0; r < matrix.length; r++) {
      const targetRow = activeCell.row + r;
      if (targetRow >= GRID_MAX_ROWS) break;
      for (let c = 0; c < matrix[r].length; c++) {
        const targetCol = activeCell.col + c;
        if (targetCol >= GRID_MAX_COLS) break;
        edits.push({
          row: targetRow,
          col: targetCol,
          raw: matrix[r][c],
        });
      }
    }
    await handleBatchEdit(edits);
  }, [activeCell, handleBatchEdit]);

  const applyStylePatch = useCallback(
    async (patch: StylePatch) => {
      const norm = normalizeRange(selection);
      try {
        const nextMeta = await api.setRangeStyle(
          activeSheetIdx,
          norm.start_row,
          norm.start_col,
          norm.end_row,
          norm.end_col,
          patch
        );
        await syncAfterMeta(nextMeta, false);
      } catch (err) {
        showToast({
          title: "Biçimlendirme Hatası",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    },
    [selection, activeSheetIdx, syncAfterMeta, showToast]
  );

  // Active cell style for Ribbon indicators
  const activeStyle = useMemo(() => {
    return (
      cellsMap.get(cellKey(activeCell.row, activeCell.col))?.style ?? createDefaultCellStyle()
    );
  }, [cellsMap, activeCell]);

  // File actions
  const handleNew = useCallback(async () => {
    const nextMeta = await api.newWorkbook();
    await api.clearRecovery(recoveryDocIdRef.current).catch(() => {});
    setRecoverySnapshot(null);
    setActiveCell({ row: 0, col: 0 });
    setSelection({ start_row: 0, start_col: 0, end_row: 0, end_col: 0 });
    await syncAfterMeta(nextMeta, true);
  }, [syncAfterMeta]);

  const handleOpen = useCallback(async () => {
    if (!api.isTauriRuntime()) {
      browserCsvInputRef.current?.click();
      return;
    }
    const path = await api.pickOpenSpreadsheetPath();
    if (!path) return;
    try {
      const nextMeta = path.toLowerCase().endsWith(".csv")
        ? await api.importCsv(path)
        : await api.openXlsx(path);
      setActiveCell({ row: 0, col: 0 });
      setSelection({ start_row: 0, start_col: 0, end_row: 0, end_col: 0 });
      await syncAfterMeta(nextMeta, true);
      setRecentFiles(await api.getRecentFiles());
      showToast({ title: "Dosya Açıldı", message: fileNameFromPath(path), variant: "success" });
    } catch (err) {
      showToast({
        title: "Dosya Açılamadı",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [syncAfterMeta, showToast]);

  const handleSaveAs = useCallback(async () => {
    const defaultName = meta?.file_path
      ? fileNameFromPath(meta.file_path)
      : "Adsız Tablo.xlsx";
    const path = await api.pickSaveXlsxPath(defaultName);
    if (!path) return;
    try {
      const nextMeta = await api.saveXlsx(path);
      await api.clearRecovery(recoveryDocIdRef.current).catch(() => {});
      setRecoverySnapshot(null);
      setMeta(nextMeta);
      setRecentFiles(await api.getRecentFiles());
      showToast({ title: "Kaydedildi", message: fileNameFromPath(path), variant: "success" });
    } catch (err) {
      showToast({
        title: "Kaydetme Hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [meta?.file_path, showToast]);

  const handleSave = useCallback(async () => {
    if (!meta?.file_path || meta.file_path.toLowerCase().endsWith(".csv")) {
      await handleSaveAs();
      return;
    }
    try {
      const nextMeta = await api.saveXlsx(meta.file_path);
      await api.clearRecovery(recoveryDocIdRef.current).catch(() => {});
      setRecoverySnapshot(null);
      setMeta(nextMeta);
      showToast({ title: "Kaydedildi", variant: "success" });
    } catch (err) {
      showToast({
        title: "Kaydetme Hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [meta?.file_path, handleSaveAs, showToast]);

  const handleImportCsv = useCallback(async () => {
    if (!api.isTauriRuntime()) {
      browserCsvInputRef.current?.click();
      return;
    }
    const path = await api.pickImportCsvPath();
    if (!path) return;
    try {
      const nextMeta = await api.importCsv(path);
      setActiveCell({ row: 0, col: 0 });
      setSelection({ start_row: 0, start_col: 0, end_row: 0, end_col: 0 });
      await syncAfterMeta(nextMeta, true);
      setRecentFiles(await api.getRecentFiles());
      showToast({ title: "CSV İçe Aktarıldı", message: fileNameFromPath(path), variant: "success" });
    } catch (err) {
      showToast({
        title: "CSV İçe Aktarma Hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [syncAfterMeta, showToast]);

  const handleExportCsv = useCallback(async () => {
    const path = await api.pickExportCsvPath(`${activeSheetMeta.name}.csv`);
    if (!path) return;
    try {
      await api.exportCsv(path);
      showToast({ title: "CSV Dışa Aktarıldı", variant: "success" });
    } catch (err) {
      showToast({
        title: "CSV Dışa Aktarma Hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [activeSheetMeta.name, showToast]);

  const handleExportPdf = useCallback(async () => {
    const path = await api.pickExportPdfPath(`${fileNameFromPath(meta?.file_path ?? null)}.pdf`);
    if (!path) return;
    try {
      await api.exportPdf(path);
      showToast({ title: "PDF Olarak Dışa Aktarıldı", variant: "success" });
    } catch (err) {
      showToast({
        title: "PDF Hatası",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    }
  }, [meta?.file_path, showToast]);

  const handleUndo = useCallback(async () => {
    const nextMeta = await api.undo();
    await syncAfterMeta(nextMeta, true);
  }, [syncAfterMeta]);

  const handleRedo = useCallback(async () => {
    const nextMeta = await api.redo();
    await syncAfterMeta(nextMeta, true);
  }, [syncAfterMeta]);

  // Global shortcuts
  useShortcuts([
    { key: "s", mod: true, handler: () => void handleSave(), allowInInputs: true },
    { key: "s", mod: true, shift: true, handler: () => void handleSaveAs(), allowInInputs: true },
    { key: "o", mod: true, handler: () => void handleOpen(), allowInInputs: true },
    { key: "n", mod: true, handler: () => void handleNew(), allowInInputs: true },
    { key: "z", mod: true, handler: () => void handleUndo() },
    { key: "y", mod: true, handler: () => void handleRedo() },
    { key: "b", mod: true, handler: () => void applyStylePatch({ bold: !activeStyle.bold }) },
    { key: "i", mod: true, handler: () => void applyStylePatch({ italic: !activeStyle.italic }) },
    {
      key: "u",
      mod: true,
      handler: () => void applyStylePatch({ underline: !activeStyle.underline }),
    },
    { key: "p", mod: true, handler: () => window.print(), allowInInputs: true },
  ]);

  // Quick English formula insertion
  const insertQuickFormula = useCallback(
    (fnName: string) => {
      const norm = normalizeRange(selection);
      const isMulti = norm.start_row !== norm.end_row || norm.start_col !== norm.end_col;
      if (isMulti && ["SUM", "AVERAGE", "COUNT", "MIN", "MAX"].includes(fnName)) {
        const rangeStr = formatRangeA1(norm);
        const targetRow = norm.end_row + 1;
        const targetCol = norm.start_col;
        const formula = `=${fnName}(${rangeStr})`;
        void handleCommitCell(targetRow, targetCol, formula);
        setActiveCell({ row: targetRow, col: targetCol });
        setSelection({
          start_row: targetRow,
          start_col: targetCol,
          end_row: targetRow,
          end_col: targetCol,
        });
        return;
      }
      const templates: Record<string, string> = {
        SUM: "=SUM(",
        AVERAGE: "=AVERAGE(",
        COUNT: "=COUNT(",
        MIN: "=MIN(",
        MAX: "=MAX(",
        IF: "=IF(",
        VLOOKUP: "=VLOOKUP(",
        INDEX_MATCH: "=INDEX(A1:B10, MATCH(D1, A1:A10, 0), 2)",
      };
      handleStartEdit(activeCell.row, activeCell.col, templates[fnName] ?? `=${fnName}(`);
    },
    [selection, activeCell, handleCommitCell, handleStartEdit]
  );

  const adjustDecimals = useCallback(
    (delta: number) => {
      const cur = activeStyle.number_format;
      let nextFmt: NumberFormat;
      if (cur !== "General" && "Number" in cur) {
        const d = Math.max(0, Math.min(8, cur.Number.decimals + delta));
        nextFmt = { Number: { decimals: d, thousands_sep: cur.Number.thousands_sep } };
      } else if (cur !== "General" && "Currency" in cur) {
        const d = Math.max(0, Math.min(8, cur.Currency.decimals + delta));
        nextFmt = { Currency: { symbol: cur.Currency.symbol, decimals: d } };
      } else if (cur !== "General" && "Percentage" in cur) {
        const d = Math.max(0, Math.min(8, cur.Percentage.decimals + delta));
        nextFmt = { Percentage: { decimals: d } };
      } else {
        const d = delta > 0 ? 2 : 0;
        nextFmt = { Number: { decimals: d, thousands_sep: true } };
      }
      void applyStylePatch({ number_format: nextFmt });
    },
    [activeStyle.number_format, applyStylePatch]
  );

  const applyBorderPreset = useCallback(
    (preset: "all" | "bottom" | "top" | "none") => {
      const borders: CellBorders =
        preset === "all"
          ? { top: true, bottom: true, left: true, right: true, color: null }
          : preset === "bottom"
            ? { top: false, bottom: true, left: false, right: false, color: null }
            : preset === "top"
              ? { top: true, bottom: false, left: false, right: false, color: null }
              : { top: false, bottom: false, left: false, right: false, color: null };
      void applyStylePatch({ borders });
    },
    [applyStylePatch]
  );

  const handleSort = useCallback(
    async (ascending: boolean) => {
      const norm = normalizeRange(selection);
      const isSingle = norm.start_row === norm.end_row && norm.start_col === norm.end_col;
      const startRow = isSingle ? 0 : norm.start_row;
      const startCol = isSingle ? 0 : norm.start_col;
      const endRow = isSingle ? activeSheetMeta.used_max_row : norm.end_row;
      const endCol = isSingle ? activeSheetMeta.used_max_col : norm.end_col;
      const sortCol = activeCell.col;
      try {
        const nextMeta = await api.sortRange(
          activeSheetIdx,
          startRow,
          startCol,
          endRow,
          endCol,
          sortCol,
          ascending
        );
        await syncAfterMeta(nextMeta, true);
      } catch (err) {
        showToast({
          title: "Sıralama Hatası",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        });
      }
    },
    [selection, activeSheetMeta, activeCell.col, activeSheetIdx, syncAfterMeta, showToast]
  );

  const handleToggleFilter = useCallback(async () => {
    if (activeSheetMeta.active_filter) {
      const nextMeta = await api.clearFilter(activeSheetIdx);
      await syncAfterMeta(nextMeta, false);
      return;
    }
    // Enable filter dropdown on header row by applying all existing unique values on active col
    const values = await api.getColumnUniqueValues(activeSheetIdx, activeCell.col);
    const nextMeta = await api.applyFilter(activeSheetIdx, activeCell.col, values);
    await syncAfterMeta(nextMeta, false);
  }, [activeSheetMeta.active_filter, activeSheetIdx, activeCell.col, syncAfterMeta]);

  const handleOpenFilterPopover = useCallback(
    async (col: number, anchorX: number, anchorY: number) => {
      const values = await api.getColumnUniqueValues(activeSheetIdx, col);
      setFilterPopover({ open: true, col, anchorX, anchorY, values });
    },
    [activeSheetIdx]
  );

  const isDarkCanvas = isDarkTheme(theme) && darkCanvas;
  const gridSurfaceBg = theme === "cam-dark" ? "#121418" : "#202020";
  const gridFillIndicator = activeStyle.fill_color
    ? isDarkCanvas
      ? mapFillForDarkCanvas(activeStyle.fill_color, gridSurfaceBg)
      : activeStyle.fill_color
    : null;
  const gridTextIndicatorColor = isDarkCanvas
    ? mapTextForDarkCanvas(activeStyle.text_color, gridFillIndicator ?? gridSurfaceBg)
    : (activeStyle.text_color ?? "#242424");

  const ribbonTabs: RibbonTab[] = useMemo(
    () => [
      {
        id: "giris",
        label: "Giriş",
        content: (
          <>
            <RibbonGroup label="Pano">
              <RibbonButton
                size="lg"
                icon={<ClipboardPaste size={18} />}
                label="Yapıştır"
                shortcut="Ctrl+V"
                onClick={() => void handlePasteAtActive()}
              />
              <div className="veltro-grid-ribbon-stack">
                <RibbonButton
                  size="sm"
                  icon={<Scissors size={14} />}
                  label="Kes"
                  shortcut="Ctrl+X"
                  onClick={() => void handleCutSelection()}
                />
                <RibbonButton
                  size="sm"
                  icon={<ClipboardCopy size={14} />}
                  label="Kopyala"
                  shortcut="Ctrl+C"
                  onClick={() => void handleCopySelection()}
                />
              </div>
            </RibbonGroup>

            <RibbonGroup label="Yazı Tipi">
              <div className="veltro-grid-ribbon-stack">
                <div className="veltro-grid-ribbon-row">
                  <FontPicker
                    value={activeStyle.font_family}
                    onChange={(font_family) => void applyStylePatch({ font_family })}
                  />
                  <FontSizePicker
                    value={Math.round(activeStyle.font_size)}
                    onChange={(font_size) => void applyStylePatch({ font_size })}
                  />
                </div>
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="icon"
                    icon={<Bold size={14} />}
                    active={activeStyle.bold}
                    tooltip="Kalın"
                    shortcut="Ctrl+B"
                    onClick={() => void applyStylePatch({ bold: !activeStyle.bold })}
                  />
                  <RibbonButton
                    size="icon"
                    icon={<Italic size={14} />}
                    active={activeStyle.italic}
                    tooltip="İtalik"
                    shortcut="Ctrl+I"
                    onClick={() => void applyStylePatch({ italic: !activeStyle.italic })}
                  />
                  <RibbonButton
                    size="icon"
                    icon={<Underline size={14} />}
                    active={activeStyle.underline}
                    tooltip="Altı Çizili"
                    shortcut="Ctrl+U"
                    onClick={() => void applyStylePatch({ underline: !activeStyle.underline })}
                  />
                  <RibbonDivider />
                  <RibbonDropdown
                    size="icon"
                    icon={<Grid3x3 size={14} />}
                    tooltip="Kenarlıklar"
                    items={[
                      {
                        id: "all",
                        label: "Tüm Kenarlıklar",
                        onSelect: () => applyBorderPreset("all"),
                      },
                      {
                        id: "bottom",
                        label: "Alt Kenarlık",
                        onSelect: () => applyBorderPreset("bottom"),
                      },
                      {
                        id: "top",
                        label: "Üst Kenarlık",
                        onSelect: () => applyBorderPreset("top"),
                      },
                      {
                        id: "none",
                        label: "Kenarlık Yok",
                        dividerBefore: true,
                        onSelect: () => applyBorderPreset("none"),
                      },
                    ]}
                  />
                  <RibbonDropdown
                    size="icon"
                    icon={<PaintBucket size={14} />}
                    tooltip="Hücre Dolgu Rengi"
                  >
                    {(close) => (
                      <ColorPicker
                        value={activeStyle.fill_color}
                        noColorLabel="Dolgu Yok"
                        darkCanvasNotice={isDarkCanvas}
                        onChange={(color) => {
                          void applyStylePatch({ fill_color: color });
                          close();
                        }}
                      />
                    )}
                  </RibbonDropdown>
                  <RibbonDropdown
                    size="icon"
                    icon={
                      <span className="veltro-grid-color-icon">
                        <span className="veltro-grid-color-letter">A</span>
                        <span
                          className="veltro-grid-color-bar"
                          style={{ backgroundColor: gridTextIndicatorColor }}
                        />
                      </span>
                    }
                    ariaLabel="Metin Rengi"
                    tooltip="Metin Rengi"
                  >
                    {(close) => (
                      <ColorPicker
                        value={activeStyle.text_color}
                        noColorLabel="Otomatik"
                        darkCanvasNotice={isDarkCanvas}
                        onChange={(color) => {
                          void applyStylePatch({ text_color: color });
                          close();
                        }}
                      />
                    )}
                  </RibbonDropdown>
                </div>
              </div>
            </RibbonGroup>

            <RibbonGroup label="Hizalama">
              <div className="veltro-grid-ribbon-stack">
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="icon"
                    icon={<AlignLeft size={14} />}
                    active={activeStyle.h_align === "Left"}
                    tooltip="Sola Hizala"
                    onClick={() => void applyStylePatch({ h_align: "Left" })}
                  />
                  <RibbonButton
                    size="icon"
                    icon={<AlignCenter size={14} />}
                    active={activeStyle.h_align === "Center"}
                    tooltip="Ortala"
                    onClick={() => void applyStylePatch({ h_align: "Center" })}
                  />
                  <RibbonButton
                    size="icon"
                    icon={<AlignRight size={14} />}
                    active={activeStyle.h_align === "Right"}
                    tooltip="Sağa Hizala"
                    onClick={() => void applyStylePatch({ h_align: "Right" })}
                  />
                </div>
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="sm"
                    icon={<TableProperties size={14} />}
                    label="Birleştir"
                    tooltip="Seçili Hücreleri Birleştir"
                    onClick={async () => {
                      const norm = normalizeRange(selection);
                      const next = await api.mergeCells(
                        activeSheetIdx,
                        norm.start_row,
                        norm.start_col,
                        norm.end_row,
                        norm.end_col
                      );
                      await syncAfterMeta(next, false);
                    }}
                  />
                  <RibbonButton
                    size="sm"
                    label="Ayır"
                    tooltip="Birleştirmeyi Kaldır"
                    onClick={async () => {
                      const norm = normalizeRange(selection);
                      const next = await api.unmergeCells(
                        activeSheetIdx,
                        norm.start_row,
                        norm.start_col,
                        norm.end_row,
                        norm.end_col
                      );
                      await syncAfterMeta(next, false);
                    }}
                  />
                </div>
              </div>
            </RibbonGroup>

            <RibbonGroup label="Sayı Biçimi">
              <div className="veltro-grid-ribbon-stack">
                <div className="veltro-grid-ribbon-row">
                  <RibbonDropdown
                    size="sm"
                    label="Biçim"
                    items={[
                      {
                        id: "general",
                        label: "Genel",
                        selected: activeStyle.number_format === "General",
                        onSelect: () => void applyStylePatch({ number_format: "General" }),
                      },
                      {
                        id: "number",
                        label: "Sayı (1.234,00)",
                        onSelect: () =>
                          void applyStylePatch({
                            number_format: { Number: { decimals: 2, thousands_sep: true } },
                          }),
                      },
                      {
                        id: "currency",
                        label: "Para Birimi (₺)",
                        onSelect: () =>
                          void applyStylePatch({
                            number_format: { Currency: { symbol: "Try", decimals: 2 } },
                          }),
                      },
                      {
                        id: "percent",
                        label: "Yüzde (%)",
                        onSelect: () =>
                          void applyStylePatch({
                            number_format: { Percentage: { decimals: 1 } },
                          }),
                      },
                      {
                        id: "date",
                        label: "Tarih (GG.AA.YYYY)",
                        onSelect: () =>
                          void applyStylePatch({
                            number_format: { Date: { format: "DdMmYyyyDot" } },
                          }),
                      },
                    ]}
                  />
                  <RibbonButton
                    size="icon"
                    icon={
                      <span className="veltro-grid-currency-glyph" aria-hidden="true">
                        ₺
                      </span>
                    }
                    ariaLabel="Para Birimi (₺)"
                    tooltip="Para Birimi (₺)"
                    onClick={() =>
                      void applyStylePatch({
                        number_format: { Currency: { symbol: "Try", decimals: 2 } },
                      })
                    }
                  />
                  <RibbonButton
                    size="icon"
                    icon={<Percent size={14} />}
                    tooltip="Yüzde Biçimi"
                    onClick={() =>
                      void applyStylePatch({ number_format: { Percentage: { decimals: 0 } } })
                    }
                  />
                </div>
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="sm"
                    label=".0→.00"
                    tooltip="Ondalık Artır"
                    onClick={() => adjustDecimals(1)}
                  />
                  <RibbonButton
                    size="sm"
                    label=".00→.0"
                    tooltip="Ondalık Azalt"
                    onClick={() => adjustDecimals(-1)}
                  />
                </div>
              </div>
            </RibbonGroup>
          </>
        ),
      },
      {
        id: "ekle",
        label: "Ekle",
        content: (
          <>
            <RibbonGroup label="Grafikler">
              <RibbonButton
                size="lg"
                icon={<BarChart3 size={18} />}
                label="Çubuk Grafik"
                onClick={() => {
                  setEditingChart(null);
                  setChartModalType("Bar");
                  setChartModalOpen(true);
                }}
              />
              <RibbonButton
                size="lg"
                icon={<LineChart size={18} />}
                label="Çizgi Grafik"
                onClick={() => {
                  setEditingChart(null);
                  setChartModalType("Line");
                  setChartModalOpen(true);
                }}
              />
              <RibbonButton
                size="lg"
                icon={<PieChart size={18} />}
                label="Pasta Grafik"
                onClick={() => {
                  setEditingChart(null);
                  setChartModalType("Pie");
                  setChartModalOpen(true);
                }}
              />
            </RibbonGroup>

            <RibbonGroup label="Satır ve Sütun">
              <div className="veltro-grid-ribbon-stack">
                <RibbonButton
                  size="sm"
                  icon={<Rows3 size={14} />}
                  label="Satır Ekle"
                  onClick={async () => {
                    const next = await api.insertRows(activeSheetIdx, activeCell.row, 1);
                    await syncAfterMeta(next, true);
                  }}
                />
                <RibbonButton
                  size="sm"
                  icon={<Trash2 size={14} />}
                  label="Satır Sil"
                  onClick={async () => {
                    const next = await api.deleteRows(activeSheetIdx, activeCell.row, 1);
                    await syncAfterMeta(next, true);
                  }}
                />
              </div>
              <div className="veltro-grid-ribbon-stack">
                <RibbonButton
                  size="sm"
                  icon={<Columns3 size={14} />}
                  label="Sütun Ekle"
                  onClick={async () => {
                    const next = await api.insertCols(activeSheetIdx, activeCell.col, 1);
                    await syncAfterMeta(next, true);
                  }}
                />
                <RibbonButton
                  size="sm"
                  icon={<Trash2 size={14} />}
                  label="Sütun Sil"
                  onClick={async () => {
                    const next = await api.deleteCols(activeSheetIdx, activeCell.col, 1);
                    await syncAfterMeta(next, true);
                  }}
                />
              </div>
            </RibbonGroup>
          </>
        ),
      },
      {
        id: "formuller",
        label: "Formüller",
        content: (
          <>
            <RibbonGroup label="Hızlı İşlev Ekle">
              <RibbonDropdown
                size="lg"
                icon={<Calculator size={18} />}
                label="Otomatik Toplam"
                items={[
                  { id: "sum", label: "SUM (Topla)", onSelect: () => insertQuickFormula("SUM") },
                  {
                    id: "avg",
                    label: "AVERAGE (Ortalama)",
                    onSelect: () => insertQuickFormula("AVERAGE"),
                  },
                  {
                    id: "count",
                    label: "COUNT (Sayıları Say)",
                    onSelect: () => insertQuickFormula("COUNT"),
                  },
                  { id: "min", label: "MIN (En Küçük)", onSelect: () => insertQuickFormula("MIN") },
                  { id: "max", label: "MAX (En Büyük)", onSelect: () => insertQuickFormula("MAX") },
                ]}
              />
              <div className="veltro-grid-ribbon-stack">
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="sm"
                    label="IF"
                    tooltip="Mantıksal Koşul (=IF)"
                    onClick={() => insertQuickFormula("IF")}
                  />
                  <RibbonButton
                    size="sm"
                    label="VLOOKUP"
                    tooltip="Dikey Arama (=VLOOKUP)"
                    onClick={() => insertQuickFormula("VLOOKUP")}
                  />
                </div>
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="sm"
                    label="INDEX/MATCH"
                    tooltip="İndis ve Eşleştir (=INDEX/MATCH)"
                    onClick={() => insertQuickFormula("INDEX_MATCH")}
                  />
                  <RibbonButton
                    size="sm"
                    label="SUM"
                    tooltip="Toplam (=SUM)"
                    onClick={() => insertQuickFormula("SUM")}
                  />
                </div>
              </div>
            </RibbonGroup>

            <RibbonGroup label="İşlev Kitaplığı">
              <RibbonButton
                size="lg"
                icon={<BookOpen size={18} />}
                label="İngilizce İşlev Rehberi"
                onClick={() => setFormulaHelpOpen(true)}
              />
            </RibbonGroup>
          </>
        ),
      },
      {
        id: "veri",
        label: "Veri",
        content: (
          <>
            <RibbonGroup label="Sırala">
              <RibbonButton
                size="lg"
                icon={<ArrowUpAZ size={18} />}
                label="A'dan Z'ye"
                tooltip="Artan Sıralama"
                onClick={() => void handleSort(true)}
              />
              <RibbonButton
                size="lg"
                icon={<ArrowDownZA size={18} />}
                label="Z'den A'ya"
                tooltip="Azalan Sıralama"
                onClick={() => void handleSort(false)}
              />
            </RibbonGroup>

            <RibbonGroup label="Filtrele">
              <RibbonButton
                size="lg"
                icon={<Filter size={18} />}
                label="Filtre"
                active={Boolean(activeSheetMeta.active_filter)}
                onClick={() => void handleToggleFilter()}
              />
              <RibbonButton
                size="lg"
                icon={<FilterX size={18} />}
                label="Filtreyi Temizle"
                disabled={!activeSheetMeta.active_filter}
                onClick={async () => {
                  const next = await api.clearFilter(activeSheetIdx);
                  await syncAfterMeta(next, false);
                }}
              />
            </RibbonGroup>
          </>
        ),
      },
      {
        id: "gorunum",
        label: "Görünüm",
        content: (
          <>
            <RibbonGroup label="Pencere">
              <RibbonDropdown
                size="lg"
                icon={<Snowflake size={18} />}
                label="Bölmeleri Dondur"
                active={activeSheetMeta.freeze_rows > 0 || activeSheetMeta.freeze_cols > 0}
                items={[
                  {
                    id: "freeze-top",
                    label: "Üst Satırı Dondur",
                    selected:
                      activeSheetMeta.freeze_rows === 1 && activeSheetMeta.freeze_cols === 0,
                    onSelect: async () => {
                      const next = await api.setFreezePanes(activeSheetIdx, 1, 0);
                      await syncAfterMeta(next, false);
                    },
                  },
                  {
                    id: "freeze-col",
                    label: "İlk Sütunu Dondur",
                    selected:
                      activeSheetMeta.freeze_rows === 0 && activeSheetMeta.freeze_cols === 1,
                    onSelect: async () => {
                      const next = await api.setFreezePanes(activeSheetIdx, 0, 1);
                      await syncAfterMeta(next, false);
                    },
                  },
                  {
                    id: "freeze-sel",
                    label: `Seçimi Dondur (${toA1(activeCell.row, activeCell.col)})`,
                    onSelect: async () => {
                      const next = await api.setFreezePanes(
                        activeSheetIdx,
                        activeCell.row,
                        activeCell.col
                      );
                      await syncAfterMeta(next, false);
                    },
                  },
                  {
                    id: "unfreeze",
                    label: "Bölmeleri Çöz",
                    dividerBefore: true,
                    onSelect: async () => {
                      const next = await api.setFreezePanes(activeSheetIdx, 0, 0);
                      await syncAfterMeta(next, false);
                    },
                  },
                ]}
              />
            </RibbonGroup>

            <RibbonGroup label="Göster">
              <div className="veltro-grid-ribbon-stack">
                <RibbonButton
                  size="sm"
                  icon={<Grid3x3 size={14} />}
                  label="Kılavuz Çizgileri"
                  active={showGridlines}
                  onClick={() => setShowGridlines((v) => !v)}
                />
                <RibbonButton
                  size="sm"
                  icon={<Eye size={14} />}
                  label="Formül Çubuğu"
                  active={showFormulaBar}
                  onClick={() => setShowFormulaBar((v) => !v)}
                />
              </div>
            </RibbonGroup>

            <RibbonGroup label="Tema">
              <div className="veltro-grid-ribbon-stack">
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="sm"
                    icon={<Sun size={14} />}
                    label="Açık"
                    active={theme === "light"}
                    onClick={() => setTheme("light")}
                  />
                  <RibbonButton
                    size="sm"
                    icon={<Moon size={14} />}
                    label="Koyu"
                    active={theme === "dark"}
                    onClick={() => setTheme("dark")}
                  />
                </div>
                <div className="veltro-grid-ribbon-row">
                  <RibbonButton
                    size="sm"
                    icon={<Layers size={14} />}
                    label="Cam"
                    active={theme === "cam-light"}
                    onClick={() => setTheme("cam-light")}
                  />
                  <RibbonButton
                    size="sm"
                    icon={<Contrast size={14} />}
                    label="Cam Koyu"
                    active={theme === "cam-dark"}
                    onClick={() => setTheme("cam-dark")}
                  />
                </div>
              </div>
              <RibbonButton
                size="lg"
                icon={<MoonStar size={16} />}
                label="Koyu Izgara"
                tooltip={
                  isDarkTheme(theme)
                    ? "Koyu temada çalışma ızgarasını koyu göster"
                    : "Yalnızca Koyu ve Cam Koyu temalarında kullanılabilir"
                }
                active={isDarkTheme(theme) && darkCanvas}
                disabled={!isDarkTheme(theme)}
                onClick={() => setDarkCanvas((v) => !v)}
              />
            </RibbonGroup>
          </>
        ),
      },
    ],
    [
      activeStyle,
      selection,
      activeSheetIdx,
      activeSheetMeta,
      activeCell,
      showGridlines,
      showFormulaBar,
      theme,
      setTheme,
      darkCanvas,
      isDarkCanvas,
      gridTextIndicatorColor,
      setDarkCanvas,
      applyStylePatch,
      applyBorderPreset,
      adjustDecimals,
      insertQuickFormula,
      handlePasteAtActive,
      handleCutSelection,
      handleCopySelection,
      handleSort,
      handleToggleFilter,
      syncAfterMeta,
    ]
  );

  // Compute printable table bounds for @media print
  const printTableData = useMemo(() => {
    const maxR = Math.min(200, Math.max(activeSheetMeta.used_max_row, 0));
    const maxC = Math.min(26, Math.max(activeSheetMeta.used_max_col, 0));
    const rows: string[][] = [];
    for (let r = 0; r <= maxR; r++) {
      const cols: string[] = [];
      for (let c = 0; c <= maxC; c++) {
        cols.push(cellsMap.get(cellKey(r, c))?.display ?? "");
      }
      rows.push(cols);
    }
    return { maxC, rows };
  }, [activeSheetMeta.used_max_row, activeSheetMeta.used_max_col, cellsMap]);

  const backstageRecents: RecentFileItem[] = recentFiles.map((r) => ({
    path: r.path,
    name: r.title,
    lastOpened: r.last_opened.slice(0, 10),
  }));

  const docTitle = fileNameFromPath(meta?.file_path ?? null);

  return (
    <div className="veltro-grid-shell" style={{ height: "100%" }}>
      {/* Browser CSV file picker fallback */}
      <input
        ref={browserCsvInputRef}
        type="file"
        accept=".csv,text/csv"
        style={{ display: "none" }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            const nextMeta = await api.importCsvFromBrowserFile(file);
            await syncAfterMeta(nextMeta, true);
            showToast({ title: "CSV Yüklendi", message: file.name, variant: "success" });
          } catch (err) {
            showToast({
              title: "CSV Okunamadı",
              message: err instanceof Error ? err.message : String(err),
              variant: "error",
            });
          }
        }}
      />

      <AppShell
        appId="grid"
        appName="Veltro Grid"
        appShortLabel="G"
        accentColor={GRID_CORPORATE_ACCENT}
        documentTitle={docTitle}
        isDirty={Boolean(meta?.dirty)}
        theme={theme}
        darkCanvas={darkCanvas}
        onToggleTheme={toggleTheme}
        onSave={() => void handleSave()}
        onUndo={() => void handleUndo()}
        canUndo={Boolean(meta?.can_undo)}
        onRedo={() => void handleRedo()}
        canRedo={Boolean(meta?.can_redo)}
        onNewWindow={() => void api.openNewWindow(meta?.file_path ?? undefined)}
        tabs={ribbonTabs}
        defaultTab="giris"
        ribbonCollapsed={ribbonCollapsed}
        onRibbonCollapsedChange={setRibbonCollapsed}
        onFileClick={() => setBackstageOpen(true)}
        fileButtonLabel="Dosya"
        recovery={
          recoverySnapshot
            ? {
                visible: true,
                fileName: recoverySnapshot.title,
                savedAt: new Date(recoverySnapshot.updated_at).toLocaleTimeString("tr-TR"),
                onRestore: async () => {
                  const next = await api.restoreRecovery(recoverySnapshot.doc_id);
                  await syncAfterMeta(next, true);
                  setRecoverySnapshot(null);
                  showToast({ title: "Kurtarma Dosyası Yüklendi", variant: "success" });
                },
                onDismiss: async () => {
                  await api.clearRecovery(recoverySnapshot.doc_id);
                  setRecoverySnapshot(null);
                },
              }
            : undefined
        }
        topBar={
          showFormulaBar ? (
            <div className="veltro-formula-bar" role="region" aria-label="Formül Çubuğu">
              <input
                type="text"
                className="veltro-name-box"
                value={nameBoxDraft}
                onChange={(e) => setNameBoxDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const range = parseRangeA1(nameBoxDraft);
                    if (range) {
                      setActiveCell({ row: range.start_row, col: range.start_col });
                      setSelection(range);
                      setScrollToCellRequest((prev) => ({
                        row: range.start_row,
                        col: range.start_col,
                        nonce: (prev?.nonce ?? 0) + 1,
                      }));
                    }
                  }
                }}
                title="Ad Kutusu (Hücre veya aralık yazıp Enter'a basın, örn: A1:C5)"
                aria-label="Ad Kutusu"
              />
              <button
                type="button"
                className="veltro-fx-badge"
                onClick={() => setFormulaHelpOpen(true)}
                title="İngilizce İşlev Rehberi"
                aria-label="İşlev Ekle"
              >
                fx
              </button>
              <div className="veltro-formula-divider" />
              <input
                type="text"
                className="veltro-formula-input"
                value={formulaBarDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setFormulaBarDraft(next);
                  if (editingCell) {
                    setEditDraft(next);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (editingCell) {
                      void handleCommitEdit("down");
                    } else {
                      void handleCommitCell(activeCell.row, activeCell.col, formulaBarDraft);
                    }
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    handleCancelEdit();
                  }
                }}
                placeholder="Değer veya İngilizce formül girin (=SUM, =IF, =VLOOKUP...)"
                aria-label="Formül Girişi"
              />
            </div>
          ) : null
        }
        statusLeft={
          <div className="veltro-grid-status-stats">
            <span>
              Sayfa: <strong>{activeSheetMeta.name}</strong>
            </span>
            <span>
              Hücre: <strong>{toA1(activeCell.row, activeCell.col)}</strong>
            </span>
            {selectionStats.count > 1 || selectionStats.numeric_count > 0 ? (
              <>
                <span className="veltro-grid-status-stat">
                  Sayı: <strong>{selectionStats.count}</strong>
                </span>
                {selectionStats.numeric_count > 0 ? (
                  <>
                    <span className="veltro-grid-status-stat">
                      Toplam: <strong>{formatNumberTr(selectionStats.sum)}</strong>
                    </span>
                    {selectionStats.average !== null ? (
                      <span className="veltro-grid-status-stat">
                        Ortalama: <strong>{formatNumberTr(selectionStats.average)}</strong>
                      </span>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        }
        zoom={zoom}
        minZoom={50}
        maxZoom={200}
        zoomStep={10}
        onZoomChange={setZoom}
        backstage={
          <FileBackstage
            open={backstageOpen}
            onClose={() => setBackstageOpen(false)}
            appName="Veltro Grid"
            documentTitle={docTitle}
            documentPath={meta?.file_path ?? undefined}
            newLabel="Yeni Tablo"
            onNew={() => void handleNew()}
            onOpen={() => void handleOpen()}
            onSave={() => void handleSave()}
            onSaveAs={() => void handleSaveAs()}
            onExportPdf={() => void handleExportPdf()}
            onPrint={() => window.print()}
            defaultAppStatus={defaultAppStatus || undefined}
            onSetDefaultApp={() => {
              void api.registerFileAssociations().then((res) => {
                setDefaultAppStatus(res.registered ? "Varsayılan olarak ayarlandı" : "Masaüstü modunda etkin");
                showToast({
                  title: res.registered ? "Varsayılan Uygulama Güncellendi" : "Bilgi",
                  message: res.message,
                  variant: res.registered ? "success" : "info",
                });
              });
            }}
            extraActions={[
              {
                id: "import-csv",
                label: "CSV İçe Aktar",
                icon: <Upload size={16} />,
                onClick: () => void handleImportCsv(),
              },
              {
                id: "export-csv",
                label: "CSV Dışa Aktar",
                icon: <FileSpreadsheet size={16} />,
                onClick: () => void handleExportCsv(),
              },
            ]}
            recentFiles={backstageRecents}
            onOpenRecent={async (item) => {
              try {
                const next = item.path.toLowerCase().endsWith(".csv")
                  ? await api.importCsv(item.path)
                  : await api.openXlsx(item.path);
                await syncAfterMeta(next, true);
              } catch (err) {
                showToast({
                  title: "Dosya Açılamadı",
                  message: err instanceof Error ? err.message : String(err),
                  variant: "error",
                });
              }
            }}
            onRemoveRecent={async (path) => {
              setRecentFiles(await api.removeRecentFile(path));
            }}
            theme={theme}
            onThemeChange={setTheme}
            darkCanvas={darkCanvas}
            onDarkCanvasChange={setDarkCanvas}
            documentStats={[
              { label: "Sayfa Sayısı", value: String(meta?.sheets.length ?? 1) },
              { label: "Etkin Sayfa", value: activeSheetMeta.name },
              {
                label: "Dolu Alan",
                value: `A1:${toA1(activeSheetMeta.used_max_row, activeSheetMeta.used_max_col)}`,
              },
            ]}
          />
        }
      >
        <div className="veltro-grid-main">
          <CanvasGrid
            sheetIndex={activeSheetIdx}
            sheetMeta={activeSheetMeta}
            cellsMap={cellsMap}
            activeCell={activeCell}
            selection={selection}
            editingCell={editingCell}
            editDraft={editDraft}
            showGridlines={showGridlines}
            zoom={zoom}
            theme={theme}
            darkCanvas={darkCanvas}
            scrollToCellRequest={scrollToCellRequest}
            onSelectChange={(nextActive, nextRange) => {
              setActiveCell(nextActive);
              setSelection(nextRange);
            }}
            onStartEdit={handleStartEdit}
            onEditDraftChange={setEditDraft}
            onCommitEdit={handleCommitEdit}
            onCancelEdit={handleCancelEdit}
            onClearSelection={handleClearSelection}
            onCopySelection={() => void handleCopySelection()}
            onCutSelection={() => void handleCutSelection()}
            onPasteAtActive={() => void handlePasteAtActive()}
            onBatchEdit={handleBatchEdit}
            onResizeCol={async (col, width) => {
              const next = await api.setColWidth(activeSheetIdx, col, width);
              setMeta(next);
            }}
            onResizeRow={async (row, height) => {
              const next = await api.setRowHeight(activeSheetIdx, row, height);
              setMeta(next);
            }}
            onInsertRows={async (row, count) => {
              const next = await api.insertRows(activeSheetIdx, row, count);
              await syncAfterMeta(next, true);
            }}
            onDeleteRows={async (row, count) => {
              const next = await api.deleteRows(activeSheetIdx, row, count);
              await syncAfterMeta(next, true);
            }}
            onInsertCols={async (col, count) => {
              const next = await api.insertCols(activeSheetIdx, col, count);
              await syncAfterMeta(next, true);
            }}
            onDeleteCols={async (col, count) => {
              const next = await api.deleteCols(activeSheetIdx, col, count);
              await syncAfterMeta(next, true);
            }}
            onFindEdgeCell={(row, col, dr, dc) =>
              api.findEdgeCell(activeSheetIdx, row, col, dr, dc)
            }
            onRequestViewport={handleRequestViewport}
            onOpenFilterPopover={(col, x, y) => void handleOpenFilterPopover(col, x, y)}
            chartsOverlay={activeSheetMeta.charts.map((ch) => (
              <ChartOverlayCard
                key={ch.id}
                chart={ch}
                data={chartDataMap[ch.id] ?? null}
                theme={theme}
                darkCanvas={darkCanvas}
                onUpdate={async (updated) => {
                  const next = await api.updateChart(activeSheetIdx, updated);
                  await syncAfterMeta(next, false);
                }}
                onDelete={async (id) => {
                  const next = await api.deleteChart(activeSheetIdx, id);
                  await syncAfterMeta(next, false);
                }}
                onEditClick={(chart) => {
                  setEditingChart(chart);
                  setChartModalType(chart.chart_type);
                  setChartModalOpen(true);
                }}
              />
            ))}
          />

          <SheetTabsBar
            sheets={meta?.sheets ?? [activeSheetMeta]}
            activeSheet={activeSheetIdx}
            onSelectSheet={async (idx) => {
              const next = await api.setActiveSheet(idx);
              setEditingCell(null);
              await syncAfterMeta(next, true);
            }}
            onAddSheet={async () => {
              const baseCount = (meta?.sheets.length ?? 1) + 1;
              let candidate = `Sayfa${baseCount}`;
              const existingNames = new Set((meta?.sheets ?? []).map((s) => s.name.toLowerCase()));
              let n = baseCount;
              while (existingNames.has(candidate.toLowerCase())) {
                n++;
                candidate = `Sayfa${n}`;
              }
              const next = await api.addSheet(candidate);
              await syncAfterMeta(next, true);
            }}
            onRenameSheet={async (idx, name) => {
              try {
                const next = await api.renameSheet(idx, name);
                setMeta(next);
              } catch (err) {
                showToast({
                  title: "Sayfa Yeniden Adlandırılamadı",
                  message: err instanceof Error ? err.message : String(err),
                  variant: "error",
                });
              }
            }}
            onDeleteSheet={async (idx) => {
              try {
                const next = await api.deleteSheet(idx);
                await syncAfterMeta(next, true);
              } catch (err) {
                showToast({
                  title: "Sayfa Silinemedi",
                  message: err instanceof Error ? err.message : String(err),
                  variant: "error",
                });
              }
            }}
          />
        </div>

        {/* Printable Table Fallback / @media print */}
        <section className="veltro-print-sheet" aria-hidden="true">
          <div className="veltro-print-title">
            {docTitle} — {activeSheetMeta.name}
          </div>
          <table className="veltro-print-table">
            <thead>
              <tr>
                <th />
                {Array.from({ length: printTableData.maxC + 1 }).map((_, c) => (
                  <th key={c}>{colToLetters(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {printTableData.rows.map((rowVals, rIdx) => (
                <tr key={rIdx}>
                  <th>{rIdx + 1}</th>
                  {rowVals.map((val, cIdx) => (
                    <td key={cIdx}>{val}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </AppShell>

      {/* Modals & Popovers */}
      <ChartDialogModal
        open={chartModalOpen}
        initialChart={editingChart}
        defaultType={chartModalType}
        defaultRange={
          selection.start_row !== selection.end_row || selection.start_col !== selection.end_col
            ? formatRangeA1(selection)
            : `A1:${toA1(
                Math.max(4, activeSheetMeta.used_max_row),
                Math.max(1, activeSheetMeta.used_max_col)
              )}`
        }
        onClose={() => setChartModalOpen(false)}
        onSave={async (spec, isEdit) => {
          const next = isEdit
            ? await api.updateChart(activeSheetIdx, spec)
            : await api.addChart(activeSheetIdx, spec);
          await syncAfterMeta(next, false);
        }}
      />

      <FormulaHelpModal
        open={formulaHelpOpen}
        onClose={() => setFormulaHelpOpen(false)}
        onInsertTemplate={(template) => {
          handleStartEdit(activeCell.row, activeCell.col, template);
        }}
      />

      <FilterPopover
        open={filterPopover.open}
        col={filterPopover.col}
        anchorX={filterPopover.anchorX}
        anchorY={filterPopover.anchorY}
        uniqueValues={filterPopover.values}
        currentAllowed={activeSheetMeta.active_filter?.col_filters[filterPopover.col] ?? null}
        onApply={async (col, allowed) => {
          const next = await api.applyFilter(activeSheetIdx, col, allowed);
          await syncAfterMeta(next, false);
        }}
        onClose={() => setFilterPopover((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
