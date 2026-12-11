import {
  cellKey,
  colToLetters,
  createDefaultCellStyle,
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  GRID_MAX_COLS,
  GRID_MAX_ROWS,
  lettersToCol,
  normalizeRange,
  parseA1,
  type ActiveFilterState,
  type CellBorders,
  type CellEdit,
  type CellMutationResult,
  type CellRange,
  type CellStyle,
  type ChartDataPayload,
  type ChartSeries,
  type ChartSpec,
  type GridCell,
  type NumberFormat,
  type SelectionStats,
  type SheetMeta,
  type StylePatch,
  type ValueType,
  type WorkbookMeta,
} from "../types/grid.ts";

interface BrowserCell {
  raw: string;
  value: number | string | boolean | null;
  valueType: ValueType;
  isError: boolean;
  display: string;
  style: CellStyle;
}

interface BrowserSheet {
  name: string;
  cells: Map<string, BrowserCell>;
  merges: CellRange[];
  colWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  freezeRows: number;
  freezeCols: number;
  charts: ChartSpec[];
  hiddenRows: Set<number>;
  activeFilter: ActiveFilterState | null;
}

interface BrowserSnapshot {
  sheets: BrowserSheet[];
  activeSheet: number;
}

const EXCEL_ERRORS = new Set([
  "#DIV/0!",
  "#VALUE!",
  "#REF!",
  "#NAME?",
  "#N/A",
  "#NUM!",
  "#CYCLE!",
]);

function cloneStyle(style: CellStyle): CellStyle {
  return {
    ...style,
    borders: { ...style.borders },
    number_format:
      typeof style.number_format === "string"
        ? style.number_format
        : JSON.parse(JSON.stringify(style.number_format)),
  };
}

function cloneSheet(s: BrowserSheet): BrowserSheet {
  const cells = new Map<string, BrowserCell>();
  s.cells.forEach((v, k) => {
    cells.set(k, { ...v, style: cloneStyle(v.style) });
  });
  return {
    name: s.name,
    cells,
    merges: s.merges.map((m) => ({ ...m })),
    colWidths: { ...s.colWidths },
    rowHeights: { ...s.rowHeights },
    freezeRows: s.freezeRows,
    freezeCols: s.freezeCols,
    charts: s.charts.map((c) => ({ ...c })),
    hiddenRows: new Set(s.hiddenRows),
    activeFilter: s.activeFilter
      ? {
          ...s.activeFilter,
          col_filters: Object.fromEntries(
            Object.entries(s.activeFilter.col_filters).map(([k, v]) => [k, [...v]])
          ),
        }
      : null,
  };
}

function createEmptySheet(name: string): BrowserSheet {
  return {
    name,
    cells: new Map(),
    merges: [],
    colWidths: {},
    rowHeights: {},
    freezeRows: 0,
    freezeCols: 0,
    charts: [],
    hiddenRows: new Set(),
    activeFilter: null,
  };
}

function formatNumberWithFormat(n: number, fmt: NumberFormat): string {
  if (!Number.isFinite(n)) return "#NUM!";
  if (fmt === "General") {
    const clean = Object.is(n, -0) ? 0 : n;
    if (Number.isInteger(clean) && Math.abs(clean) < 1e15) return String(clean);
    return Number(clean.toPrecision(11)).toString();
  }
  if ("Number" in fmt) {
    const { decimals, thousands_sep } = fmt.Number;
    const fixed = n.toFixed(Math.min(15, Math.max(0, decimals)));
    if (!thousands_sep) return fixed;
    const [intP, fracP] = fixed.split(".");
    const neg = intP.startsWith("-");
    const digits = neg ? intP.slice(1) : intP;
    const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return `${neg ? "-" : ""}${grouped}${fracP ? `.${fracP}` : ""}`;
  }
  if ("Currency" in fmt) {
    const { symbol, decimals } = fmt.Currency;
    const sym =
      symbol === "Try" ? "₺" : symbol === "Usd" ? "$" : symbol === "Eur" ? "€" : symbol.Custom;
    const isTr = symbol === "Try" || symbol === "Eur";
    const tSep = isTr ? "." : ",";
    const dSep = isTr ? "," : ".";
    const neg = n < 0;
    const fixed = Math.abs(n).toFixed(Math.min(15, Math.max(0, decimals)));
    const [intP, fracP] = fixed.split(".");
    const grouped = intP.replace(/\B(?=(\d{3})+(?!\d))/g, tSep);
    return `${neg ? "-" : ""}${sym}${grouped}${fracP ? `${dSep}${fracP}` : ""}`;
  }
  if ("Percentage" in fmt) {
    const { decimals } = fmt.Percentage;
    return `${(n * 100).toFixed(Math.min(15, Math.max(0, decimals)))}%`;
  }
  if ("Scientific" in fmt) {
    return n.toExponential(Math.min(15, Math.max(0, fmt.Scientific.decimals))).toUpperCase();
  }
  if ("Date" in fmt) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const dt = new Date(epoch.getTime() + Math.round(n * 86_400_000));
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = dt.getUTCFullYear();
    const df = fmt.Date.format;
    if (df === "YyyyMmDd") return `${yyyy}-${mm}-${dd}`;
    if (df === "MmDdYyyy") return `${mm}/${dd}/${yyyy}`;
    if (df === "DdMmYyyySlash") return `${dd}/${mm}/${yyyy}`;
    if (df === "DateTimeDot") {
      const hh = String(dt.getUTCHours()).padStart(2, "0");
      const mi = String(dt.getUTCMinutes()).padStart(2, "0");
      return `${dd}.${mm}.${yyyy} ${hh}:${mi}`;
    }
    return `${dd}.${mm}.${yyyy}`;
  }
  return String(n);
}

function formatCellValue(
  val: number | string | boolean | null,
  valType: ValueType,
  fmt: NumberFormat
): string {
  if (valType === "Empty" || val === null) return "";
  if (valType === "Error" || valType === "Text") return String(val);
  if (valType === "Bool") return val ? "TRUE" : "FALSE";
  if (valType === "Number" && typeof val === "number") {
    return formatNumberWithFormat(val, fmt);
  }
  return String(val);
}

export class BrowserGridEngine {
  private sheets: BrowserSheet[] = [createEmptySheet("Sayfa1")];
  private activeSheet = 0;
  private filePath: string | null = null;
  private dirty = false;
  private undoStack: BrowserSnapshot[] = [];
  private redoStack: BrowserSnapshot[] = [];

  private pushUndo(): void {
    this.undoStack.push({
      sheets: this.sheets.map(cloneSheet),
      activeSheet: this.activeSheet,
    });
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
  }

  newWorkbook(): WorkbookMeta {
    this.sheets = [createEmptySheet("Sayfa1")];
    this.activeSheet = 0;
    this.filePath = null;
    this.dirty = false;
    this.undoStack = [];
    this.redoStack = [];
    return this.meta();
  }

