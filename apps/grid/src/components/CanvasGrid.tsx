import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  isDarkTheme,
  mapBorderForDarkCanvas,
  mapFillForDarkCanvas,
  mapTextForDarkCanvas,
  type ThemeMode,
} from "@veltro/ui";
import {
  cellKey,
  colToLetters,
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  GRID_MAX_COLS,
  GRID_MAX_ROWS,
  normalizeRange,
  type CellEdit,
  type CellRange,
  type GridCell,
  type SheetMeta,
} from "../types/grid.ts";
import { FormulaAutocomplete, getFormulaAutocompleteMatch } from "./FormulaAutocomplete.tsx";
import { GridContextMenu } from "./GridContextMenu.tsx";

const CANVAS_PALETTES: Record<
  ThemeMode,
  {
    sheetBg: string;
    gridLine: string;
    headerBg: string;
    headerBorder: string;
    headerText: string;
    headerActiveBg: string;
    headerActiveText: string;
    accent: string;
    selFill: string;
    cellText: string;
    errorText: string;
    freezeLine: string;
    filterIcon: string;
  }
> = {
  light: {
    sheetBg: "#FFFFFF",
    gridLine: "#E1DFDD",
    headerBg: "#F3F2F1",
    headerBorder: "#D2D0CE",
    headerText: "#323130",
    headerActiveBg: "#E8F5EC",
    headerActiveText: "#107C41",
    accent: "#107C41",
    selFill: "rgba(16, 124, 65, 0.08)",
    cellText: "#242424",
    errorText: "#C42B1C",
    freezeLine: "#8A8886",
    filterIcon: "#605E5C",
  },
  dark: {
    sheetBg: "#202020",
    gridLine: "#333333",
    headerBg: "#292929",
    headerBorder: "#3A3A3A",
    headerText: "#D1D1D1",
    headerActiveBg: "#233B2E",
    headerActiveText: "#34D399",
    accent: "#21A366",
    selFill: "rgba(33, 163, 102, 0.14)",
    cellText: "#F3F2F1",
    errorText: "#F87171",
    freezeLine: "#6B6B6B",
    filterIcon: "#B3B3B3",
  },
  "cam-light": {
    sheetBg: "#FFFFFF",
    gridLine: "#E4E7ED",
    headerBg: "#F3F5F8",
    headerBorder: "#D6DBE4",
    headerText: "#3B404B",
    headerActiveBg: "#E6F4EC",
    headerActiveText: "#107C41",
    accent: "#107C41",
    selFill: "rgba(16, 124, 65, 0.09)",
    cellText: "#111318",
    errorText: "#C50F1F",
    freezeLine: "#8A909E",
    filterIcon: "#5E6472",
  },
  "cam-dark": {
    sheetBg: "#121418",
    gridLine: "#23262F",
    headerBg: "#181A20",
    headerBorder: "#2C303B",
    headerText: "#CFD4DE",
    headerActiveBg: "rgba(30, 158, 90, 0.18)",
    headerActiveText: "#34C77B",
    accent: "#1E9E5A",
    selFill: "rgba(30, 158, 90, 0.15)",
    cellText: "#F2F4F8",
    errorText: "#EF4444",
    freezeLine: "#646B78",
    filterIcon: "#9299A8",
  },
};

const ROW_HEADER_W = 60;
const COL_HEADER_H = 26;
const MAX_DOM_SCROLL_PX = 8_000_000;
const VIEWPORT_BUFFER_ROWS = 50;
const VIEWPORT_BUFFER_COLS = 12;
const VIEWPORT_DEBOUNCE_MS = 60;

interface SparseDeltas {
  sorted: Array<[number, number]>;
  prefixDelta: number[];
}

function lookupDeltaOffset(
  deltas: SparseDeltas,
  index: number,
  defaultSize: number
): number {
  const { sorted, prefixDelta } = deltas;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid][0] < index) lo = mid + 1;
    else hi = mid;
  }
  return index * defaultSize + prefixDelta[lo];
}

