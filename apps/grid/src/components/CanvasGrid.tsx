import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isDarkTheme, type ThemeMode } from "@veltro/ui";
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

const ROW_HEADER_W = 50;
const COL_HEADER_H = 26;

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
  onRequestViewport: (r0: number, r1: number, c0: number, c1: number) => void;
  onOpenFilterPopover: (col: number, anchorX: number, anchorY: number) => void;
  chartsOverlay?: React.ReactNode;
}

function shiftFormulaRefs(formula: string, dRow: number, dCol: number): string {
  if (!formula.startsWith("=")) return formula;
  return formula.replace(/(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g, (full, absC, colStr, absR, rowStr) => {
    // Skip function names followed by '(' isn't matched because digits are required
    let col = 0;
    const upper = colStr.toUpperCase();
    for (let i = 0; i < upper.length; i++) {
      col = col * 26 + (upper.charCodeAt(i) - 64);
    }
    col -= 1;
    const row = Number(rowStr) - 1;
    if (col < 0 || col > 16_383 || row < 0 || row > 1_048_575) return full;

    const newCol = absC ? col : Math.max(0, col + dCol);
    const newRow = absR ? row : Math.max(0, row + dRow);
    return `${absC}${colToLetters(newCol)}${absR}${newRow + 1}`;
  });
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
  onRequestViewport,
  onOpenFilterPopover,
  chartsOverlay,
}: CanvasGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorInputRef = useRef<HTMLInputElement>(null);

  const [viewportSize, setViewportSize] = useState({ width: 960, height: 600 });
  const [scrollPos, setScrollPos] = useState({ left: 0, top: 0 });
  const [cursorStyle, setCursorStyle] = useState<string>("cell");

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

  const scale = zoom / 100;
  const rowHeaderW = Math.round(ROW_HEADER_W * scale);
  const colHeaderH = Math.round(COL_HEADER_H * scale);

  const hiddenRowSet = useMemo(() => new Set(sheetMeta.hidden_rows), [sheetMeta.hidden_rows]);

  // Column prefix offsets (unscaled logical px)
  const colPrefix = useMemo(() => {
    const prefix = new Float64Array(GRID_MAX_COLS + 1);
    for (let c = 0; c < GRID_MAX_COLS; c++) {
      const w = sheetMeta.col_widths[c] ?? DEFAULT_COL_WIDTH;
      prefix[c + 1] = prefix[c] + w;
    }
    return prefix;
  }, [sheetMeta.col_widths]);

  // Sparse row height deltas for O(log k) lookup across 100,000+ rows
  const rowDeltas = useMemo(() => {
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
    (col: number) => colPrefix[Math.min(GRID_MAX_COLS, Math.max(0, col))] * scale,
    [colPrefix, scale]
  );

  const getRowTop = useCallback(
    (row: number) => {
      const clamped = Math.min(GRID_MAX_ROWS, Math.max(0, row));
      const { sorted, prefixDelta } = rowDeltas;
      // Binary search count of modified rows < clamped
      let lo = 0;
      let hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid][0] < clamped) lo = mid + 1;
        else hi = mid;
      }
      return (clamped * DEFAULT_ROW_HEIGHT + prefixDelta[lo]) * scale;
    },
    [rowDeltas, scale]
  );

  const findColAt = useCallback(
    (unscaledX: number): number => {
      if (unscaledX <= 0) return 0;
      let lo = 0;
      let hi = GRID_MAX_COLS - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (colPrefix[mid] <= unscaledX) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
    [colPrefix]
  );

  const findRowAt = useCallback(
    (unscaledY: number): number => {
      if (unscaledY <= 0) return 0;
      let lo = 0;
      let hi = GRID_MAX_ROWS - 1;
      const { sorted, prefixDelta } = rowDeltas;
      const topOf = (r: number) => {
        let a = 0;
        let b = sorted.length;
        while (a < b) {
          const m = (a + b) >> 1;
          if (sorted[m][0] < r) a = m + 1;
          else b = m;
        }
        return r * DEFAULT_ROW_HEIGHT + prefixDelta[a];
      };
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (topOf(mid) <= unscaledY) lo = mid;
        else hi = mid - 1;
      }
      // Advance past hidden rows if hit directly
      let r = lo;
      while (r < GRID_MAX_ROWS - 1 && hiddenRowSet.has(r)) r++;
      return r;
    },
    [rowDeltas, hiddenRowSet]
  );

  const totalWidth = getColLeft(GRID_MAX_COLS) + rowHeaderW;
  const totalHeight = getRowTop(GRID_MAX_ROWS) + colHeaderH;

  const freezeRows = Math.min(sheetMeta.freeze_rows, 30);
  const freezeCols = Math.min(sheetMeta.freeze_cols, 15);
  const frozenW = getColLeft(freezeCols);
  const frozenH = getRowTop(freezeRows);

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

  // Compute visible row/col range for viewport prefetching & rendering
  const visibleBounds = useMemo(() => {
    const scrollX = scrollPos.left / scale;
    const scrollY = scrollPos.top / scale;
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
    scrollPos,
    viewportSize,
    scale,
    rowHeaderW,
    colHeaderH,
    frozenW,
    frozenH,
    freezeCols,
    freezeRows,
    findColAt,
    findRowAt,
  ]);

  // Request viewport cells whenever visible bounds or sheet changes
  useEffect(() => {
    const r0 = Math.max(0, visibleBounds.r0 - 10);
    const r1 = Math.min(GRID_MAX_ROWS - 1, visibleBounds.r1 + 20);
    const c0 = Math.max(0, visibleBounds.c0 - 4);
    const c1 = Math.min(GRID_MAX_COLS - 1, visibleBounds.c1 + 8);
    onRequestViewport(r0, r1, c0, c1);
    if (freezeRows > 0 || freezeCols > 0) {
      onRequestViewport(0, Math.max(freezeRows, r1), 0, Math.max(freezeCols, c1));
    }
  }, [sheetIndex, visibleBounds, freezeRows, freezeCols, onRequestViewport]);

  // Focus inline editor when editing starts
  useEffect(() => {
    if (editingCell && editorInputRef.current) {
      editorInputRef.current.focus();
    }
  }, [editingCell]);

  // Ensure active cell scrolls into view when moved via keyboard
  const ensureCellVisible = useCallback(
    (row: number, col: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const cellLeft = getColLeft(col);
      const cellTop = getRowTop(row);
      const cellW = getColWidth(col);
      const cellH = Math.max(getRowHeight(row), DEFAULT_ROW_HEIGHT * scale);

      let nextLeft = el.scrollLeft;
      let nextTop = el.scrollTop;

      if (col >= freezeCols) {
        const minX = el.scrollLeft + frozenW;
        const maxX = el.scrollLeft + el.clientWidth - rowHeaderW;
        if (cellLeft < minX) nextLeft = Math.max(0, cellLeft - frozenW);
        else if (cellLeft + cellW > maxX) {
          nextLeft = Math.max(0, cellLeft + cellW - (el.clientWidth - rowHeaderW));
        }
      }

      if (row >= freezeRows) {
        const minY = el.scrollTop + frozenH;
        const maxY = el.scrollTop + el.clientHeight - colHeaderH;
        if (cellTop < minY) nextTop = Math.max(0, cellTop - frozenH);
        else if (cellTop + cellH > maxY) {
          nextTop = Math.max(0, cellTop + cellH - (el.clientHeight - colHeaderH));
        }
      }

      if (nextLeft !== el.scrollLeft || nextTop !== el.scrollTop) {
        el.scrollTo({ left: nextLeft, top: nextTop });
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
    ]
  );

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

  // High-FPS Canvas 2D Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rafId = window.requestAnimationFrame(() => {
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
      const sx = scrollPos.left;
      const sy = scrollPos.top;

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

        // 1. Background & Gridlines & Selection Highlight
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
            if (cell?.style.fill_color) {
              ctx.fillStyle = cell.style.fill_color;
              ctx.fillRect(cx, ry, drawW, drawH);
            } else if (merge) {
              ctx.fillStyle = colors.sheetBg;
              ctx.fillRect(cx, ry, drawW, drawH);
            }

            // Selection tint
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

            // Explicit cell borders
            if (cell?.style.borders) {
              const b = cell.style.borders;
              if (b.top || b.bottom || b.left || b.right) {
                ctx.strokeStyle = b.color || (isDark ? "#E5E5E5" : "#242424");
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

            // Cell text
            if (cell && cell.display !== "") {
              const fSize = Math.max(8, Math.round((cell.style.font_size || 11) * scale * 1.15));
              const weight = cell.style.bold ? "700" : "400";
              const slant = cell.style.italic ? "italic " : "";
              ctx.font = `${slant}${weight} ${fSize}px "${cell.style.font_family || "Calibri"}", "Segoe UI", sans-serif`;
              ctx.fillStyle = cell.is_error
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

            // Active Filter button on header row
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

        // 2. Selection Border & Fill Handle
        const selX = rowHeaderW + getColLeft(normSel.start_col) - offsetX;
        const selY = rowHeaderY(normSel.start_row) - offsetY;
        const selW = getColLeft(normSel.end_col + 1) - getColLeft(normSel.start_col);
        const selH = getRowTop(normSel.end_row + 1) - getRowTop(normSel.start_row);

        if (selW > 0 && selH > 0) {
          ctx.strokeStyle = colors.accent;
          ctx.lineWidth = 2;
          ctx.strokeRect(selX + 0.5, selY + 0.5, selW - 1, selH - 1);

          // Fill handle at bottom-right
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

        // Fill preview dashed rect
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

      const rowHeaderY = (r: number) => colHeaderH + getRowTop(r);

      const { r0, r1, c0, c1 } = visibleBounds;

      // Body (scrollable)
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

      // Frozen top rows (scrolls horizontally)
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

      // Frozen left cols (scrolls vertically)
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

      // Frozen top-left corner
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

      // Freeze divider lines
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

      // Top-left corner select-all triangle box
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
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [
    viewportSize,
    scrollPos,
    visibleBounds,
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

  // Coordinate hit-testing helpers (accounts for freeze panes)
  const screenToCell = useCallback(
    (localX: number, localY: number) => {
      const inFrozenCols = freezeCols > 0 && localX >= rowHeaderW && localX < rowHeaderW + frozenW;
      const inFrozenRows = freezeRows > 0 && localY >= colHeaderH && localY < colHeaderH + frozenH;
      const effX = (localX - rowHeaderW + (inFrozenCols ? 0 : scrollPos.left)) / scale;
      const effY = (localY - colHeaderH + (inFrozenRows ? 0 : scrollPos.top)) / scale;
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
      scrollPos,
      scale,
      findRowAt,
      findColAt,
    ]
  );

  const hitTestHeaderResize = useCallback(
    (localX: number, localY: number): { axis: "col"; col: number } | { axis: "row"; row: number } | null => {
      if (localY < colHeaderH && localX > rowHeaderW) {
        const inFrozen = freezeCols > 0 && localX < rowHeaderW + frozenW;
        const effX = localX - rowHeaderW + (inFrozen ? 0 : scrollPos.left);
        const c = findColAt(effX / scale);
        const rightEdge = rowHeaderW + getColLeft(c + 1) - (inFrozen ? 0 : scrollPos.left);
        if (Math.abs(localX - rightEdge) <= 5) return { axis: "col", col: c };
        const leftEdge = rowHeaderW + getColLeft(c) - (inFrozen ? 0 : scrollPos.left);
        if (c > 0 && Math.abs(localX - leftEdge) <= 5) return { axis: "col", col: c - 1 };
      }
      if (localX < rowHeaderW && localY > colHeaderH) {
        const inFrozen = freezeRows > 0 && localY < colHeaderH + frozenH;
        const effY = localY - colHeaderH + (inFrozen ? 0 : scrollPos.top);
        const r = findRowAt(effY / scale);
        const bottomEdge = colHeaderH + getRowTop(r + 1) - (inFrozen ? 0 : scrollPos.top);
        if (Math.abs(localY - bottomEdge) <= 4) return { axis: "row", row: r };
        const topEdge = colHeaderH + getRowTop(r) - (inFrozen ? 0 : scrollPos.top);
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
      scrollPos,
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
      const hx = rowHeaderW + getColLeft(norm.end_col + 1) - (inFrozenCol ? 0 : scrollPos.left);
      const hy = colHeaderH + getRowTop(norm.end_row + 1) - (inFrozenRow ? 0 : scrollPos.top);
      return Math.abs(localX - hx) <= 6 && Math.abs(localY - hy) <= 6;
    },
    [selection, freezeCols, freezeRows, rowHeaderW, colHeaderH, getColLeft, getRowTop, scrollPos]
  );

  const handleMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    if (editingCell) {
      onCommitEdit("none");
    }

    // 1. Header resize check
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

    // 2. Corner click (select populated range or A1:Z50)
    if (localX <= rowHeaderW && localY <= colHeaderH) {
      const maxR = Math.max(sheetMeta.used_max_row, 20);
      const maxC = Math.max(sheetMeta.used_max_col, 10);
      onSelectChange({ row: 0, col: 0 }, { start_row: 0, start_col: 0, end_row: maxR, end_col: maxC });
      scrollRef.current?.focus();
      return;
    }

    // 3. Column header click
    if (localY < colHeaderH && localX > rowHeaderW) {
      const { col } = screenToCell(localX, colHeaderH + 2);
      onSelectChange(
        { row: 0, col },
        { start_row: 0, start_col: col, end_row: Math.max(sheetMeta.used_max_row, 99), end_col: col }
      );
      scrollRef.current?.focus();
      return;
    }

    // 4. Row header click
    if (localX < rowHeaderW && localY > colHeaderH) {
      const { row } = screenToCell(rowHeaderW + 2, localY);
      onSelectChange(
        { row, col: 0 },
        { start_row: row, start_col: 0, end_row: row, end_col: Math.max(sheetMeta.used_max_col, 25) }
      );
      scrollRef.current?.focus();
      return;
    }

    // 5. Fill handle drag
    if (isNearFillHandle(localX, localY)) {
      const norm = normalizeRange(selection);
      dragStateRef.current = { type: "fill", baseRange: norm, curRange: norm };
      setFillPreview(norm);
      return;
    }

    // 6. Filter dropdown icon click on active filter header row
    const { row, col } = screenToCell(localX, localY);
    const af = sheetMeta.active_filter;
    if (af && row === af.header_row && col >= af.start_col && col <= af.end_col) {
      const inFrozenCol = freezeCols > 0 && col < freezeCols;
      const cx = rowHeaderW + getColLeft(col) - (inFrozenCol ? 0 : scrollPos.left);
      const cw = getColWidth(col);
      if (localX >= cx + cw - 20) {
        onOpenFilterPopover(col, e.clientX, e.clientY);
        return;
      }
    }

    // 7. Cell selection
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

  const handleMouseMove = useCallback(
    (e: ReactMouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      const drag = dragStateRef.current;
      if (drag.type === "none") {
        if (hitTestHeaderResize(localX, localY)) {
          const hit = hitTestHeaderResize(localX, localY);
          setCursorStyle(hit?.axis === "col" ? "col-resize" : "row-resize");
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
        const nextW = Math.min(600, Math.max(32, Math.round(drag.origWidth + (e.clientX - drag.startX) / scale)));
        drag.curWidth = nextW;
        setResizeGuide({ axis: "col", pos: localX, label: `${nextW} px` });
      } else if (drag.type === "row-resize") {
        const nextH = Math.min(400, Math.max(16, Math.round(drag.origHeight + (e.clientY - drag.startY) / scale)));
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
      sheetMeta,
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
            const secondRaw = baseRows >= 2 ? cellsMap.get(cellKey(base.start_row + 1, c))?.raw ?? "" : "";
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
              } else if (baseCols === 1 && srcRaw.trim() !== "" && !Number.isNaN(Number(srcRaw))) {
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
        let r = Math.min(GRID_MAX_ROWS - 1, Math.max(0, (extend ? selection.end_row : activeCell.row) + dRow));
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
        onSelectChange({ row: 0, col: 0 }, { start_row: 0, start_col: 0, end_row: 0, end_col: 0 });
        ensureCellVisible(0, 0);
        return;
      }
      return;
    }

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
        moveSelection(20, 0, e.shiftKey);
        break;
      case "PageUp":
        e.preventDefault();
        moveSelection(-20, 0, e.shiftKey);
        break;
      case "Home":
        e.preventDefault();
        onSelectChange(
          { row: activeCell.row, col: 0 },
          { start_row: activeCell.row, start_col: 0, end_row: activeCell.row, end_col: 0 }
        );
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

  // Inline editor geometry
  const editorRect = useMemo(() => {
    if (!editingCell) return null;
    const { row, col } = editingCell;
    const merge = mergeLookup.get(cellKey(row, col));
    const r = merge ? merge.start_row : row;
    const c = merge ? merge.start_col : col;
    const inFrozenCol = freezeCols > 0 && c < freezeCols;
    const inFrozenRow = freezeRows > 0 && r < freezeRows;
    const left = rowHeaderW + getColLeft(c) - (inFrozenCol ? 0 : scrollPos.left);
    const top = colHeaderH + getRowTop(r) - (inFrozenRow ? 0 : scrollPos.top);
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
    scrollPos,
    scale,
  ]);

  return (
    <div
      ref={scrollRef}
      className="veltro-grid-viewport"
      tabIndex={0}
      onKeyDown={handleGridKeyDown}
      onScroll={(e) => {
        setScrollPos({ left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop });
      }}
      aria-label="Tablo Alanı"
    >
      {/* Virtual scrollable spacer */}
      <div
        className="veltro-grid-spacer"
        style={{ width: totalWidth, height: totalHeight }}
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
          />

          {/* Floating Chart Overlay */}
          {chartsOverlay ? (
            <div
              className="veltro-grid-charts-layer"
              style={{
                left: rowHeaderW,
                top: colHeaderH,
                transform: `translate(${-scrollPos.left}px, ${-scrollPos.top}px)`,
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
              onChange={(e) => onEditDraftChange(e.target.value)}
              onKeyDown={(e) => {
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
              }}
              aria-label="Hücre Düzenleyici"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