  meta(): WorkbookMeta {
    const sheetsMeta: SheetMeta[] = this.sheets.map((s) => {
      let maxR = 0;
      let maxC = 0;
      s.cells.forEach((cell, key) => {
        if (cell.raw !== "" || cell.valueType !== "Empty") {
          const [rStr, cStr] = key.split(":");
          maxR = Math.max(maxR, Number(rStr));
          maxC = Math.max(maxC, Number(cStr));
        }
      });
      return {
        name: s.name,
        freeze_rows: s.freezeRows,
        freeze_cols: s.freezeCols,
        col_widths: { ...s.colWidths },
        row_heights: { ...s.rowHeights },
        merges: s.merges.map((m) => ({ ...m })),
        charts: s.charts.map((c) => ({ ...c })),
        hidden_rows: Array.from(s.hiddenRows).sort((a, b) => a - b),
        active_filter: s.activeFilter,
        used_max_row: maxR,
        used_max_col: maxC,
      };
    });
    return {
      sheets: sheetsMeta,
      active_sheet: this.activeSheet,
      dirty: this.dirty,
      file_path: this.filePath,
      can_undo: this.undoStack.length > 0,
      can_redo: this.redoStack.length > 0,
    };
  }

  setActiveSheet(idx: number): WorkbookMeta {
    if (idx >= 0 && idx < this.sheets.length) {
      this.activeSheet = idx;
    }
    return this.meta();
  }