function binarySearchAxis(
  deltas: SparseDeltas,
  unscaledPos: number,
  defaultSize: number,
  maxIndex: number
): number {
  if (unscaledPos <= 0) return 0;
  let lo = 0;
  let hi = maxIndex;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lookupDeltaOffset(deltas, mid, defaultSize) <= unscaledPos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function domToVirtualScroll(
  domOffset: number,
  totalVirtual: number,
  domSize: number,
  vpSize: number
): number {
  if (totalVirtual <= MAX_DOM_SCROLL_PX) return domOffset;
  const maxDom = Math.max(1, domSize - vpSize);
  const maxVirtual = Math.max(1, totalVirtual - vpSize);
  return Math.min(maxVirtual, Math.max(0, (domOffset / maxDom) * maxVirtual));
}

function virtualToDomScroll(
  virtualOffset: number,
  totalVirtual: number,
  domSize: number,
  vpSize: number
): number {
  if (totalVirtual <= MAX_DOM_SCROLL_PX) return virtualOffset;
  const maxDom = Math.max(1, domSize - vpSize);
  const maxVirtual = Math.max(1, totalVirtual - vpSize);
  return Math.min(maxDom, Math.max(0, (virtualOffset / maxVirtual) * maxDom));
}

export interface CanvasGridProps {
  sheetIndex: number;
  sheetMeta: SheetMeta;
  cellsMap: Map<string, GridCell>;
  activeCell: { row: number; col: number };
  selection: CellRange;
  editingCell: { row: number; col: number } | null;
  editDraft: string;
  showGridlines: boolean;
  zoom: number;
  theme: ThemeMode;
  darkCanvas?: boolean;
  scrollToCellRequest?: { row: number; col: number; nonce: number } | null;
  onSelectChange: (active: { row: number; col: number }, range: CellRange) => void;
  onStartEdit: (row: number, col: number, initialText?: string) => void;
  onEditDraftChange: (value: string) => void;
  onCommitEdit: (moveDir?: "down" | "right" | "left" | "up" | "none") => void;
  onCancelEdit: () => void;
  onClearSelection: () => void;
  onCopySelection: () => void;
  onCutSelection: () => void;
  onPasteAtActive: () => void;
  onBatchEdit: (edits: CellEdit[]) => void;
  onResizeCol: (col: number, width: number) => void;
  onResizeRow: (row: number, height: number) => void;
  onInsertRows: (row: number, count: number) => void;
  onDeleteRows: (row: number, count: number) => void;
  onInsertCols: (col: number, count: number) => void;
  onDeleteCols: (col: number, count: number) => void;
  onFindEdgeCell: (row: number, col: number, dr: number, dc: number) => Promise<[number, number]>;
  onRequestViewport: (r0: number, r1: number, c0: number, c1: number) => void;
  onOpenFilterPopover: (col: number, anchorX: number, anchorY: number) => void;
  chartsOverlay?: React.ReactNode;
}

function shiftFormulaRefs(formula: string, dRow: number, dCol: number): string {
  if (!formula.startsWith("=")) return formula;
  return formula.replace(
    /(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g,
    (full, absC: string, colStr: string, absR: string, rowStr: string) => {
      let col = 0;
      const upper = colStr.toUpperCase();
      for (let i = 0; i < upper.length; i++) {
        col = col * 26 + (upper.charCodeAt(i) - 64);
      }
      col -= 1;
      const row = Number(rowStr) - 1;
      if (col < 0 || col >= GRID_MAX_COLS || row < 0 || row >= GRID_MAX_ROWS) return full;

      const newCol = absC ? col : Math.min(GRID_MAX_COLS - 1, Math.max(0, col + dCol));
      const newRow = absR ? row : Math.min(GRID_MAX_ROWS - 1, Math.max(0, row + dRow));
      return `${absC}${colToLetters(newCol)}${absR}${newRow + 1}`;
    }
  );
}

export function CanvasGrid({
  sheetIndex,
  sheetMeta,
  cellsMap,
  activeCell,
  selection,
  editingCell,
  editDraft,
  showGridlines,
  zoom,
  theme,
  darkCanvas = true,
  scrollToCellRequest,
  onSelectChange,
  onStartEdit,
  onEditDraftChange,
  onCommitEdit,
  onCancelEdit,
  onClearSelection,
  onCopySelection,
  onCutSelection,
  onPasteAtActive,
  onBatchEdit,
  onResizeCol,
  onResizeRow,
  onInsertRows,
  onDeleteRows,
  onInsertCols,
  onDeleteCols,
  onFindEdgeCell,
  onRequestViewport,
  onOpenFilterPopover,
  chartsOverlay,
}: CanvasGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorInputRef = useRef<HTMLInputElement>(null);
  const chartsLayerRef = useRef<HTMLDivElement>(null);

  // Zero-re-render virtual scroll state & coalesced rAF handle
  const scrollPosRef = useRef({ left: 0, top: 0 });
  const rafIdRef = useRef<number | null>(null);

  // Viewport IPC fetch cache + 60ms trailing debounce
  const fetchedBoundsRef = useRef<{
    sheet: number;
    r0: number;
    r1: number;
    c0: number;
    c1: number;
  } | null>(null);
  const fetchDebounceRef = useRef<number | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 960, height: 600 });
  const [cursorStyle, setCursorStyle] = useState<string>("cell");

  // Progressive scroll extent caps
  const [visibleRowCap, setVisibleRowCap] = useState(() =>
    Math.min(GRID_MAX_ROWS, Math.max(150, sheetMeta.used_max_row + 80))
  );
  const [visibleColCap, setVisibleColCap] = useState(() =>
    Math.min(GRID_MAX_COLS, Math.max(32, sheetMeta.used_max_col + 16))
  );
  const visibleRowCapRef = useRef(visibleRowCap);
  const visibleColCapRef = useRef(visibleColCap);
  visibleRowCapRef.current = visibleRowCap;
  visibleColCapRef.current = visibleColCap;

  const rowExpandTierRef = useRef(0);
  const colExpandTierRef = useRef(0);
  const pendingScrollCellRef = useRef<{ row: number; col: number } | null>(null);

  const dragStateRef = useRef<
    | { type: "none" }
    | { type: "select"; anchorRow: number; anchorCol: number }
    | { type: "col-resize"; col: number; startX: number; origWidth: number; curWidth: number }
    | { type: "row-resize"; row: number; startY: number; origHeight: number; curHeight: number }
    | { type: "fill"; baseRange: CellRange; curRange: CellRange }
  >({ type: "none" });

  const [resizeGuide, setResizeGuide] = useState<{
    axis: "col" | "row";
    pos: number;
    label: string;
  } | null>(null);
  const [fillPreview, setFillPreview] = useState<CellRange | null>(null);

  // Context Menu state
  const [contextMenu, setContextMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
    row: number;
    col: number;
  }>({ open: false, x: 0, y: 0, row: 0, col: 0 });

  // Formula Autocomplete state
  const [acCursorPos, setAcCursorPos] = useState(0);
  const [acSelectedIdx, setAcSelectedIdx] = useState(0);
  const [acDismissed, setAcDismissed] = useState(false);

  const scale = zoom / 100;
  const rowHeaderW = Math.round(ROW_HEADER_W * scale);
  const colHeaderH = Math.round(COL_HEADER_H * scale);

  const hiddenRowSet = useMemo(() => new Set(sheetMeta.hidden_rows), [sheetMeta.hidden_rows]);

  // O(log k) sparse column width deltas across 16,384 columns
  const colDeltas = useMemo<SparseDeltas>(() => {
    const entries = new Map<number, number>();
    for (const [cStr, w] of Object.entries(sheetMeta.col_widths)) {
      const c = Number(cStr);
      if (w !== DEFAULT_COL_WIDTH) {
        entries.set(c, w - DEFAULT_COL_WIDTH);
      }
    }
    const sorted = Array.from(entries.entries()).sort((a, b) => a[0] - b[0]);
    const prefixDelta: number[] = new Array(sorted.length + 1).fill(0);
    for (let i = 0; i < sorted.length; i++) {
      prefixDelta[i + 1] = prefixDelta[i] + sorted[i][1];
    }
    return { sorted, prefixDelta };
  }, [sheetMeta.col_widths]);

  // O(log k) sparse row height deltas across 1,048,576 rows
  const rowDeltas = useMemo<SparseDeltas>(() => {
    const entries = new Map<number, number>();
    for (const [rStr, h] of Object.entries(sheetMeta.row_heights)) {
      const r = Number(rStr);
      const eff = hiddenRowSet.has(r) ? 0 : h;
      if (eff !== DEFAULT_ROW_HEIGHT) {
        entries.set(r, eff - DEFAULT_ROW_HEIGHT);
      }
    }
    hiddenRowSet.forEach((r) => {
      entries.set(r, -DEFAULT_ROW_HEIGHT);
    });
    const sorted = Array.from(entries.entries()).sort((a, b) => a[0] - b[0]);
    const prefixDelta: number[] = new Array(sorted.length + 1).fill(0);
    for (let i = 0; i < sorted.length; i++) {
      prefixDelta[i + 1] = prefixDelta[i] + sorted[i][1];
    }
    return { sorted, prefixDelta };
  }, [sheetMeta.row_heights, hiddenRowSet]);

  const getColWidth = useCallback(
    (col: number) => (sheetMeta.col_widths[col] ?? DEFAULT_COL_WIDTH) * scale,
    [sheetMeta.col_widths, scale]
  );

  const getRowHeight = useCallback(
    (row: number) => {
      if (hiddenRowSet.has(row)) return 0;
      return (sheetMeta.row_heights[row] ?? DEFAULT_ROW_HEIGHT) * scale;
    },
    [sheetMeta.row_heights, hiddenRowSet, scale]
  );

  const getColLeft = useCallback(
    (col: number) => {
      const clamped = Math.min(GRID_MAX_COLS, Math.max(0, col));
      return lookupDeltaOffset(colDeltas, clamped, DEFAULT_COL_WIDTH) * scale;
    },
    [colDeltas, scale]
  );

  const getRowTop = useCallback(
    (row: number) => {
      const clamped = Math.min(GRID_MAX_ROWS, Math.max(0, row));
      return lookupDeltaOffset(rowDeltas, clamped, DEFAULT_ROW_HEIGHT) * scale;
    },
    [rowDeltas, scale]
  );

  const findColAt = useCallback(
    (unscaledX: number): number => {
      return binarySearchAxis(colDeltas, unscaledX, DEFAULT_COL_WIDTH, GRID_MAX_COLS - 1);
    },
    [colDeltas]
  );

  const findRowAt = useCallback(
    (unscaledY: number): number => {
      let r = binarySearchAxis(rowDeltas, unscaledY, DEFAULT_ROW_HEIGHT, GRID_MAX_ROWS - 1);
      while (r < GRID_MAX_ROWS - 1 && hiddenRowSet.has(r)) r++;
      return r;
    },
    [rowDeltas, hiddenRowSet]
  );

  const totalVirtualWidth = getColLeft(visibleColCap) + rowHeaderW;
  const totalVirtualHeight = getRowTop(visibleRowCap) + colHeaderH;
  const domWidth = Math.min(totalVirtualWidth, MAX_DOM_SCROLL_PX);
  const domHeight = Math.min(totalVirtualHeight, MAX_DOM_SCROLL_PX);

  const freezeRows = Math.min(sheetMeta.freeze_rows, 30);
  const freezeCols = Math.min(sheetMeta.freeze_cols, 15);
  const frozenW = getColLeft(freezeCols);
  const frozenH = getRowTop(freezeRows);

  // Merge lookup map for fast rendering
  const mergeLookup = useMemo(() => {
    const map = new Map<string, CellRange>();
    for (const m of sheetMeta.merges) {
      for (let r = m.start_row; r <= m.end_row; r++) {
        for (let c = m.start_col; c <= m.end_col; c++) {
          map.set(cellKey(r, c), m);
        }
      }
    }
    return map;
  }, [sheetMeta.merges]);

  // Compute current visible row/col range directly from scrollPosRef (no React state)
  const computeVisibleBounds = useCallback(() => {
    const scrollX = scrollPosRef.current.left / scale;
    const scrollY = scrollPosRef.current.top / scale;
    const bodyW = Math.max(200, viewportSize.width - rowHeaderW) / scale;
    const bodyH = Math.max(200, viewportSize.height - colHeaderH) / scale;
    const fW = frozenW / scale;
    const fH = frozenH / scale;

    const c0 = Math.max(freezeCols, findColAt(scrollX + fW));
    const c1 = Math.min(GRID_MAX_COLS - 1, findColAt(scrollX + bodyW) + 2);
    const r0 = Math.max(freezeRows, findRowAt(scrollY + fH));
    const r1 = Math.min(GRID_MAX_ROWS - 1, findRowAt(scrollY + bodyH) + 3);
    return { r0, r1, c0, c1 };
  }, [
    scale,
    viewportSize,
    rowHeaderW,
    colHeaderH,
    frozenW,
    frozenH,
    freezeCols,
    freezeRows,
    findColAt,
    findRowAt,
  ]);

  // Progressive scroll extent expansion helper
  const expandScrollExtentIfNeeded = useCallback((r1: number, c1: number) => {
    const curRowCap = visibleRowCapRef.current;
    if (curRowCap < GRID_MAX_ROWS && r1 >= curRowCap - 40) {
      const tier = rowExpandTierRef.current;
      const step = tier === 0 ? 200 : tier === 1 ? 500 : 2000;
      rowExpandTierRef.current = tier + 1;
      const next = Math.min(GRID_MAX_ROWS, Math.max(curRowCap + step, r1 + 80));
      if (next !== curRowCap) {
        visibleRowCapRef.current = next;
        setVisibleRowCap(next);
      }
    }

    const curColCap = visibleColCapRef.current;
    if (curColCap < GRID_MAX_COLS && c1 >= curColCap - 10) {
      const tier = colExpandTierRef.current;
      const step = tier === 0 ? 24 : 64;
      colExpandTierRef.current = tier + 1;
      const next = Math.min(GRID_MAX_COLS, Math.max(curColCap + step, c1 + 16));
      if (next !== curColCap) {
        visibleColCapRef.current = next;
        setVisibleColCap(next);
      }
    }
  }, []);

  // Debounced sparse viewport IPC requester (only fires when leaving buffered bounds)
  const requestViewportIfNeeded = useCallback(
    (immediate = false) => {
      const { r0, r1, c0, c1 } = computeVisibleBounds();
      const cached = fetchedBoundsRef.current;
      const insideCache =
        cached !== null &&
        cached.sheet === sheetIndex &&
        r0 >= cached.r0 &&
        r1 <= cached.r1 &&
        c0 >= cached.c0 &&
        c1 <= cached.c1;

      if (insideCache) return;

      const fireFetch = () => {
        const b = computeVisibleBounds();
        const nr0 = Math.max(0, b.r0 - VIEWPORT_BUFFER_ROWS);
        const nr1 = Math.min(GRID_MAX_ROWS - 1, b.r1 + VIEWPORT_BUFFER_ROWS);
        const nc0 = Math.max(0, b.c0 - VIEWPORT_BUFFER_COLS);
        const nc1 = Math.min(GRID_MAX_COLS - 1, b.c1 + VIEWPORT_BUFFER_COLS);
        fetchedBoundsRef.current = { sheet: sheetIndex, r0: nr0, r1: nr1, c0: nc0, c1: nc1 };
        onRequestViewport(nr0, nr1, nc0, nc1);
        if (freezeRows > 0 && nr0 > freezeRows) {
          onRequestViewport(0, freezeRows - 1, nc0, nc1);
        }
        if (freezeCols > 0 && nc0 > freezeCols) {
          onRequestViewport(nr0, nr1, 0, freezeCols - 1);
        }
      };

      if (fetchDebounceRef.current !== null) {
        window.clearTimeout(fetchDebounceRef.current);
        fetchDebounceRef.current = null;
      }

      if (immediate || cached === null || cached.sheet !== sheetIndex) {
        fireFetch();
      } else {
        fetchDebounceRef.current = window.setTimeout(() => {
          fetchDebounceRef.current = null;
          fireFetch();
        }, VIEWPORT_DEBOUNCE_MS);
      }
    },
    [computeVisibleBounds, sheetIndex, freezeRows, freezeCols, onRequestViewport]
  );

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (fetchDebounceRef.current !== null) {
        window.clearTimeout(fetchDebounceRef.current);
      }
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  // Reset scroll extent & viewport cache when active sheet changes
  useEffect(() => {
    fetchedBoundsRef.current = null;
    rowExpandTierRef.current = 0;
    colExpandTierRef.current = 0;
    const initR = Math.min(
      GRID_MAX_ROWS,
      Math.max(150, sheetMeta.used_max_row + 80, activeCell.row + 80)
    );
    const initC = Math.min(
      GRID_MAX_COLS,
      Math.max(32, sheetMeta.used_max_col + 16, activeCell.col + 16)
    );
    visibleRowCapRef.current = initR;
    visibleColCapRef.current = initC;
    setVisibleRowCap(initR);
    setVisibleColCap(initC);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ left: 0, top: 0 });
    }
    scrollPosRef.current = { left: 0, top: 0 };
    requestViewportIfNeeded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetIndex]);

  // Expand extent when sheet used_max grows (e.g., workbook opened on sheet 0)
  useEffect(() => {
    const neededR = Math.min(GRID_MAX_ROWS, sheetMeta.used_max_row + 80);
    const neededC = Math.min(GRID_MAX_COLS, sheetMeta.used_max_col + 16);
    if (neededR > visibleRowCapRef.current) {
      visibleRowCapRef.current = neededR;
      setVisibleRowCap(neededR);
    }
    if (neededC > visibleColCapRef.current) {
      visibleColCapRef.current = neededC;
      setVisibleColCap(neededC);
    }
  }, [sheetMeta.used_max_row, sheetMeta.used_max_col]);

  // Measure viewport via ResizeObserver
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Request viewport whenever viewportSize or freeze panes change
  useEffect(() => {
    requestViewportIfNeeded(true);
  }, [viewportSize, freezeRows, freezeCols, requestViewportIfNeeded]);

  // Focus inline editor when editing starts
  useEffect(() => {
    if (editingCell && editorInputRef.current) {
      editorInputRef.current.focus();
      setAcDismissed(false);
      setAcSelectedIdx(0);
      setAcCursorPos(editorInputRef.current.selectionStart ?? editDraft.length);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingCell]);

  // Latest render function stored in a ref so scroll events draw at 120 FPS with zero React re-renders
  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = viewportSize.width;
    const h = viewportSize.height;
    if (w <= 0 || h <= 0) return;

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const isDark = isDarkTheme(theme) && darkCanvas;
    const colors = CANVAS_PALETTES[isDark ? theme : "light"];

    ctx.fillStyle = colors.sheetBg;
    ctx.fillRect(0, 0, w, h);

    const normSel = normalizeRange(selection);
    const sx = scrollPosRef.current.left;
    const sy = scrollPosRef.current.top;

    if (chartsLayerRef.current) {
      chartsLayerRef.current.style.transform = `translate(${-sx}px, ${-sy}px)`;
    }

    const rowHeaderY = (r: number) => colHeaderH + getRowTop(r);

    const drawQuadrant = (
      rStart: number,
      rEnd: number,
      cStart: number,
      cEnd: number,
      offsetX: number,
      offsetY: number,
      clipX: number,
      clipY: number,
      clipW: number,
      clipH: number
    ) => {
      if (rEnd < rStart || cEnd < cStart || clipW <= 0 || clipH <= 0) return;

      ctx.save();
      ctx.beginPath();
      ctx.rect(clipX, clipY, clipW, clipH);
      ctx.clip();

      for (let r = rStart; r <= rEnd; r++) {
        const rh = getRowHeight(r);
        if (rh <= 0) continue;
        const ry = rowHeaderY(r) - offsetY;
        if (ry > clipY + clipH || ry + rh < clipY) continue;

        for (let c = cStart; c <= cEnd; c++) {
          const cw = getColWidth(c);
          const cx = rowHeaderW + getColLeft(c) - offsetX;
          if (cx > clipX + clipW || cx + cw < clipX) continue;

          const merge = mergeLookup.get(cellKey(r, c));
          if (merge && (merge.start_row !== r || merge.start_col !== c)) {
            continue;
          }

          let drawW = cw;
          let drawH = rh;
          if (merge) {
            drawW = getColLeft(merge.end_col + 1) - getColLeft(merge.start_col);
            drawH = getRowTop(merge.end_row + 1) - getRowTop(merge.start_row);
          }

          const cell = cellsMap.get(cellKey(r, c));
          let effectiveBg = colors.sheetBg;
          if (cell?.style.fill_color) {
            effectiveBg = isDark
              ? mapFillForDarkCanvas(cell.style.fill_color, colors.sheetBg)
              : cell.style.fill_color;
            ctx.fillStyle = effectiveBg;
            ctx.fillRect(cx, ry, drawW, drawH);
          } else if (merge) {
            ctx.fillStyle = colors.sheetBg;
            ctx.fillRect(cx, ry, drawW, drawH);
          }

          const inSel =
            r >= normSel.start_row &&
            r <= normSel.end_row &&
            c >= normSel.start_col &&
            c <= normSel.end_col;
          if (inSel && !(r === activeCell.row && c === activeCell.col)) {
            ctx.fillStyle = colors.selFill;
            ctx.fillRect(cx, ry, drawW, drawH);
          }

          if (showGridlines) {
            ctx.strokeStyle = colors.gridLine;
            ctx.lineWidth = 1;
            ctx.strokeRect(
              Math.floor(cx) + 0.5,
              Math.floor(ry) + 0.5,
              Math.round(drawW),
              Math.round(drawH)
            );
          }

          if (cell?.style.borders) {
            const b = cell.style.borders;
            if (b.top || b.bottom || b.left || b.right) {
              ctx.strokeStyle = isDark
                ? mapBorderForDarkCanvas(b.color || "#242424", effectiveBg)
                : b.color || "#242424";
              ctx.lineWidth = 1.25;
              ctx.beginPath();
              if (b.top) {
                ctx.moveTo(cx, Math.floor(ry) + 0.5);
                ctx.lineTo(cx + drawW, Math.floor(ry) + 0.5);
              }
              if (b.bottom) {
                ctx.moveTo(cx, Math.floor(ry + drawH) - 0.5);
                ctx.lineTo(cx + drawW, Math.floor(ry + drawH) - 0.5);
              }
              if (b.left) {
                ctx.moveTo(Math.floor(cx) + 0.5, ry);
                ctx.lineTo(Math.floor(cx) + 0.5, ry + drawH);
              }
              if (b.right) {
                ctx.moveTo(Math.floor(cx + drawW) - 0.5, ry);
                ctx.lineTo(Math.floor(cx + drawW) - 0.5, ry + drawH);
              }
              ctx.stroke();
            }
          }

          const af = sheetMeta.active_filter;
          const hasFilterButton = Boolean(
            af && r === af.header_row && c >= af.start_col && c <= af.end_col
          );
          const filterReserveW = hasFilterButton ? 18 : 0;

          if (cell && cell.display !== "") {
            const fSize = Math.max(8, Math.round((cell.style.font_size || 11) * scale * 1.15));
            const weight = cell.style.bold ? "700" : "400";
            const slant = cell.style.italic ? "italic " : "";
            ctx.font = `${slant}${weight} ${fSize}px "${cell.style.font_family || "Calibri"}", "Segoe UI", sans-serif`;
            ctx.fillStyle = isDark
              ? cell.is_error
                ? mapTextForDarkCanvas(colors.errorText, effectiveBg)
                : mapTextForDarkCanvas(cell.style.text_color, effectiveBg)
              : cell.is_error
                ? colors.errorText
                : cell.style.text_color || colors.cellText;

            let align = cell.style.h_align;
            if (align === "General") {
              if (cell.value_type === "Number") align = "Right";
              else if (cell.value_type === "Bool" || cell.value_type === "Error") align = "Center";
              else align = "Left";
            }

            const padX = Math.round(6 * scale);
            ctx.save();
            ctx.beginPath();
            ctx.rect(
              cx + 1,
              ry + 1,
              Math.max(0, drawW - 2 - filterReserveW),
              Math.max(0, drawH - 2)
            );
            ctx.clip();

            ctx.textBaseline = "middle";
            const textY = ry + drawH / 2 + 0.5;
            let textX = cx + padX;
            if (align === "Center") {
              ctx.textAlign = "center";
              textX = cx + Math.max(0, drawW - filterReserveW) / 2;
            } else if (align === "Right") {
              ctx.textAlign = "right";
              textX = cx + drawW - padX - filterReserveW;
            } else {
              ctx.textAlign = "left";
            }
            ctx.fillText(cell.display, textX, textY);

            if (cell.style.underline) {
              const m = ctx.measureText(cell.display);
              let ulStart = textX;
              if (align === "Center") ulStart = textX - m.width / 2;
              else if (align === "Right") ulStart = textX - m.width;
              ctx.strokeStyle = ctx.fillStyle;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(ulStart, textY + fSize * 0.45);
              ctx.lineTo(ulStart + m.width, textY + fSize * 0.45);
              ctx.stroke();
            }
            ctx.restore();
          }

          if (hasFilterButton && af) {
            const btnSize = 14;
            const bx = cx + drawW - btnSize - 3;
            const by = ry + (drawH - btnSize) / 2;
            const hasColFilter = Boolean(af.col_filters[c]);
            ctx.fillStyle = hasColFilter ? colors.accent : colors.headerBg;
            ctx.fillRect(bx, by, btnSize, btnSize);
            ctx.strokeStyle = colors.headerBorder;
            ctx.lineWidth = 1;
            ctx.strokeRect(bx + 0.5, by + 0.5, btnSize - 1, btnSize - 1);
            ctx.fillStyle = hasColFilter ? "#FFFFFF" : colors.filterIcon;
            ctx.beginPath();
            ctx.moveTo(bx + 3.5, by + 5);
            ctx.lineTo(bx + btnSize - 3.5, by + 5);
            ctx.lineTo(bx + btnSize / 2, by + btnSize - 4);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      // Selection Border & Fill Handle
      const selX = rowHeaderW + getColLeft(normSel.start_col) - offsetX;
      const selY = rowHeaderY(normSel.start_row) - offsetY;
      const selW = getColLeft(normSel.end_col + 1) - getColLeft(normSel.start_col);
      const selH = getRowTop(normSel.end_row + 1) - getRowTop(normSel.start_row);

      if (selW > 0 && selH > 0) {
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(selX + 0.5, selY + 0.5, selW - 1, selH - 1);

        const handleSize = 6;
        ctx.fillStyle = colors.accent;
        ctx.fillRect(
          selX + selW - handleSize / 2 - 0.5,
          selY + selH - handleSize / 2 - 0.5,
          handleSize,
          handleSize
        );
        ctx.strokeStyle = colors.sheetBg;
        ctx.lineWidth = 1;
        ctx.strokeRect(
          selX + selW - handleSize / 2 - 0.5,
          selY + selH - handleSize / 2 - 0.5,
          handleSize,
          handleSize
        );
      }

      if (fillPreview) {
        const fp = normalizeRange(fillPreview);
        const fx = rowHeaderW + getColLeft(fp.start_col) - offsetX;
        const fy = rowHeaderY(fp.start_row) - offsetY;
        const fw = getColLeft(fp.end_col + 1) - getColLeft(fp.start_col);
        const fh = getRowTop(fp.end_row + 1) - getRowTop(fp.start_row);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(fx + 1, fy + 1, fw - 2, fh - 2);
        ctx.restore();
      }

      ctx.restore();
    };

    const { r0, r1, c0, c1 } = computeVisibleBounds();

    drawQuadrant(
      r0,
      r1,
      c0,
      c1,
      sx,
      sy,
      rowHeaderW + frozenW,
      colHeaderH + frozenH,
      w - rowHeaderW - frozenW,
      h - colHeaderH - frozenH
    );

    if (freezeRows > 0) {
      drawQuadrant(
        0,
        freezeRows - 1,
        c0,
        c1,
        sx,
        0,
        rowHeaderW + frozenW,
        colHeaderH,
        w - rowHeaderW - frozenW,
        frozenH
      );
    }

    if (freezeCols > 0) {
      drawQuadrant(
        r0,
        r1,
        0,
        freezeCols - 1,
        0,
        sy,
        rowHeaderW,
        colHeaderH + frozenH,
        frozenW,
        h - colHeaderH - frozenH
      );
    }

    if (freezeRows > 0 && freezeCols > 0) {
      drawQuadrant(
        0,
        freezeRows - 1,
        0,
        freezeCols - 1,
        0,
        0,
        rowHeaderW,
        colHeaderH,
        frozenW,
        frozenH
      );
    }

    if (freezeRows > 0) {
      ctx.strokeStyle = colors.freezeLine;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rowHeaderW, colHeaderH + frozenH);
      ctx.lineTo(w, colHeaderH + frozenH);
      ctx.stroke();
    }
    if (freezeCols > 0) {
      ctx.strokeStyle = colors.freezeLine;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rowHeaderW + frozenW, colHeaderH);
      ctx.lineTo(rowHeaderW + frozenW, h);
      ctx.stroke();
    }

    // Column Headers
    const drawColHeaderSlice = (
      cStart: number,
      cEnd: number,
      offsetX: number,
      clipX: number,
      clipW: number
    ) => {
      if (cEnd < cStart || clipW <= 0) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipX, 0, clipW, colHeaderH);
      ctx.clip();

      ctx.font = `600 ${Math.round(11 * scale)}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let c = cStart; c <= cEnd; c++) {
        const cw = getColWidth(c);
        const cx = rowHeaderW + getColLeft(c) - offsetX;
        const isColSel = c >= normSel.start_col && c <= normSel.end_col;

        ctx.fillStyle = isColSel ? colors.headerActiveBg : colors.headerBg;
        ctx.fillRect(cx, 0, cw, colHeaderH);

        ctx.strokeStyle = colors.headerBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.floor(cx) + 0.5, 0.5, Math.round(cw), colHeaderH - 1);

        if (isColSel) {
          ctx.fillStyle = colors.accent;
          ctx.fillRect(cx, colHeaderH - 2, cw, 2);
        }

        ctx.fillStyle = isColSel ? colors.headerActiveText : colors.headerText;
        ctx.fillText(colToLetters(c), cx + cw / 2, colHeaderH / 2 + 0.5);
      }
      ctx.restore();
    };

    if (freezeCols > 0) {
      drawColHeaderSlice(0, freezeCols - 1, 0, rowHeaderW, frozenW);
    }
    drawColHeaderSlice(c0, c1, sx, rowHeaderW + frozenW, w - rowHeaderW - frozenW);

    // Row Headers
    const drawRowHeaderSlice = (
      rStart: number,
      rEnd: number,
      offsetY: number,
      clipY: number,
      clipH: number
    ) => {
      if (rEnd < rStart || clipH <= 0) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, clipY, rowHeaderW, clipH);
      ctx.clip();

      ctx.font = `600 ${Math.round(11 * scale)}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = rStart; r <= rEnd; r++) {
        const rh = getRowHeight(r);
        if (rh <= 0) continue;
        const ry = colHeaderH + getRowTop(r) - offsetY;
        const isRowSel = r >= normSel.start_row && r <= normSel.end_row;

        ctx.fillStyle = isRowSel ? colors.headerActiveBg : colors.headerBg;
        ctx.fillRect(0, ry, rowHeaderW, rh);

        ctx.strokeStyle = colors.headerBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, Math.floor(ry) + 0.5, rowHeaderW - 1, Math.round(rh));

        if (isRowSel) {
          ctx.fillStyle = colors.accent;
          ctx.fillRect(rowHeaderW - 2, ry, 2, rh);
        }

        ctx.fillStyle = isRowSel ? colors.headerActiveText : colors.headerText;
        ctx.fillText(String(r + 1), rowHeaderW / 2, ry + rh / 2 + 0.5);
      }
      ctx.restore();
    };

    if (freezeRows > 0) {
      drawRowHeaderSlice(0, freezeRows - 1, 0, colHeaderH, frozenH);
    }
    drawRowHeaderSlice(r0, r1, sy, colHeaderH + frozenH, h - colHeaderH - frozenH);

    // Top-left corner select-all box
    ctx.fillStyle = colors.headerBg;
    ctx.fillRect(0, 0, rowHeaderW, colHeaderH);
    ctx.strokeStyle = colors.headerBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, rowHeaderW - 1, colHeaderH - 1);
    ctx.fillStyle = isDark ? "#525252" : "#C8C6C4";
    ctx.beginPath();
    ctx.moveTo(rowHeaderW - 5, colHeaderH - 5);
    ctx.lineTo(rowHeaderW - 13, colHeaderH - 5);
    ctx.lineTo(rowHeaderW - 5, colHeaderH - 13);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }, [
    viewportSize,
    computeVisibleBounds,
    cellsMap,
    selection,
    activeCell,
    sheetMeta,
    showGridlines,
    scale,
    theme,
    darkCanvas,
    rowHeaderW,
    colHeaderH,
    frozenW,
    frozenH,
    freezeRows,
    freezeCols,
    getColWidth,
    getRowHeight,
    getColLeft,
    getRowTop,
    mergeLookup,
    fillPreview,
  ]);

  const drawCanvasRef = useRef(drawCanvas);
  drawCanvasRef.current = drawCanvas;

  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      drawCanvasRef.current();
    });
  }, []);

  // Redraw when data, selection, theme, or viewport size changes
  useEffect(() => {
    scheduleDraw();
  }, [drawCanvas, scheduleDraw]);

  // Perform the actual DOM scroll to reveal `(row, col)` using current virtual-to-DOM mapping
  const performScrollToCell = useCallback(
    (row: number, col: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const cellLeft = getColLeft(col);
      const cellTop = getRowTop(row);
      const cellW = getColWidth(col);
      const cellH = Math.max(getRowHeight(row), DEFAULT_ROW_HEIGHT * scale);

      const curVLeft = scrollPosRef.current.left;
      const curVTop = scrollPosRef.current.top;
      let nextVLeft = curVLeft;
      let nextVTop = curVTop;

      if (col >= freezeCols) {
        const minX = curVLeft + frozenW;
        const maxX = curVLeft + el.clientWidth - rowHeaderW;
        if (cellLeft < minX) nextVLeft = Math.max(0, cellLeft - frozenW);
        else if (cellLeft + cellW > maxX) {
          nextVLeft = Math.max(0, cellLeft + cellW - (el.clientWidth - rowHeaderW));
        }
      }

      if (row >= freezeRows) {
        const minY = curVTop + frozenH;
        const maxY = curVTop + el.clientHeight - colHeaderH;
        if (cellTop < minY) nextVTop = Math.max(0, cellTop - frozenH);
        else if (cellTop + cellH > maxY) {
          nextVTop = Math.max(0, cellTop + cellH - (el.clientHeight - colHeaderH));
        }
      }

      if (nextVLeft !== curVLeft || nextVTop !== curVTop) {
        scrollPosRef.current = { left: nextVLeft, top: nextVTop };
        const domLeft = virtualToDomScroll(nextVLeft, totalVirtualWidth, domWidth, el.clientWidth);
        const domTop = virtualToDomScroll(nextVTop, totalVirtualHeight, domHeight, el.clientHeight);
        el.scrollTo({ left: domLeft, top: domTop });
        scheduleDraw();
        requestViewportIfNeeded(true);
      }
    },
    [
      getColLeft,
      getRowTop,
      getColWidth,
      getRowHeight,
      scale,
      freezeCols,
      freezeRows,
      frozenW,
      frozenH,
      rowHeaderW,
      colHeaderH,
      totalVirtualWidth,
      totalVirtualHeight,
      domWidth,
      domHeight,
      scheduleDraw,
      requestViewportIfNeeded,
    ]
  );

  // Flush pending jump scroll after React commits expanded spacer dimensions
  useLayoutEffect(() => {
    const pending = pendingScrollCellRef.current;
    if (!pending) return;
    pendingScrollCellRef.current = null;
    performScrollToCell(pending.row, pending.col);
  }, [visibleRowCap, visibleColCap, performScrollToCell]);

  // Ensure active cell scrolls into view (immediately expanding progressive scroll extent if needed)
  const ensureCellVisible = useCallback(
    (row: number, col: number) => {
      let needsCapUpdate = false;
      if (row + 40 > visibleRowCapRef.current && visibleRowCapRef.current < GRID_MAX_ROWS) {
        const nextR = Math.min(GRID_MAX_ROWS, Math.max(visibleRowCapRef.current, row + 80));
        if (nextR !== visibleRowCapRef.current) {
          visibleRowCapRef.current = nextR;
          setVisibleRowCap(nextR);
          needsCapUpdate = true;
        }
      }
      if (col + 10 > visibleColCapRef.current && visibleColCapRef.current < GRID_MAX_COLS) {
        const nextC = Math.min(GRID_MAX_COLS, Math.max(visibleColCapRef.current, col + 16));
        if (nextC !== visibleColCapRef.current) {
          visibleColCapRef.current = nextC;
          setVisibleColCap(nextC);
          needsCapUpdate = true;
        }
      }

      if (needsCapUpdate) {
        pendingScrollCellRef.current = { row, col };
      } else {
        performScrollToCell(row, col);
      }
    },
    [performScrollToCell]
  );

  // Handle Name Box jump requests
  useEffect(() => {
    if (!scrollToCellRequest) return;
    ensureCellVisible(scrollToCellRequest.row, scrollToCellRequest.col);
  }, [scrollToCellRequest, ensureCellVisible]);

  // Coordinate hit-testing helpers (accounts for freeze panes & virtual scrollPosRef)
  const screenToCell = useCallback(
    (localX: number, localY: number) => {
      const inFrozenCols = freezeCols > 0 && localX >= rowHeaderW && localX < rowHeaderW + frozenW;
      const inFrozenRows = freezeRows > 0 && localY >= colHeaderH && localY < colHeaderH + frozenH;
      const effX = (localX - rowHeaderW + (inFrozenCols ? 0 : scrollPosRef.current.left)) / scale;
      const effY = (localY - colHeaderH + (inFrozenRows ? 0 : scrollPosRef.current.top)) / scale;
      return {
        row: Math.min(GRID_MAX_ROWS - 1, Math.max(0, findRowAt(effY))),
        col: Math.min(GRID_MAX_COLS - 1, Math.max(0, findColAt(effX))),
      };
    },
    [
      freezeCols,
      freezeRows,
      rowHeaderW,
      colHeaderH,
      frozenW,
      frozenH,
      scale,
      findRowAt,
      findColAt,
    ]
  );

  const hitTestHeaderResize = useCallback(
    (
      localX: number,
      localY: number
    ): { axis: "col"; col: number } | { axis: "row"; row: number } | null => {
      if (localY < colHeaderH && localX > rowHeaderW) {
        const inFrozen = freezeCols > 0 && localX < rowHeaderW + frozenW;
        const sx = inFrozen ? 0 : scrollPosRef.current.left;
        const effX = localX - rowHeaderW + sx;
        const c = findColAt(effX / scale);
        const rightEdge = rowHeaderW + getColLeft(c + 1) - sx;
        if (Math.abs(localX - rightEdge) <= 5) return { axis: "col", col: c };
        const leftEdge = rowHeaderW + getColLeft(c) - sx;
        if (c > 0 && Math.abs(localX - leftEdge) <= 5) return { axis: "col", col: c - 1 };
      }
      if (localX < rowHeaderW && localY > colHeaderH) {
        const inFrozen = freezeRows > 0 && localY < colHeaderH + frozenH;
        const sy = inFrozen ? 0 : scrollPosRef.current.top;
        const effY = localY - colHeaderH + sy;
        const r = findRowAt(effY / scale);
        const bottomEdge = colHeaderH + getRowTop(r + 1) - sy;
        if (Math.abs(localY - bottomEdge) <= 4) return { axis: "row", row: r };
        const topEdge = colHeaderH + getRowTop(r) - sy;
        if (r > 0 && Math.abs(localY - topEdge) <= 4) return { axis: "row", row: r - 1 };
      }
      return null;
    },
    [
      colHeaderH,
      rowHeaderW,
      freezeCols,
      freezeRows,
      frozenW,
      frozenH,
      scale,
      findColAt,
      findRowAt,
      getColLeft,
      getRowTop,
    ]
  );

  const isNearFillHandle = useCallback(
    (localX: number, localY: number): boolean => {
      const norm = normalizeRange(selection);
      const inFrozenCol = freezeCols > 0 && norm.end_col < freezeCols;
      const inFrozenRow = freezeRows > 0 && norm.end_row < freezeRows;
      const hx =
        rowHeaderW + getColLeft(norm.end_col + 1) - (inFrozenCol ? 0 : scrollPosRef.current.left);
      const hy =
        colHeaderH + getRowTop(norm.end_row + 1) - (inFrozenRow ? 0 : scrollPosRef.current.top);
      return Math.abs(localX - hx) <= 6 && Math.abs(localY - hy) <= 6;
    },
    [selection, freezeCols, freezeRows, rowHeaderW, colHeaderH, getColLeft, getRowTop]
  );

  const handleMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (contextMenu.open) {
      setContextMenu((prev) => ({ ...prev, open: false }));
    }
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    if (editingCell) {
      onCommitEdit("none");
    }

    const resizeHit = hitTestHeaderResize(localX, localY);
    if (resizeHit) {
      if (resizeHit.axis === "col") {
        const origW = sheetMeta.col_widths[resizeHit.col] ?? DEFAULT_COL_WIDTH;
        dragStateRef.current = {
          type: "col-resize",
          col: resizeHit.col,
          startX: e.clientX,
          origWidth: origW,
          curWidth: origW,
        };
      } else {
        const origH = sheetMeta.row_heights[resizeHit.row] ?? DEFAULT_ROW_HEIGHT;
        dragStateRef.current = {
          type: "row-resize",
          row: resizeHit.row,
          startY: e.clientY,
          origHeight: origH,
          curHeight: origH,
        };
      }
      return;
    }

    if (localX <= rowHeaderW && localY <= colHeaderH) {
      const maxR = Math.max(sheetMeta.used_max_row, 20);
      const maxC = Math.max(sheetMeta.used_max_col, 10);
      onSelectChange(
        { row: 0, col: 0 },
        { start_row: 0, start_col: 0, end_row: maxR, end_col: maxC }
      );
      scrollRef.current?.focus();
      return;
    }

    if (localY < colHeaderH && localX > rowHeaderW) {
      const { col } = screenToCell(localX, colHeaderH + 2);
      onSelectChange(
        { row: 0, col },
        { start_row: 0, start_col: col, end_row: Math.max(sheetMeta.used_max_row, 99), end_col: col }
      );
      scrollRef.current?.focus();
      return;
    }

    if (localX < rowHeaderW && localY > colHeaderH) {
      const { row } = screenToCell(rowHeaderW + 2, localY);
      onSelectChange(
        { row, col: 0 },
        { start_row: row, start_col: 0, end_row: row, end_col: Math.max(sheetMeta.used_max_col, 25) }
      );
      scrollRef.current?.focus();
      return;
    }

    if (isNearFillHandle(localX, localY)) {
      const norm = normalizeRange(selection);
      dragStateRef.current = { type: "fill", baseRange: norm, curRange: norm };
      setFillPreview(norm);
      return;
    }

    const { row, col } = screenToCell(localX, localY);
    const af = sheetMeta.active_filter;
    if (af && row === af.header_row && col >= af.start_col && col <= af.end_col) {
      const inFrozenCol = freezeCols > 0 && col < freezeCols;
      const cx = rowHeaderW + getColLeft(col) - (inFrozenCol ? 0 : scrollPosRef.current.left);
      const cw = getColWidth(col);
      if (localX >= cx + cw - 20) {
        onOpenFilterPopover(col, e.clientX, e.clientY);
        return;
      }
    }

    const merge = mergeLookup.get(cellKey(row, col));
    const targetRow = merge ? merge.start_row : row;
    const targetCol = merge ? merge.start_col : col;

    if (e.shiftKey) {
      onSelectChange(activeCell, {
        start_row: activeCell.row,
        start_col: activeCell.col,
        end_row: merge ? merge.end_row : row,
        end_col: merge ? merge.end_col : col,
      });
    } else {
      const endR = merge ? merge.end_row : targetRow;
      const endC = merge ? merge.end_col : targetCol;
      onSelectChange(
        { row: targetRow, col: targetCol },
        { start_row: targetRow, start_col: targetCol, end_row: endR, end_col: endC }
      );
      dragStateRef.current = { type: "select", anchorRow: targetRow, anchorCol: targetCol };
    }

    scrollRef.current?.focus();
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const { row, col } = screenToCell(
      Math.max(rowHeaderW + 1, localX),
      Math.max(colHeaderH + 1, localY)
    );

    const norm = normalizeRange(selection);
    const insideSel =
      row >= norm.start_row &&
      row <= norm.end_row &&
      col >= norm.start_col &&
      col <= norm.end_col;

    if (!insideSel) {
      const merge = mergeLookup.get(cellKey(row, col));
      const tr = merge ? merge.start_row : row;
      const tc = merge ? merge.start_col : col;
      onSelectChange(
        { row: tr, col: tc },
        {
          start_row: tr,
          start_col: tc,
          end_row: merge ? merge.end_row : tr,
          end_col: merge ? merge.end_col : tc,
        }
      );
    }

    setContextMenu({
      open: true,
      x: e.clientX,
      y: e.clientY,
      row,
      col,
    });
  };

  const handleMouseMove = useCallback(
    (e: ReactMouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      const drag = dragStateRef.current;
      if (drag.type === "none") {
        const hit = hitTestHeaderResize(localX, localY);
        if (hit) {
          setCursorStyle(hit.axis === "col" ? "col-resize" : "row-resize");
        } else if (isNearFillHandle(localX, localY)) {
          setCursorStyle("crosshair");
        } else if (localX < rowHeaderW || localY < colHeaderH) {
          setCursorStyle("pointer");
        } else {
          setCursorStyle("cell");
        }
        return;
      }

      if (drag.type === "col-resize") {
        const nextW = Math.min(
          600,
          Math.max(32, Math.round(drag.origWidth + (e.clientX - drag.startX) / scale))
        );
        drag.curWidth = nextW;
        setResizeGuide({ axis: "col", pos: localX, label: `${nextW} px` });
      } else if (drag.type === "row-resize") {
        const nextH = Math.min(
          400,
          Math.max(16, Math.round(drag.origHeight + (e.clientY - drag.startY) / scale))
        );
        drag.curHeight = nextH;
        setResizeGuide({ axis: "row", pos: localY, label: `${nextH} px` });
      } else if (drag.type === "select") {
        const { row, col } = screenToCell(localX, localY);
        onSelectChange(
          { row: drag.anchorRow, col: drag.anchorCol },
          { start_row: drag.anchorRow, start_col: drag.anchorCol, end_row: row, end_col: col }
        );
      } else if (drag.type === "fill") {
        const { row, col } = screenToCell(localX, localY);
        const base = drag.baseRange;
        const dr = Math.max(0, row - base.end_row);
        const dc = Math.max(0, col - base.end_col);
        const nextRange: CellRange =
          dr >= dc
            ? { ...base, end_row: Math.max(base.end_row, row) }
            : { ...base, end_col: Math.max(base.end_col, col) };
        drag.curRange = nextRange;
        setFillPreview(nextRange);
      }
    },
    [
      hitTestHeaderResize,
      isNearFillHandle,
      rowHeaderW,
      colHeaderH,
      scale,
      screenToCell,
      onSelectChange,
    ]
  );

  // Global mouseup to finish drags cleanly
  useEffect(() => {
    const onUp = () => {
      const drag = dragStateRef.current;
      if (drag.type === "none") return;
      dragStateRef.current = { type: "none" };
      setResizeGuide(null);
      setFillPreview(null);

      if (drag.type === "col-resize") {
        if (drag.curWidth !== drag.origWidth) onResizeCol(drag.col, drag.curWidth);
      } else if (drag.type === "row-resize") {
        if (drag.curHeight !== drag.origHeight) onResizeRow(drag.row, drag.curHeight);
      } else if (drag.type === "fill") {
        const base = drag.baseRange;
        const target = drag.curRange;
        const edits: CellEdit[] = [];

        if (target.end_row > base.end_row) {
          const baseRows = base.end_row - base.start_row + 1;
          for (let c = base.start_col; c <= base.end_col; c++) {
            const firstRaw = cellsMap.get(cellKey(base.start_row, c))?.raw ?? "";
            const secondRaw =
              baseRows >= 2 ? cellsMap.get(cellKey(base.start_row + 1, c))?.raw ?? "" : "";
            const num1 = Number(firstRaw);
            const num2 = Number(secondRaw);
            const isLinearSeries =
              baseRows >= 2 &&
              firstRaw.trim() !== "" &&
              secondRaw.trim() !== "" &&
              !Number.isNaN(num1) &&
              !Number.isNaN(num2);
            const step = isLinearSeries ? num2 - num1 : 1;

            for (let r = base.end_row + 1; r <= target.end_row; r++) {
              const offset = r - base.start_row;
              const srcRow = base.start_row + (offset % baseRows);
              const srcRaw = cellsMap.get(cellKey(srcRow, c))?.raw ?? "";
              let nextRaw = srcRaw;
              if (srcRaw.startsWith("=")) {
                nextRaw = shiftFormulaRefs(srcRaw, r - srcRow, 0);
              } else if (isLinearSeries) {
                nextRaw = String(num1 + offset * step);
              } else if (baseRows === 1 && firstRaw.trim() !== "" && !Number.isNaN(num1)) {
                nextRaw = String(num1 + (r - base.start_row));
              }
              edits.push({ row: r, col: c, raw: nextRaw });
            }
          }
        } else if (target.end_col > base.end_col) {
          const baseCols = base.end_col - base.start_col + 1;
          for (let r = base.start_row; r <= base.end_row; r++) {
            for (let c = base.end_col + 1; c <= target.end_col; c++) {
              const offset = c - base.start_col;
              const srcCol = base.start_col + (offset % baseCols);
              const srcRaw = cellsMap.get(cellKey(r, srcCol))?.raw ?? "";
              let nextRaw = srcRaw;
              if (srcRaw.startsWith("=")) {
                nextRaw = shiftFormulaRefs(srcRaw, 0, c - srcCol);
              } else if (
                baseCols === 1 &&
                srcRaw.trim() !== "" &&
                !Number.isNaN(Number(srcRaw))
              ) {
                nextRaw = String(Number(srcRaw) + offset);
              }
              edits.push({ row: r, col: c, raw: nextRaw });
            }
          }
        }

        if (edits.length > 0) {
          onBatchEdit(edits);
          onSelectChange({ row: base.start_row, col: base.start_col }, target);
        }
      }
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [cellsMap, onBatchEdit, onResizeCol, onResizeRow, onSelectChange]);

  const handleDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    // Double-click column header right border -> auto-fit column width
    const resizeHit = hitTestHeaderResize(localX, localY);
    if (resizeHit?.axis === "col") {
      const col = resizeHit.col;
      const ctx = canvasRef.current?.getContext("2d");
      let maxW = 54;
      if (ctx) {
        ctx.save();
        ctx.font = `600 ${Math.round(11 * scale)}px "Segoe UI", sans-serif`;
        maxW = Math.max(maxW, ctx.measureText(colToLetters(col)).width / scale + 24);
        const { r0, r1 } = computeVisibleBounds();
        const scanMin = Math.max(0, r0 - 40);
        const scanMax = Math.min(GRID_MAX_ROWS - 1, r1 + 40);
        cellsMap.forEach((cell) => {
          if (cell.col !== col || cell.display === "") return;
          if (cell.row < scanMin || cell.row > scanMax) return;
          const fSize = Math.max(8, Math.round((cell.style.font_size || 11) * 1.15));
          const weight = cell.style.bold ? "700" : "400";
          const slant = cell.style.italic ? "italic " : "";
          ctx.font = `${slant}${weight} ${fSize}px "${cell.style.font_family || "Calibri"}", "Segoe UI", sans-serif`;
          const measured = ctx.measureText(cell.display).width + 18;
          if (measured > maxW) maxW = measured;
        });
        ctx.restore();
      }
      onResizeCol(col, Math.min(480, Math.max(48, Math.ceil(maxW))));
      return;
    }

    if (localX <= rowHeaderW || localY <= colHeaderH) return;
    const { row, col } = screenToCell(localX, localY);
    const merge = mergeLookup.get(cellKey(row, col));
    const r = merge ? merge.start_row : row;
    const c = merge ? merge.start_col : col;
    onStartEdit(r, c);
  };

  const moveSelection = useCallback(
    (dRow: number, dCol: number, extend: boolean) => {
      const nextRow = ((): number => {
        let r = Math.min(
          GRID_MAX_ROWS - 1,
          Math.max(0, (extend ? selection.end_row : activeCell.row) + dRow)
        );
        const step = dRow >= 0 ? 1 : -1;
        while (hiddenRowSet.has(r) && r > 0 && r < GRID_MAX_ROWS - 1) r += step;
        return r;
      })();
      const nextCol = Math.min(
        GRID_MAX_COLS - 1,
        Math.max(0, (extend ? selection.end_col : activeCell.col) + dCol)
      );

      if (extend) {
        onSelectChange(activeCell, {
          start_row: activeCell.row,
          start_col: activeCell.col,
          end_row: nextRow,
          end_col: nextCol,
        });
      } else {
        onSelectChange(
          { row: nextRow, col: nextCol },
          { start_row: nextRow, start_col: nextCol, end_row: nextRow, end_col: nextCol }
        );
      }
      ensureCellVisible(nextRow, nextCol);
    },
    [activeCell, selection, hiddenRowSet, onSelectChange, ensureCellVisible]
  );

  const jumpEdge = useCallback(
    (dr: number, dc: number, extend: boolean) => {
      const baseR = extend ? selection.end_row : activeCell.row;
      const baseC = extend ? selection.end_col : activeCell.col;
      void onFindEdgeCell(baseR, baseC, dr, dc).then(([nr, nc]) => {
        if (extend) {
          onSelectChange(activeCell, {
            start_row: activeCell.row,
            start_col: activeCell.col,
            end_row: nr,
            end_col: nc,
          });
        } else {
          onSelectChange(
            { row: nr, col: nc },
            { start_row: nr, start_col: nc, end_row: nr, end_col: nc }
          );
        }
        ensureCellVisible(nr, nc);
      });
    },
    [activeCell, selection, onFindEdgeCell, onSelectChange, ensureCellVisible]
  );

  const handleGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editingCell) return;

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "c") {
        e.preventDefault();
        onCopySelection();
        return;
      }
      if (k === "x") {
        e.preventDefault();
        onCutSelection();
        return;
      }
      if (k === "v") {
        e.preventDefault();
        onPasteAtActive();
        return;
      }
      if (k === "home") {
        e.preventDefault();
        if (e.shiftKey) {
          onSelectChange(activeCell, {
            start_row: activeCell.row,
            start_col: activeCell.col,
            end_row: 0,
            end_col: 0,
          });
        } else {
          onSelectChange(
            { row: 0, col: 0 },
            { start_row: 0, start_col: 0, end_row: 0, end_col: 0 }
          );
        }
        ensureCellVisible(0, 0);
        return;
      }
      if (k === "end") {
        e.preventDefault();
        const endR = Math.min(GRID_MAX_ROWS - 1, sheetMeta.used_max_row);
        const endC = Math.min(GRID_MAX_COLS - 1, sheetMeta.used_max_col);
        if (e.shiftKey) {
          onSelectChange(activeCell, {
            start_row: activeCell.row,
            start_col: activeCell.col,
            end_row: endR,
            end_col: endC,
          });
        } else {
          onSelectChange(
            { row: endR, col: endC },
            { start_row: endR, start_col: endC, end_row: endR, end_col: endC }
          );
        }
        ensureCellVisible(endR, endC);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        jumpEdge(-1, 0, e.shiftKey);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        jumpEdge(1, 0, e.shiftKey);
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        jumpEdge(0, -1, e.shiftKey);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        jumpEdge(0, 1, e.shiftKey);
        return;
      }
      return;
    }

    const pageRows = Math.max(15, Math.floor((viewportSize.height - colHeaderH) / (DEFAULT_ROW_HEIGHT * scale)) - 2);

    switch (e.key) {
      case "ArrowUp":
        e.preventDefault();
        moveSelection(-1, 0, e.shiftKey);
        break;
      case "ArrowDown":
        e.preventDefault();
        moveSelection(1, 0, e.shiftKey);
        break;
      case "ArrowLeft":
        e.preventDefault();
        moveSelection(0, -1, e.shiftKey);
        break;
      case "ArrowRight":
        e.preventDefault();
        moveSelection(0, 1, e.shiftKey);
        break;
      case "Tab":
        e.preventDefault();
        moveSelection(0, e.shiftKey ? -1 : 1, false);
        break;
      case "Enter":
        e.preventDefault();
        moveSelection(e.shiftKey ? -1 : 1, 0, false);
        break;
      case "PageDown":
        e.preventDefault();
        moveSelection(pageRows, 0, e.shiftKey);
        break;
      case "PageUp":
        e.preventDefault();
        moveSelection(-pageRows, 0, e.shiftKey);
        break;
      case "Home":
        e.preventDefault();
        if (e.shiftKey) {
          onSelectChange(activeCell, {
            start_row: activeCell.row,
            start_col: activeCell.col,
            end_row: selection.end_row,
            end_col: 0,
          });
        } else {
          onSelectChange(
            { row: activeCell.row, col: 0 },
            { start_row: activeCell.row, start_col: 0, end_row: activeCell.row, end_col: 0 }
          );
        }
        ensureCellVisible(activeCell.row, 0);
        break;
      case "F2":
        e.preventDefault();
        onStartEdit(activeCell.row, activeCell.col);
        break;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        onClearSelection();
        break;
      default:
        if (e.key.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          onStartEdit(activeCell.row, activeCell.col, e.key);
        }
    }
  };

  // Inline editor geometry (reads scrollPosRef at edit start / editDraft updates)
  const editorRect = useMemo(() => {
    if (!editingCell) return null;
    const { row, col } = editingCell;
    const merge = mergeLookup.get(cellKey(row, col));
    const r = merge ? merge.start_row : row;
    const c = merge ? merge.start_col : col;
    const inFrozenCol = freezeCols > 0 && c < freezeCols;
    const inFrozenRow = freezeRows > 0 && r < freezeRows;
    const left = rowHeaderW + getColLeft(c) - (inFrozenCol ? 0 : scrollPosRef.current.left);
    const top = colHeaderH + getRowTop(r) - (inFrozenRow ? 0 : scrollPosRef.current.top);
    const width = merge
      ? getColLeft(merge.end_col + 1) - getColLeft(merge.start_col)
      : getColWidth(c);
    const height = merge
      ? getRowTop(merge.end_row + 1) - getRowTop(merge.start_row)
      : Math.max(getRowHeight(r), DEFAULT_ROW_HEIGHT * scale);
    return { left, top, width: Math.max(width, 90), height };
  }, [
    editingCell,
    mergeLookup,
    freezeCols,
    freezeRows,
    rowHeaderW,
    colHeaderH,
    getColLeft,
    getRowTop,
    getColWidth,
    getRowHeight,
    scale,
  ]);

  const inlineEditorColors = useMemo(() => {
    if (!editingCell) return undefined;
    const isDark = isDarkTheme(theme) && darkCanvas;
    const palette = CANVAS_PALETTES[isDark ? theme : "light"];
    const cell = cellsMap.get(cellKey(editingCell.row, editingCell.col));
    const rawFill = cell?.style.fill_color ?? null;
    const backgroundColor = rawFill
      ? isDark
        ? mapFillForDarkCanvas(rawFill, palette.sheetBg)
        : rawFill
      : palette.sheetBg;
    const color = isDark
      ? mapTextForDarkCanvas(cell?.style.text_color ?? null, backgroundColor)
      : cell?.style.text_color || palette.cellText;
    return { backgroundColor, color };
  }, [editingCell, cellsMap, theme, darkCanvas]);

  const acMatch = useMemo(() => {
    if (!editingCell || acDismissed) return null;
    return getFormulaAutocompleteMatch(editDraft, acCursorPos);
  }, [editingCell, acDismissed, editDraft, acCursorPos]);

  const editorScreenAnchor = useMemo(() => {
    if (!editorRect || !acMatch || !canvasRef.current) return null;
    const box = canvasRef.current.getBoundingClientRect();
    return {
      left: box.left + editorRect.left,
      top: box.top + editorRect.top,
      height: editorRect.height,
    };
  }, [editorRect, acMatch]);

  const applyAutocompletePick = useCallback(
    (fnName: string) => {
      if (!acMatch) return;
      const before = editDraft.slice(0, acMatch.startIdx);
      const after = editDraft.slice(acMatch.endIdx);
      const nextDraft = `${before}${fnName}(${after}`;
      const nextCursor = before.length + fnName.length + 1;
      onEditDraftChange(nextDraft);
      setAcCursorPos(nextCursor);
      setAcSelectedIdx(0);
      setAcDismissed(false);
      window.requestAnimationFrame(() => {
        const inp = editorInputRef.current;
        if (inp) {
          inp.focus();
          inp.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [acMatch, editDraft, onEditDraftChange]
  );

  return (
    <div
      ref={scrollRef}
      className="veltro-grid-viewport"
      tabIndex={0}
      onKeyDown={handleGridKeyDown}
      onScroll={(e) => {
        const el = e.currentTarget;
        const left = domToVirtualScroll(el.scrollLeft, totalVirtualWidth, domWidth, el.clientWidth);
        const top = domToVirtualScroll(el.scrollTop, totalVirtualHeight, domHeight, el.clientHeight);
        scrollPosRef.current = { left, top };
        if (contextMenu.open) {
          setContextMenu((prev) => ({ ...prev, open: false }));
        }
        scheduleDraw();

        const { r1, c1 } = computeVisibleBounds();
        expandScrollExtentIfNeeded(r1, c1);
        requestViewportIfNeeded(false);
      }}
      aria-label="Tablo Alanı"
    >
      {/* Virtual scrollable spacer (clamped safely at MAX_DOM_SCROLL_PX = 8M px) */}
      <div
        className="veltro-grid-spacer"
        style={{ width: domWidth, height: domHeight }}
      >
        <div
          className="veltro-grid-sticky"
          style={{ width: viewportSize.width, height: viewportSize.height }}
        >
          <canvas
            ref={canvasRef}
            className="veltro-grid-canvas"
            style={{ width: viewportSize.width, height: viewportSize.height, cursor: cursorStyle }}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
          />

          {/* Floating Chart Overlay */}
          {chartsOverlay ? (
            <div
              ref={chartsLayerRef}
              className="veltro-grid-charts-layer"
              style={{
                left: rowHeaderW,
                top: colHeaderH,
                transform: `translate(${-scrollPosRef.current.left}px, ${-scrollPosRef.current.top}px)`,
              }}
            >
              {chartsOverlay}
            </div>
          ) : null}

          {/* Resize Guide */}
          {resizeGuide ? (
            <div
              className={`veltro-resize-guide veltro-resize-guide--${resizeGuide.axis}`}
              style={
                resizeGuide.axis === "col" ? { left: resizeGuide.pos } : { top: resizeGuide.pos }
              }
            >
              <span className="veltro-resize-tooltip">{resizeGuide.label}</span>
            </div>
          ) : null}

          {/* Inline Cell Editor */}
          {editingCell && editorRect ? (
            <input
              ref={editorInputRef}
              type="text"
              className="veltro-grid-inline-editor"
              value={editDraft}
              onChange={(e) => {
                setAcDismissed(false);
                setAcSelectedIdx(0);
                setAcCursorPos(e.target.selectionStart ?? e.target.value.length);
                onEditDraftChange(e.target.value);
              }}
              onClick={(e) => {
                setAcCursorPos(e.currentTarget.selectionStart ?? editDraft.length);
              }}
              onKeyUp={(e) => {
                if (
                  e.key !== "ArrowDown" &&
                  e.key !== "ArrowUp" &&
                  e.key !== "Tab" &&
                  e.key !== "Enter"
                ) {
                  setAcCursorPos(e.currentTarget.selectionStart ?? editDraft.length);
                }
              }}
              onKeyDown={(e) => {
                if (acMatch && acMatch.items.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    e.stopPropagation();
                    setAcSelectedIdx((idx) => (idx + 1) % acMatch.items.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    e.stopPropagation();
                    setAcSelectedIdx(
                      (idx) => (idx - 1 + acMatch.items.length) % acMatch.items.length
                    );
                    return;
                  }
                  if (e.key === "Tab" || e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    const picked =
                      acMatch.items[Math.min(acSelectedIdx, acMatch.items.length - 1)];
                    if (picked) applyAutocompletePick(picked.name);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setAcDismissed(true);
                    return;
                  }
                }

                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  onCommitEdit(e.shiftKey ? "up" : "down");
                  scrollRef.current?.focus();
                } else if (e.key === "Tab") {
                  e.preventDefault();
                  e.stopPropagation();
                  onCommitEdit(e.shiftKey ? "left" : "right");
                  scrollRef.current?.focus();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onCancelEdit();
                  scrollRef.current?.focus();
                }
              }}
              style={{
                left: editorRect.left,
                top: editorRect.top,
                minWidth: editorRect.width,
                height: editorRect.height,
                backgroundColor: inlineEditorColors?.backgroundColor,
                color: inlineEditorColors?.color,
              }}
              aria-label="Hücre Düzenleyici"
            />
          ) : null}
        </div>
      </div>

      {/* Live Formula Autocomplete Portal */}
      <FormulaAutocomplete
        items={acMatch?.items ?? []}
        selectedIndex={Math.min(acSelectedIdx, Math.max(0, (acMatch?.items.length ?? 1) - 1))}
        anchorRect={editorScreenAnchor}
        onSelectIndex={setAcSelectedIdx}
        onPick={applyAutocompletePick}
      />

      {/* Portaled Right-Click Context Menu */}
      <GridContextMenu
        open={contextMenu.open}
        x={contextMenu.x}
        y={contextMenu.y}
        onClose={() => setContextMenu((prev) => ({ ...prev, open: false }))}
        onCut={onCutSelection}
        onCopy={onCopySelection}
        onPaste={onPasteAtActive}
        onInsertRow={() => onInsertRows(contextMenu.row, 1)}
        onDeleteRow={() => onDeleteRows(contextMenu.row, 1)}
        onInsertCol={() => onInsertCols(contextMenu.col, 1)}
        onDeleteCol={() => onDeleteCols(contextMenu.col, 1)}
        onClear={onClearSelection}
      />
    </div>
  );
}