  getViewport(sheetIdx: number, r0: number, r1: number, c0: number, c1: number): GridCell[] {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return [];
    const maxR = Math.min(r1, GRID_MAX_ROWS - 1);
    const maxC = Math.min(c1, GRID_MAX_COLS - 1);
    if (maxR < r0 || maxC < c0) return [];

    const out: GridCell[] = [];
    const area = (maxR - r0 + 1) * (maxC - c0 + 1);
    if (sheet.cells.size < area) {
      sheet.cells.forEach((stored, key) => {
        const sep = key.indexOf(":");
        const r = Number(key.slice(0, sep));
        const c = Number(key.slice(sep + 1));
        if (r >= r0 && r <= maxR && c >= c0 && c <= maxC) {
          out.push({
            row: r,
            col: c,
            raw: stored.raw,
            display: stored.display,
            value: stored.value,
            value_type: stored.valueType,
            is_error: stored.isError,
            style: cloneStyle(stored.style),
          });
        }
      });
      out.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));
    } else {
      for (let r = r0; r <= maxR; r++) {
        for (let c = c0; c <= maxC; c++) {
          const stored = sheet.cells.get(cellKey(r, c));
          if (stored) {
            out.push({
              row: r,
              col: c,
              raw: stored.raw,
              display: stored.display,
              value: stored.value,
              value_type: stored.valueType,
              is_error: stored.isError,
              style: cloneStyle(stored.style),
            });
          }
        }
      }
    }
    return out;
  }

  setCell(
    sheetIdx: number,
    row: number,
    col: number,
    raw: string,
    vp?: [number, number, number, number]
  ): CellMutationResult {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) throw new Error("Sayfa bulunamadı");
    this.pushUndo();
    this.writeCellRaw(sheetIdx, row, col, raw);
    this.recalcAll();
    const [r0, r1, c0, c1] = vp ?? [Math.max(0, row - 20), row + 30, Math.max(0, col - 10), col + 15];
    return {
      meta: this.meta(),
      cells: this.getViewport(sheetIdx, r0, r1, c0, c1),
    };
  }

  setCellsBatch(
    sheetIdx: number,
    edits: CellEdit[],
    vp?: [number, number, number, number]
  ): CellMutationResult {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) throw new Error("Sayfa bulunamadı");
    if (edits.length > 0) {
      this.pushUndo();
      for (const e of edits) {
        this.writeCellRaw(sheetIdx, e.row, e.col, e.raw);
      }
      this.recalcAll();
    }
    const [r0, r1, c0, c1] = vp ?? [0, 40, 0, 20];
    return {
      meta: this.meta(),
      cells: this.getViewport(sheetIdx, r0, r1, c0, c1),
    };
  }

  private writeCellRaw(sheetIdx: number, row: number, col: number, raw: string): void {
    const sheet = this.sheets[sheetIdx];
    const key = cellKey(row, col);
    const existingStyle = sheet.cells.get(key)?.style ?? createDefaultCellStyle();
    if (raw === "") {
      sheet.cells.delete(key);
      return;
    }
    if (raw.startsWith("=")) {
      sheet.cells.set(key, {
        raw,
        value: "",
        valueType: "Empty",
        isError: false,
        display: "",
        style: existingStyle,
      });
    } else {
      const parsed = this.parseLiteral(raw);
      sheet.cells.set(key, {
        raw,
        value: parsed.value,
        valueType: parsed.valueType,
        isError: parsed.isError,
        display: formatCellValue(parsed.value, parsed.valueType, existingStyle.number_format),
        style: existingStyle,
      });
    }
  }

  private parseLiteral(raw: string): {
    value: number | string | boolean | null;
    valueType: ValueType;
    isError: boolean;
  } {
    if (raw === "") return { value: null, valueType: "Empty", isError: false };
    if (raw.startsWith("'")) return { value: raw.slice(1), valueType: "Text", isError: false };
    const upper = raw.trim().toUpperCase();
    if (upper === "TRUE") return { value: true, valueType: "Bool", isError: false };
    if (upper === "FALSE") return { value: false, valueType: "Bool", isError: false };
    if (EXCEL_ERRORS.has(upper)) return { value: upper, valueType: "Error", isError: true };
    const trimmed = raw.trim();
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return { value: n, valueType: "Number", isError: false };
    }
    return { value: raw, valueType: "Text", isError: false };
  }

  private recalcAll(): void {
    // Simple multi-pass evaluation for preview mode
    for (let pass = 0; pass < 4; pass++) {
      for (let sIdx = 0; sIdx < this.sheets.length; sIdx++) {
        const sheet = this.sheets[sIdx];
        sheet.cells.forEach((cell, key) => {
          if (cell.raw.startsWith("=")) {
            const [rStr, cStr] = key.split(":");
            const res = this.evalFormula(
              sIdx,
              Number(rStr),
              Number(cStr),
              cell.raw.slice(1),
              new Set()
            );
            cell.value = res.value;
            cell.valueType = res.valueType;
            cell.isError = res.isError;
            cell.display = formatCellValue(res.value, res.valueType, cell.style.number_format);
          } else {
            cell.display = formatCellValue(cell.value, cell.valueType, cell.style.number_format);
          }
        });
      }
    }
  }

  private getVal(
    sheetIdx: number,
    row: number,
    col: number,
    visiting: Set<string>
  ): { value: number | string | boolean | null; valueType: ValueType; isError: boolean } {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return { value: "#REF!", valueType: "Error", isError: true };
    const key = `${sheetIdx}:${row}:${col}`;
    if (visiting.has(key)) return { value: "#CYCLE!", valueType: "Error", isError: true };
    const cell = sheet.cells.get(cellKey(row, col));
    if (!cell) return { value: null, valueType: "Empty", isError: false };
    if (cell.raw.startsWith("=")) {
      const nextVisit = new Set(visiting);
      nextVisit.add(key);
      return this.evalFormula(sheetIdx, row, col, cell.raw.slice(1), nextVisit);
    }
    return { value: cell.value, valueType: cell.valueType, isError: cell.isError };
  }

  private evalFormula(
    sheetIdx: number,
    curRow: number,
    curCol: number,
    expr: string,
    visiting: Set<string>
  ): { value: number | string | boolean | null; valueType: ValueType; isError: boolean } {
    const trimmed = expr.trim();
    if (!trimmed) return { value: 0, valueType: "Number", isError: false };

    try {
      // Support basic functions & expressions via safe recursive evaluator
      const val = this.evalExpr(sheetIdx, curRow, curCol, trimmed, visiting);
      if (typeof val === "string" && EXCEL_ERRORS.has(val)) {
        return { value: val, valueType: "Error", isError: true };
      }
      if (typeof val === "number") {
        if (!Number.isFinite(val)) return { value: "#NUM!", valueType: "Error", isError: true };
        return { value: val, valueType: "Number", isError: false };
      }
      if (typeof val === "boolean") return { value: val, valueType: "Bool", isError: false };
      if (val === null) return { value: 0, valueType: "Number", isError: false };
      return { value: String(val), valueType: "Text", isError: false };
    } catch {
      return { value: "#VALUE!", valueType: "Error", isError: true };
    }
  }

  private splitTopArgs(inside: string): string[] {
    const args: string[] = [];
    let depth = 0;
    let inQuotes = false;
    let buf = "";
    for (let i = 0; i < inside.length; i++) {
      const ch = inside[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        buf += ch;
      } else if (!inQuotes) {
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        if (ch === "," && depth === 0) {
          args.push(buf.trim());
          buf = "";
          continue;
        }
        buf += ch;
      } else {
        buf += ch;
      }
    }
    if (buf.trim() || args.length > 0) args.push(buf.trim());
    return args;
  }

  private collectRangeValues(
    sheetIdx: number,
    rangeExpr: string,
    visiting: Set<string>
  ): Array<number | string | boolean | null> {
    let targetSheet = sheetIdx;
    let ref = rangeExpr.trim();
    const bangIdx = ref.indexOf("!");
    if (bangIdx > 0) {
      const shName = ref.slice(0, bangIdx).replace(/^'|'$/g, "").toLowerCase();
      const found = this.sheets.findIndex((s) => s.name.toLowerCase() === shName);
      if (found < 0) return ["#REF!"];
      targetSheet = found;
      ref = ref.slice(bangIdx + 1);
    }
    const parts = ref.split(":");
    if (parts.length === 2) {
      const a = parseA1(parts[0]);
      const b = parseA1(parts[1]);
      if (!a || !b) return ["#REF!"];
      const r0 = Math.min(a.row, b.row);
      const r1 = Math.max(a.row, b.row);
      const c0 = Math.min(a.col, b.col);
      const c1 = Math.max(a.col, b.col);
      const vals: Array<number | string | boolean | null> = [];
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          vals.push(this.getVal(targetSheet, r, c, visiting).value);
        }
      }
      return vals;
    }
    const single = parseA1(ref);
    if (single) {
      return [this.getVal(targetSheet, single.row, single.col, visiting).value];
    }
    return [this.evalExpr(sheetIdx, 0, 0, rangeExpr, visiting)];
  }

  private evalExpr(
    sheetIdx: number,
    curRow: number,
    curCol: number,
    rawExpr: string,
    visiting: Set<string>
  ): number | string | boolean | null {
    const s = rawExpr.trim();
    if (!s) return 0;

    // String literal
    if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
      return s.slice(1, -1).replace(/""/g, '"');
    }
    if (s.toUpperCase() === "TRUE") return true;
    if (s.toUpperCase() === "FALSE") return false;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return Number(s);

    // Strip outer parens if matching
    if (s.startsWith("(") && s.endsWith(")")) {
      let depth = 0;
      let wrapsAll = true;
      let inQ = false;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '"') inQ = !inQ;
        else if (!inQ) {
          if (s[i] === "(") depth++;
          else if (s[i] === ")") depth--;
          if (depth === 0 && i < s.length - 1) {
            wrapsAll = false;
            break;
          }
        }
      }
      if (wrapsAll) return this.evalExpr(sheetIdx, curRow, curCol, s.slice(1, -1), visiting);
    }

    // Binary comparison operators at top level
    for (const op of ["<>", "<=", ">=", "=", "<", ">"] as const) {
      const idx = this.findTopOp(s, op);
      if (idx > 0) {
        const l = this.evalExpr(sheetIdx, curRow, curCol, s.slice(0, idx), visiting);
        const r = this.evalExpr(sheetIdx, curRow, curCol, s.slice(idx + op.length), visiting);
        if (op === "=") return String(l ?? "").toLowerCase() === String(r ?? "").toLowerCase();
        if (op === "<>") return String(l ?? "").toLowerCase() !== String(r ?? "").toLowerCase();
        const ln = Number(l ?? 0);
        const rn = Number(r ?? 0);
        if (op === "<") return ln < rn;
        if (op === "<=") return ln <= rn;
        if (op === ">") return ln > rn;
        if (op === ">=") return ln >= rn;
      }
    }

    // Concatenation &
    const ampIdx = this.findTopOp(s, "&");
    if (ampIdx > 0) {
      const l = this.evalExpr(sheetIdx, curRow, curCol, s.slice(0, ampIdx), visiting);
      const r = this.evalExpr(sheetIdx, curRow, curCol, s.slice(ampIdx + 1), visiting);
      return `${l ?? ""}${r ?? ""}`;
    }

    // Addition / Subtraction
    const addIdx = this.findLastTopOp(s, ["+", "-"]);
    if (addIdx > 0) {
      const op = s[addIdx];
      const l = Number(this.evalExpr(sheetIdx, curRow, curCol, s.slice(0, addIdx), visiting) ?? 0);
      const r = Number(this.evalExpr(sheetIdx, curRow, curCol, s.slice(addIdx + 1), visiting) ?? 0);
      return op === "+" ? l + r : l - r;
    }

    // Multiplication / Division
    const mulIdx = this.findLastTopOp(s, ["*", "/"]);
    if (mulIdx > 0) {
      const op = s[mulIdx];
      const l = Number(this.evalExpr(sheetIdx, curRow, curCol, s.slice(0, mulIdx), visiting) ?? 0);
      const r = Number(this.evalExpr(sheetIdx, curRow, curCol, s.slice(mulIdx + 1), visiting) ?? 0);
      if (op === "/") return r === 0 ? "#DIV/0!" : l / r;
      return l * r;
    }

    // Power
    const powIdx = this.findLastTopOp(s, ["^"]);
    if (powIdx > 0) {
      const l = Number(this.evalExpr(sheetIdx, curRow, curCol, s.slice(0, powIdx), visiting) ?? 0);
      const r = Number(this.evalExpr(sheetIdx, curRow, curCol, s.slice(powIdx + 1), visiting) ?? 0);
      return Math.pow(l, r);
    }

    // Function call
    const fnMatch = /^([A-Za-z_][A-Za-z0-9_]*)\(([\s\S]*)\)$/.exec(s);
    if (fnMatch) {
      const fnName = fnMatch[1].toUpperCase();
      const argsRaw = fnMatch[2].trim() === "" ? [] : this.splitTopArgs(fnMatch[2]);
      return this.callFunction(sheetIdx, curRow, curCol, fnName, argsRaw, visiting);
    }

    // Sheet!Cell reference
    if (s.includes("!")) {
      const [sh, cellStr] = s.split("!");
      const cleanSh = sh.trim().replace(/^'|'$/g, "").toLowerCase();
      const found = this.sheets.findIndex((shItem) => shItem.name.toLowerCase() === cleanSh);
      const p = parseA1(cellStr);
      if (found >= 0 && p) {
        return this.getVal(found, p.row, p.col, visiting).value;
      }
      return "#REF!";
    }

    // Cell reference
    const cellRef = parseA1(s);
    if (cellRef) {
      return this.getVal(sheetIdx, cellRef.row, cellRef.col, visiting).value;
    }

    return "#NAME?";
  }

  private findTopOp(s: string, op: string): number {
    let depth = 0;
    let inQ = false;
    for (let i = 0; i <= s.length - op.length; i++) {
      if (s[i] === '"') inQ = !inQ;
      else if (!inQ) {
        if (s[i] === "(") depth++;
        else if (s[i] === ")") depth--;
        if (depth === 0 && s.startsWith(op, i)) {
          return i;
        }
      }
    }
    return -1;
  }

  private findLastTopOp(s: string, ops: string[]): number {
    let depth = 0;
    let inQ = false;
    for (let i = s.length - 1; i >= 1; i--) {
      if (s[i] === '"') inQ = !inQ;
      else if (!inQ) {
        if (s[i] === ")") depth++;
        else if (s[i] === "(") depth--;
        if (depth === 0 && ops.includes(s[i])) {
          const prev = s[i - 1];
          if (["+", "-", "*", "/", "^", "(", ",", "=", "<", ">"].includes(prev)) continue;
          return i;
        }
      }
    }
    return -1;
  }

  private callFunction(
    sheetIdx: number,
    curRow: number,
    curCol: number,
    name: string,
    args: string[],
    visiting: Set<string>
  ): number | string | boolean | null {
    const collectNums = (): number[] => {
      const nums: number[] = [];
      for (const a of args) {
        for (const v of this.collectRangeValues(sheetIdx, a, visiting)) {
          if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
        }
      }
      return nums;
    };

    switch (name) {
      case "SUM":
        return collectNums().reduce((a, b) => a + b, 0);
      case "AVERAGE": {
        const nums = collectNums();
        return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : "#DIV/0!";
      }
      case "MIN": {
        const nums = collectNums();
        return nums.length ? Math.min(...nums) : 0;
      }
      case "MAX": {
        const nums = collectNums();
        return nums.length ? Math.max(...nums) : 0;
      }
      case "COUNT":
        return collectNums().length;
      case "COUNTA": {
        let cnt = 0;
        for (const a of args) {
          for (const v of this.collectRangeValues(sheetIdx, a, visiting)) {
            if (v !== null && v !== "") cnt++;
          }
        }
        return cnt;
      }
      case "COUNTBLANK": {
        let cnt = 0;
        for (const a of args) {
          for (const v of this.collectRangeValues(sheetIdx, a, visiting)) {
            if (v === null || v === "") cnt++;
          }
        }
        return cnt;
      }
      case "PRODUCT":
        return collectNums().reduce((a, b) => a * b, 1);
      case "ABS":
        return Math.abs(Number(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "0", visiting) ?? 0));
      case "SQRT": {
        const n = Number(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "0", visiting) ?? 0);
        return n < 0 ? "#NUM!" : Math.sqrt(n);
      }
      case "ROUND": {
        const n = Number(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "0", visiting) ?? 0);
        const d = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "0", visiting) ?? 0);
        const f = Math.pow(10, d);
        return Math.round(n * f) / f;
      }
      case "POWER": {
        const n = Number(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "0", visiting) ?? 0);
        const p = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "1", visiting) ?? 1);
        return Math.pow(n, p);
      }
      case "MOD": {
        const n = Number(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "0", visiting) ?? 0);
        const d = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "1", visiting) ?? 1);
        return d === 0 ? "#DIV/0!" : n % d;
      }
      case "PI":
        return Math.PI;
      case "RAND":
        return Math.random();
      case "IF": {
        const cond = Boolean(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "FALSE", visiting));
        if (cond) return this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "TRUE", visiting);
        return args.length >= 3 ? this.evalExpr(sheetIdx, curRow, curCol, args[2], visiting) : false;
      }
      case "AND":
        return args.every((a) => Boolean(this.evalExpr(sheetIdx, curRow, curCol, a, visiting)));
      case "OR":
        return args.some((a) => Boolean(this.evalExpr(sheetIdx, curRow, curCol, a, visiting)));
      case "NOT":
        return !Boolean(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "FALSE", visiting));
      case "IFERROR": {
        const val = this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "", visiting);
        if (typeof val === "string" && EXCEL_ERRORS.has(val)) {
          return this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? '""', visiting);
        }
        return val;
      }
      case "TRUE":
        return true;
      case "FALSE":
        return false;
      case "ROW":
        return curRow + 1;
      case "COLUMN":
        return curCol + 1;
      case "CONCAT":
      case "CONCATENATE":
        return args
          .flatMap((a) => this.collectRangeValues(sheetIdx, a, visiting))
          .map((v) => (v === null ? "" : String(v)))
          .join("");
      case "LEN":
        return String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "").length;
      case "UPPER":
        return String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "").toUpperCase();
      case "LOWER":
        return String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "").toLowerCase();
      case "TRIM":
        return String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "").trim();
      case "LEFT": {
        const txt = String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "");
        const n = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "1", visiting) ?? 1);
        return txt.slice(0, Math.max(0, n));
      }
      case "RIGHT": {
        const txt = String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "");
        const n = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "1", visiting) ?? 1);
        return n <= 0 ? "" : txt.slice(-n);
      }
      case "MID": {
        const txt = String(this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? '""', visiting) ?? "");
        const start = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "1", visiting) ?? 1);
        const len = Number(this.evalExpr(sheetIdx, curRow, curCol, args[2] ?? "1", visiting) ?? 1);
        return txt.slice(Math.max(0, start - 1), Math.max(0, start - 1 + len));
      }
      case "TODAY": {
        const now = new Date();
        const utc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
        return Math.floor((utc - Date.UTC(1899, 11, 30)) / 86_400_000);
      }
      case "NOW": {
        const now = new Date();
        return (now.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000;
      }
      case "VLOOKUP": {
        if (args.length < 3) return "#VALUE!";
        const lookup = this.evalExpr(sheetIdx, curRow, curCol, args[0], visiting);
        const rangeParts = args[1].trim().split(":");
        if (rangeParts.length !== 2) return "#VALUE!";
        const a = parseA1(rangeParts[0]);
        const b = parseA1(rangeParts[1]);
        if (!a || !b) return "#REF!";
        const colIdx = Number(this.evalExpr(sheetIdx, curRow, curCol, args[2], visiting) ?? 1);
        const r0 = Math.min(a.row, b.row);
        const r1 = Math.max(a.row, b.row);
        const c0 = Math.min(a.col, b.col);
        const targetCol = c0 + colIdx - 1;
        for (let r = r0; r <= r1; r++) {
          const k = this.getVal(sheetIdx, r, c0, visiting).value;
          if (String(k ?? "").toLowerCase() === String(lookup ?? "").toLowerCase()) {
            return this.getVal(sheetIdx, r, targetCol, visiting).value;
          }
        }
        return "#N/A";
      }
      case "INDEX": {
        const rangeParts = (args[0] ?? "").trim().split(":");
        const a = parseA1(rangeParts[0] ?? "");
        if (!a) return "#REF!";
        const rowOff = Number(this.evalExpr(sheetIdx, curRow, curCol, args[1] ?? "1", visiting) ?? 1) - 1;
        const colOff = Number(this.evalExpr(sheetIdx, curRow, curCol, args[2] ?? "1", visiting) ?? 1) - 1;
        return this.getVal(sheetIdx, a.row + rowOff, a.col + colOff, visiting).value;
      }
      case "MATCH": {
        const needle = this.evalExpr(sheetIdx, curRow, curCol, args[0] ?? "", visiting);
        const vals = this.collectRangeValues(sheetIdx, args[1] ?? "", visiting);
        const idx = vals.findIndex(
          (v) => String(v ?? "").toLowerCase() === String(needle ?? "").toLowerCase()
        );
        return idx >= 0 ? idx + 1 : "#N/A";
      }
      default:
        return "#NAME?";
    }
  }

  setRangeStyle(
    sheetIdx: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    patch: StylePatch
  ): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    const norm = normalizeRange({
      start_row: startRow,
      start_col: startCol,
      end_row: endRow,
      end_col: endCol,
    });
    this.pushUndo();
    for (let r = norm.start_row; r <= norm.end_row; r++) {
      for (let c = norm.start_col; c <= norm.end_col; c++) {
        const key = cellKey(r, c);
        const existing = sheet.cells.get(key) ?? {
          raw: "",
          value: null,
          valueType: "Empty" as ValueType,
          isError: false,
          display: "",
          style: createDefaultCellStyle(),
        };
        const st = existing.style;
        if (patch.font_family !== undefined) st.font_family = patch.font_family;
        if (patch.font_size !== undefined) st.font_size = patch.font_size;
        if (patch.bold !== undefined) st.bold = patch.bold;
        if (patch.italic !== undefined) st.italic = patch.italic;
        if (patch.underline !== undefined) st.underline = patch.underline;
        if (patch.text_color !== undefined) st.text_color = patch.text_color;
        if (patch.fill_color !== undefined) st.fill_color = patch.fill_color;
        if (patch.h_align !== undefined) st.h_align = patch.h_align;
        if (patch.v_align !== undefined) st.v_align = patch.v_align;
        if (patch.wrap_text !== undefined) st.wrap_text = patch.wrap_text;
        if (patch.number_format !== undefined) st.number_format = patch.number_format;
        if (patch.borders !== undefined) st.borders = { ...patch.borders };
        existing.display = formatCellValue(existing.value, existing.valueType, st.number_format);
        sheet.cells.set(key, existing);
      }
    }
    return this.meta();
  }

  mergeCells(
    sheetIdx: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number
  ): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    const norm = normalizeRange({
      start_row: startRow,
      start_col: startCol,
      end_row: endRow,
      end_col: endCol,
    });
    if (norm.start_row === norm.end_row && norm.start_col === norm.end_col) return this.meta();
    this.pushUndo();
    sheet.merges = sheet.merges.filter(
      (m) =>
        m.end_row < norm.start_row ||
        m.start_row > norm.end_row ||
        m.end_col < norm.start_col ||
        m.start_col > norm.end_col
    );
    sheet.merges.push(norm);
    return this.meta();
  }

  unmergeCells(
    sheetIdx: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number
  ): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    const norm = normalizeRange({
      start_row: startRow,
      start_col: startCol,
      end_row: endRow,
      end_col: endCol,
    });
    this.pushUndo();
    sheet.merges = sheet.merges.filter(
      (m) =>
        m.end_row < norm.start_row ||
        m.start_row > norm.end_row ||
        m.end_col < norm.start_col ||
        m.start_col > norm.end_col
    );
    return this.meta();
  }

  setFreezePanes(sheetIdx: number, rows: number, cols: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    sheet.freezeRows = rows;
    sheet.freezeCols = cols;
    return this.meta();
  }

  setColWidth(sheetIdx: number, col: number, width: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    sheet.colWidths[col] = Math.min(600, Math.max(28, width));
    return this.meta();
  }

  setRowHeight(sheetIdx: number, row: number, height: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    sheet.rowHeights[row] = Math.min(400, Math.max(16, height));
    return this.meta();
  }

  addSheet(name: string): WorkbookMeta {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Sayfa adı boş olamaz.");
    if (this.sheets.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`'${trimmed}' adlı sayfa zaten var.`);
    }
    this.pushUndo();
    this.sheets.push(createEmptySheet(trimmed));
    this.activeSheet = this.sheets.length - 1;
    return this.meta();
  }

  renameSheet(idx: number, name: string): WorkbookMeta {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Sayfa adı boş olamaz.");
    this.pushUndo();
    if (this.sheets[idx]) this.sheets[idx].name = trimmed;
    return this.meta();
  }

  deleteSheet(idx: number): WorkbookMeta {
    if (this.sheets.length <= 1) throw new Error("Son kalan sayfa silinemez.");
    this.pushUndo();
    this.sheets.splice(idx, 1);
    this.activeSheet = Math.min(this.activeSheet, this.sheets.length - 1);
    return this.meta();
  }

  private shiftSheetFormulaRefs(
    formula: string,
    axis: "row" | "col",
    at: number,
    delta: number
  ): string {
    if (!formula.startsWith("=")) return formula;
    return formula.replace(
      /(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g,
      (full, absC: string, colStr: string, absR: string, rowStr: string) => {
        const col = lettersToCol(colStr);
        const row1 = Number(rowStr);
        if (col === null || !Number.isInteger(row1) || row1 < 1 || row1 > GRID_MAX_ROWS) {
          return full;
        }
        const row = row1 - 1;
        if (axis === "row") {
          if (delta > 0) {
            const nr = row >= at ? row + delta : row;
            if (nr >= GRID_MAX_ROWS) return "#REF!";
            return `${absC}${colToLetters(col)}${absR}${nr + 1}`;
          } else {
            const count = -delta;
            if (row < at) return full;
            if (row < at + count) return "#REF!";
            return `${absC}${colToLetters(col)}${absR}${row - count + 1}`;
          }
        } else {
          if (delta > 0) {
            const nc = col >= at ? col + delta : col;
            if (nc >= GRID_MAX_COLS) return "#REF!";
            return `${absC}${colToLetters(nc)}${absR}${row + 1}`;
          } else {
            const count = -delta;
            if (col < at) return full;
            if (col < at + count) return "#REF!";
            return `${absC}${colToLetters(col - count)}${absR}${row + 1}`;
          }
        }
      }
    );
  }

  insertRows(sheetIdx: number, atRow: number, count: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet || count <= 0) return this.meta();
    this.pushUndo();
    const nextCells = new Map<string, BrowserCell>();
    sheet.cells.forEach((cell, key) => {
      const [r, c] = key.split(":").map(Number);
      const nr = r >= atRow ? r + count : r;
      if (nr < GRID_MAX_ROWS) {
        const nextRaw = cell.raw.startsWith("=")
          ? this.shiftSheetFormulaRefs(cell.raw, "row", atRow, count)
          : cell.raw;
        nextCells.set(cellKey(nr, c), { ...cell, raw: nextRaw });
      }
    });
    sheet.cells = nextCells;

    const nextHeights: Record<number, number> = {};
    for (const [rStr, h] of Object.entries(sheet.rowHeights)) {
      const r = Number(rStr);
      const nr = r >= atRow ? r + count : r;
      if (nr < GRID_MAX_ROWS) nextHeights[nr] = h;
    }
    sheet.rowHeights = nextHeights;

    const nextHidden = new Set<number>();
    sheet.hiddenRows.forEach((r) => {
      const nr = r >= atRow ? r + count : r;
      if (nr < GRID_MAX_ROWS) nextHidden.add(nr);
    });
    sheet.hiddenRows = nextHidden;

    sheet.merges = sheet.merges
      .map((m) => ({
        ...m,
        start_row: m.start_row >= atRow ? m.start_row + count : m.start_row,
        end_row: Math.min(
          GRID_MAX_ROWS - 1,
          m.end_row >= atRow ? m.end_row + count : m.end_row
        ),
      }))
      .filter((m) => m.start_row < GRID_MAX_ROWS && m.end_row >= m.start_row);

    this.recalcAll();
    return this.meta();
  }

  deleteRows(sheetIdx: number, atRow: number, count: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet || count <= 0) return this.meta();
    this.pushUndo();
    const endDel = atRow + count;
    const nextCells = new Map<string, BrowserCell>();
    sheet.cells.forEach((cell, key) => {
      const [r, c] = key.split(":").map(Number);
      if (r < atRow || r >= endDel) {
        const nr = r >= endDel ? r - count : r;
        const nextRaw = cell.raw.startsWith("=")
          ? this.shiftSheetFormulaRefs(cell.raw, "row", atRow, -count)
          : cell.raw;
        nextCells.set(cellKey(nr, c), { ...cell, raw: nextRaw });
      }
    });
    sheet.cells = nextCells;

    const nextHeights: Record<number, number> = {};
    for (const [rStr, h] of Object.entries(sheet.rowHeights)) {
      const r = Number(rStr);
      if (r < atRow) nextHeights[r] = h;
      else if (r >= endDel) nextHeights[r - count] = h;
    }
    sheet.rowHeights = nextHeights;

    const nextHidden = new Set<number>();
    sheet.hiddenRows.forEach((r) => {
      if (r < atRow) nextHidden.add(r);
      else if (r >= endDel) nextHidden.add(r - count);
    });
    sheet.hiddenRows = nextHidden;

    sheet.merges = sheet.merges
      .filter((m) => !(m.start_row >= atRow && m.end_row < endDel))
      .map((m) => {
        let sr = m.start_row;
        let er = m.end_row;
        if (sr >= endDel) sr -= count;
        else if (sr >= atRow) sr = atRow;
        if (er >= endDel) er -= count;
        else if (er >= atRow) er = Math.max(0, atRow - 1);
        return { ...m, start_row: sr, end_row: er };
      })
      .filter((m) => m.end_row >= m.start_row);

    this.recalcAll();
    return this.meta();
  }

  insertCols(sheetIdx: number, atCol: number, count: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet || count <= 0) return this.meta();
    this.pushUndo();
    const nextCells = new Map<string, BrowserCell>();
    sheet.cells.forEach((cell, key) => {
      const [r, c] = key.split(":").map(Number);
      const nc = c >= atCol ? c + count : c;
      if (nc < GRID_MAX_COLS) {
        const nextRaw = cell.raw.startsWith("=")
          ? this.shiftSheetFormulaRefs(cell.raw, "col", atCol, count)
          : cell.raw;
        nextCells.set(cellKey(r, nc), { ...cell, raw: nextRaw });
      }
    });
    sheet.cells = nextCells;

    const nextWidths: Record<number, number> = {};
    for (const [cStr, w] of Object.entries(sheet.colWidths)) {
      const c = Number(cStr);
      const nc = c >= atCol ? c + count : c;
      if (nc < GRID_MAX_COLS) nextWidths[nc] = w;
    }
    sheet.colWidths = nextWidths;

    sheet.merges = sheet.merges
      .map((m) => ({
        ...m,
        start_col: m.start_col >= atCol ? m.start_col + count : m.start_col,
        end_col: Math.min(
          GRID_MAX_COLS - 1,
          m.end_col >= atCol ? m.end_col + count : m.end_col
        ),
      }))
      .filter((m) => m.start_col < GRID_MAX_COLS && m.end_col >= m.start_col);

    this.recalcAll();
    return this.meta();
  }

  deleteCols(sheetIdx: number, atCol: number, count: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet || count <= 0) return this.meta();
    this.pushUndo();
    const endDel = atCol + count;
    const nextCells = new Map<string, BrowserCell>();
    sheet.cells.forEach((cell, key) => {
      const [r, c] = key.split(":").map(Number);
      if (c < atCol || c >= endDel) {
        const nc = c >= endDel ? c - count : c;
        const nextRaw = cell.raw.startsWith("=")
          ? this.shiftSheetFormulaRefs(cell.raw, "col", atCol, -count)
          : cell.raw;
        nextCells.set(cellKey(r, nc), { ...cell, raw: nextRaw });
      }
    });
    sheet.cells = nextCells;

    const nextWidths: Record<number, number> = {};
    for (const [cStr, w] of Object.entries(sheet.colWidths)) {
      const c = Number(cStr);
      if (c < atCol) nextWidths[c] = w;
      else if (c >= endDel) nextWidths[c - count] = w;
    }
    sheet.colWidths = nextWidths;

    sheet.merges = sheet.merges
      .filter((m) => !(m.start_col >= atCol && m.end_col < endDel))
      .map((m) => {
        let sc = m.start_col;
        let ec = m.end_col;
        if (sc >= endDel) sc -= count;
        else if (sc >= atCol) sc = atCol;
        if (ec >= endDel) ec -= count;
        else if (ec >= atCol) ec = Math.max(0, atCol - 1);
        return { ...m, start_col: sc, end_col: ec };
      })
      .filter((m) => m.end_col >= m.start_col);

    this.recalcAll();
    return this.meta();
  }

  findEdgeCell(
    sheetIdx: number,
    row: number,
    col: number,
    dr: number,
    dc: number
  ): [number, number] {
    const sheet = this.sheets[sheetIdx];
    const r0 = Math.min(GRID_MAX_ROWS - 1, Math.max(0, row));
    const c0 = Math.min(GRID_MAX_COLS - 1, Math.max(0, col));
    if (!sheet || (dr === 0 && dc === 0)) return [r0, c0];

    const isPop = (r: number, c: number) => {
      if (sheet.hiddenRows.has(r)) return false;
      const cell = sheet.cells.get(cellKey(r, c));
      return Boolean(cell && (cell.raw !== "" || cell.valueType !== "Empty"));
    };

    if (dr !== 0) {
      const step = Math.sign(dr);
      if ((step < 0 && r0 === 0) || (step > 0 && r0 === GRID_MAX_ROWS - 1)) return [r0, c0];
      const popRows: number[] = [];
      sheet.cells.forEach((cell, key) => {
        const sep = key.indexOf(":");
        const r = Number(key.slice(0, sep));
        const c = Number(key.slice(sep + 1));
        if (
          c === c0 &&
          !sheet.hiddenRows.has(r) &&
          (cell.raw !== "" || cell.valueType !== "Empty")
        ) {
          popRows.push(r);
        }
      });
      popRows.sort((a, b) => a - b);

      const curPop = isPop(r0, c0);
      const nextPop = isPop(r0 + step, c0);
      if (curPop && nextPop) {
        let idx = popRows.indexOf(r0);
        if (idx >= 0) {
          if (step > 0) {
            while (idx + 1 < popRows.length && popRows[idx + 1] === popRows[idx] + 1) idx++;
          } else {
            while (idx > 0 && popRows[idx - 1] + 1 === popRows[idx]) idx--;
          }
          return [popRows[idx], c0];
        }
      }
      if (step > 0) {
        const found = popRows.find((r) => r > r0);
        return [found !== undefined ? found : GRID_MAX_ROWS - 1, c0];
      } else {
        for (let i = popRows.length - 1; i >= 0; i--) {
          if (popRows[i] < r0) return [popRows[i], c0];
        }
        return [0, c0];
      }
    }

    const step = Math.sign(dc);
    if ((step < 0 && c0 === 0) || (step > 0 && c0 === GRID_MAX_COLS - 1)) return [r0, c0];
    const popCols: number[] = [];
    sheet.cells.forEach((cell, key) => {
      const sep = key.indexOf(":");
      const r = Number(key.slice(0, sep));
      const c = Number(key.slice(sep + 1));
      if (r === r0 && (cell.raw !== "" || cell.valueType !== "Empty")) {
        popCols.push(c);
      }
    });
    popCols.sort((a, b) => a - b);

    const curPop = isPop(r0, c0);
    const nextPop = isPop(r0, c0 + step);
    if (curPop && nextPop) {
      let idx = popCols.indexOf(c0);
      if (idx >= 0) {
        if (step > 0) {
          while (idx + 1 < popCols.length && popCols[idx + 1] === popCols[idx] + 1) idx++;
        } else {
          while (idx > 0 && popCols[idx - 1] + 1 === popCols[idx]) idx--;
        }
        return [r0, popCols[idx]];
      }
    }
    if (step > 0) {
      const found = popCols.find((c) => c > c0);
      return [r0, found !== undefined ? found : GRID_MAX_COLS - 1];
    } else {
      for (let i = popCols.length - 1; i >= 0; i--) {
        if (popCols[i] < c0) return [r0, popCols[i]];
      }
      return [r0, 0];
    }
  }

  sortRange(
    sheetIdx: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
    sortCol: number,
    ascending: boolean
  ): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    const norm = normalizeRange({
      start_row: startRow,
      start_col: startCol,
      end_row: endRow,
      end_col: endCol,
    });
    if (norm.end_row <= norm.start_row) return this.meta();
    this.pushUndo();

    const firstCell = sheet.cells.get(cellKey(norm.start_row, sortCol));
    const secondCell = sheet.cells.get(cellKey(norm.start_row + 1, sortCol));
    const hasHeader =
      (firstCell?.valueType === "Text" && secondCell?.valueType === "Number") ||
      Boolean(firstCell?.style.bold);
    const dataStart = hasHeader ? norm.start_row + 1 : norm.start_row;

    const rows: Array<{ keyVal: BrowserCell | undefined; cols: Array<BrowserCell | undefined> }> = [];
    for (let r = dataStart; r <= norm.end_row; r++) {
      const cols: Array<BrowserCell | undefined> = [];
      for (let c = norm.start_col; c <= norm.end_col; c++) {
        cols.push(sheet.cells.get(cellKey(r, c)));
      }
      rows.push({ keyVal: sheet.cells.get(cellKey(r, sortCol)), cols });
    }

    rows.sort((a, b) => {
      const va = a.keyVal?.value;
      const vb = b.keyVal?.value;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      let cmp = 0;
      if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
      else cmp = String(va).localeCompare(String(vb), "tr");
      return ascending ? cmp : -cmp;
    });

    rows.forEach((rowObj, offset) => {
      const destR = dataStart + offset;
      for (let c = norm.start_col; c <= norm.end_col; c++) {
        const item = rowObj.cols[c - norm.start_col];
        if (item) sheet.cells.set(cellKey(destR, c), item);
        else sheet.cells.delete(cellKey(destR, c));
      }
    });

    this.recalcAll();
    return this.meta();
  }

  getColumnUniqueValues(sheetIdx: number, col: number): string[] {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return [];
    const maxR = this.meta().sheets[sheetIdx]?.used_max_row ?? 0;
    const headerRow = sheet.activeFilter?.header_row ?? 0;
    const set = new Set<string>();
    for (let r = headerRow + 1; r <= maxR; r++) {
      const disp = sheet.cells.get(cellKey(r, col))?.display ?? "";
      set.add(disp);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "tr"));
  }

  applyFilter(sheetIdx: number, col: number, allowedValues: string[]): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    const meta = this.meta().sheets[sheetIdx];
    this.pushUndo();
    const filterState: ActiveFilterState = sheet.activeFilter ?? {
      header_row: 0,
      start_col: 0,
      end_col: Math.max(meta.used_max_col, col),
      end_row: meta.used_max_row,
      col_filters: {},
    };
    filterState.end_row = Math.max(filterState.end_row, meta.used_max_row);
    filterState.end_col = Math.max(filterState.end_col, meta.used_max_col, col);
    filterState.col_filters[col] = allowedValues;

    sheet.hiddenRows.clear();
    for (let r = filterState.header_row + 1; r <= filterState.end_row; r++) {
      const matches = Object.entries(filterState.col_filters).every(([fCol, allowed]) => {
        const disp = sheet.cells.get(cellKey(r, Number(fCol)))?.display ?? "";
        return allowed.includes(disp);
      });
      if (!matches) sheet.hiddenRows.add(r);
    }
    sheet.activeFilter = filterState;
    return this.meta();
  }

  clearFilter(sheetIdx: number): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    sheet.hiddenRows.clear();
    sheet.activeFilter = null;
    return this.meta();
  }

  addChart(sheetIdx: number, chartSpec: ChartSpec): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    sheet.charts.push(chartSpec);
    return this.meta();
  }

  updateChart(sheetIdx: number, chartSpec: ChartSpec): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    const idx = sheet.charts.findIndex((c) => c.id === chartSpec.id);
    if (idx >= 0) sheet.charts[idx] = chartSpec;
    else sheet.charts.push(chartSpec);
    return this.meta();
  }

  deleteChart(sheetIdx: number, chartId: string): WorkbookMeta {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return this.meta();
    this.pushUndo();
    sheet.charts = sheet.charts.filter((c) => c.id !== chartId);
    return this.meta();
  }

  getChartData(sheetIdx: number, rangeStr: string): ChartDataPayload {
    const clean = rangeStr.trim();
    const [startS, endS] = clean.includes("!")
      ? clean.split("!")[1].split(":")
      : clean.split(":");
    const a = parseA1(startS ?? "");
    const b = parseA1(endS ?? startS ?? "");
    if (!a || !b) {
      return { range: rangeStr, categories: [], series: [] };
    }
    const r0 = Math.min(a.row, b.row);
    const r1 = Math.max(a.row, b.row);
    const c0 = Math.min(a.col, b.col);
    const c1 = Math.max(a.col, b.col);
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return { range: rangeStr, categories: [], series: [] };

    const cols = c1 - c0 + 1;
    const rows = r1 - r0 + 1;
    const categories: string[] = [];
    const series: ChartSeries[] = [];

    if (cols === 1) {
      const first = sheet.cells.get(cellKey(r0, c0));
      const hasHeader = rows >= 2 && first?.valueType === "Text";
      const dataStart = hasHeader ? r0 + 1 : r0;
      const values: number[] = [];
      for (let r = dataStart; r <= r1; r++) {
        categories.push(String(r + 1));
        const val = sheet.cells.get(cellKey(r, c0))?.value;
        values.push(typeof val === "number" ? val : 0);
      }
      series.push({
        name: hasHeader ? first?.display || colToLetters(c0) : colToLetters(c0),
        values,
      });
    } else {
      let firstRowHasText = false;
      for (let c = c0 + 1; c <= c1; c++) {
        if (sheet.cells.get(cellKey(r0, c))?.valueType === "Text") firstRowHasText = true;
      }
      const dataStart = firstRowHasText && rows >= 2 ? r0 + 1 : r0;
      for (let r = dataStart; r <= r1; r++) {
        const lbl = sheet.cells.get(cellKey(r, c0))?.display ?? "";
        categories.push(lbl || String(r + 1));
      }
      for (let c = c0 + 1; c <= c1; c++) {
        const name =
          firstRowHasText && rows >= 2
            ? sheet.cells.get(cellKey(r0, c))?.display || `Seri ${c - c0}`
            : `Seri ${c - c0}`;
        const values: number[] = [];
        for (let r = dataStart; r <= r1; r++) {
          const val = sheet.cells.get(cellKey(r, c))?.value;
          values.push(typeof val === "number" ? val : Number(val ?? 0) || 0);
        }
        series.push({ name, values });
      }
    }

    return { range: rangeStr, categories, series };
  }

  getSelectionStats(
    sheetIdx: number,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number
  ): SelectionStats {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return { count: 0, numeric_count: 0, sum: 0, average: null, min: null, max: null };
    const norm = normalizeRange({
      start_row: startRow,
      start_col: startCol,
      end_row: endRow,
      end_col: endCol,
    });
    let count = 0;
    let numericCount = 0;
    let sum = 0;
    let min: number | null = null;
    let max: number | null = null;
    sheet.cells.forEach((cell, key) => {
      const [r, c] = key.split(":").map(Number);
      if (r < norm.start_row || r > norm.end_row || c < norm.start_col || c > norm.end_col) return;
      if (cell.valueType !== "Empty" || cell.raw !== "") count++;
      if (cell.valueType === "Number" && typeof cell.value === "number" && Number.isFinite(cell.value)) {
        numericCount++;
        sum += cell.value;
        min = min === null ? cell.value : Math.min(min, cell.value);
        max = max === null ? cell.value : Math.max(max, cell.value);
      }
    });
    return {
      count,
      numeric_count: numericCount,
      sum,
      average: numericCount > 0 ? sum / numericCount : null,
      min,
      max,
    };
  }

  undo(): WorkbookMeta {
    const prev = this.undoStack.pop();
    if (!prev) return this.meta();
    this.redoStack.push({
      sheets: this.sheets.map(cloneSheet),
      activeSheet: this.activeSheet,
    });
    this.sheets = prev.sheets;
    this.activeSheet = Math.min(prev.activeSheet, this.sheets.length - 1);
    this.dirty = true;
    return this.meta();
  }

  redo(): WorkbookMeta {
    const next = this.redoStack.pop();
    if (!next) return this.meta();
    this.undoStack.push({
      sheets: this.sheets.map(cloneSheet),
      activeSheet: this.activeSheet,
    });
    this.sheets = next.sheets;
    this.activeSheet = Math.min(next.activeSheet, this.sheets.length - 1);
    this.dirty = true;
    return this.meta();
  }

  exportCsvText(sheetIdx = this.activeSheet): string {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return "";
    const meta = this.meta().sheets[sheetIdx];
    const lines: string[] = [];
    for (let r = 0; r <= meta.used_max_row; r++) {
      const cols: string[] = [];
      for (let c = 0; c <= meta.used_max_col; c++) {
        const val = sheet.cells.get(cellKey(r, c))?.display ?? "";
        if (val.includes(",") || val.includes('"') || val.includes("\n")) {
          cols.push(`"${val.replace(/"/g, '""')}"`);
        } else {
          cols.push(val);
        }
      }
      lines.push(cols.join(","));
    }
    return `\uFEFF${lines.join("\r\n")}`;
  }

  importCsvText(name: string, content: string): WorkbookMeta {
    const clean = content.replace(/^\uFEFF/, "");
    const lines = clean.split(/\r?\n/);
    const delim = clean.includes(";") && !clean.includes(",") ? ";" : ",";
    const sheet = createEmptySheet(name.replace(/\.[^.]+$/, "") || "CSV");
    this.sheets = [sheet];
    this.activeSheet = 0;
    lines.forEach((line, r) => {
      if (r === lines.length - 1 && line === "") return;
      const fields = line.split(delim);
      fields.forEach((f, c) => {
        const val = f.trim().replace(/^"|"$/g, "");
        if (val !== "") this.writeCellRaw(0, r, c, val);
      });
    });
    this.recalcAll();
    this.dirty = false;
    return this.meta();
  }

  serializeSnapshot(): unknown {
    return this.sheets.map((s) => ({
      name: s.name,
      freezeRows: s.freezeRows,
      freezeCols: s.freezeCols,
      colWidths: s.colWidths,
      rowHeights: s.rowHeights,
      merges: s.merges,
      charts: s.charts,
      cells: Array.from(s.cells.entries()).map(([k, v]) => ({ key: k, raw: v.raw, style: v.style })),
    }));
  }

  restoreSnapshot(payload: unknown): WorkbookMeta {
    if (!Array.isArray(payload)) return this.meta();
    const restored: BrowserSheet[] = [];
    for (const item of payload) {
      const s = createEmptySheet(String(item.name ?? "Sayfa1"));
      s.freezeRows = Number(item.freezeRows ?? 0);
      s.freezeCols = Number(item.freezeCols ?? 0);
      s.colWidths = item.colWidths ?? {};
      s.rowHeights = item.rowHeights ?? {};
      s.merges = item.merges ?? [];
      s.charts = item.charts ?? [];
      if (Array.isArray(item.cells)) {
        for (const c of item.cells) {
          const [r, col] = String(c.key).split(":").map(Number);
          const parsed = this.parseLiteral(String(c.raw ?? ""));
          const st: CellStyle = c.style ?? createDefaultCellStyle();
          s.cells.set(String(c.key), {
            raw: String(c.raw ?? ""),
            value: parsed.value,
            valueType: parsed.valueType,
            isError: parsed.isError,
            display: formatCellValue(parsed.value, parsed.valueType, st.number_format),
            style: st,
          });
          void r;
          void col;
        }
      }
      restored.push(s);
    }
    if (restored.length > 0) {
      this.sheets = restored;
      this.activeSheet = 0;
      this.recalcAll();
      this.dirty = true;
    }
    return this.meta();
  }
}

export const browserEngine = new BrowserGridEngine();
export { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT };
export type { CellBorders };
