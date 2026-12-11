//! Sparse multi-sheet spreadsheet engine with incremental recalc, viewport, sort, and auto-filter.

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use crate::ast::{Expr, StructuralOp};
use crate::eval::{collect_references, eval_expr, EvalContext};
use crate::format::{format_value, CellStyle};
use crate::graph::DependencyGraph;
use crate::parser::parse_formula;
use crate::types::{
    CellAddr, CellRange, EngineError, FormulaError, Value, ValueType, MAX_COL, MAX_ROW,
};

/// Frozen pane row/column split coordinates (number of frozen rows/cols from top/left).
#[derive(Copy, Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct FreezePanes {
    pub row: u32,
    pub col: u32,
}

/// Stored cell data inside a sparse sheet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CellData {
    pub raw: String,
    #[serde(skip)]
    pub parsed: Option<Result<Expr, FormulaError>>,
    pub value: Value,
    pub style: CellStyle,
}

impl Default for CellData {
    fn default() -> Self {
        Self {
            raw: String::new(),
            parsed: None,
            value: Value::Empty,
            style: CellStyle::default(),
        }
    }
}

/// Single cell payload returned by `SpreadsheetEngine::get_viewport`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ViewportCell {
    pub row: u32,
    pub col: u32,
    pub raw: String,
    pub display: String,
    pub value: Value,
    pub value_type: ValueType,
    pub style: CellStyle,
}

/// Sparse representation of a single worksheet.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Sheet {
    pub name: String,
    pub cells: HashMap<(u32, u32), CellData>,
    pub merges: Vec<CellRange>,
    pub col_widths: HashMap<u32, f64>,
    pub row_heights: HashMap<u32, f64>,
    pub freeze_panes: Option<FreezePanes>,
    pub hidden_rows: HashSet<u32>,
    pub default_col_width: f64,
    pub default_row_height: f64,
}

impl Sheet {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            cells: HashMap::new(),
            merges: Vec::new(),
            col_widths: HashMap::new(),
            row_heights: HashMap::new(),
            freeze_panes: None,
            hidden_rows: HashSet::new(),
            default_col_width: 100.0,
            default_row_height: 22.0,
        }
    }

    /// Returns the bounding `(max_row, max_col)` of populated cells, if any.
    pub fn used_bounds(&self) -> Option<(u32, u32)> {
        let mut max_r = 0u32;
        let mut max_c = 0u32;
        let mut any = false;
        for (&(r, c), data) in &self.cells {
            if !data.raw.is_empty() || !data.value.is_empty() {
                any = true;
                max_r = max_r.max(r);
                max_c = max_c.max(c);
            }
        }
        if any {
            Some((max_r, max_c))
        } else {
            None
        }
    }
}

/// Predicate used for Auto-Filter column filtering.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum FilterPredicate {
    Equals(Value),
    NotEquals(Value),
    GreaterThan(f64),
    GreaterThanOrEqual(f64),
    LessThan(f64),
    LessThanOrEqual(f64),
    Between(f64, f64),
    Contains(String),
    NotContains(String),
    StartsWith(String),
    EndsWith(String),
    IsBlank,
    IsNotBlank,
    InSet(Vec<Value>),
    And(Vec<FilterPredicate>),
    Or(Vec<FilterPredicate>),
}

/// Evaluates a `FilterPredicate` against a cell's evaluated `Value`.
pub fn evaluate_filter_predicate(val: &Value, pred: &FilterPredicate) -> bool {
    match pred {
        FilterPredicate::Equals(target) => val.excel_eq(target),
        FilterPredicate::NotEquals(target) => !val.excel_eq(target),
        FilterPredicate::GreaterThan(x) => matches!(val, Value::Number(n) if *n > *x),
        FilterPredicate::GreaterThanOrEqual(x) => matches!(val, Value::Number(n) if *n >= *x),
        FilterPredicate::LessThan(x) => matches!(val, Value::Number(n) if *n < *x),
        FilterPredicate::LessThanOrEqual(x) => matches!(val, Value::Number(n) if *n <= *x),
        FilterPredicate::Between(lo, hi) => {
            let min = lo.min(*hi);
            let max = lo.max(*hi);
            matches!(val, Value::Number(n) if *n >= min && *n <= max)
        }
        FilterPredicate::Contains(needle) => {
            let text = val.coerce_text().unwrap_or_default().to_lowercase();
            text.contains(&needle.to_lowercase())
        }
        FilterPredicate::NotContains(needle) => {
            let text = val.coerce_text().unwrap_or_default().to_lowercase();
            !text.contains(&needle.to_lowercase())
        }
        FilterPredicate::StartsWith(prefix) => {
            let text = val.coerce_text().unwrap_or_default().to_lowercase();
            text.starts_with(&prefix.to_lowercase())
        }
        FilterPredicate::EndsWith(suffix) => {
            let text = val.coerce_text().unwrap_or_default().to_lowercase();
            text.ends_with(&suffix.to_lowercase())
        }
        FilterPredicate::IsBlank => {
            matches!(val, Value::Empty) || matches!(val, Value::Text(s) if s.is_empty())
        }
        FilterPredicate::IsNotBlank => {
            !matches!(val, Value::Empty) && !matches!(val, Value::Text(s) if s.is_empty())
        }
        FilterPredicate::InSet(items) => items.iter().any(|t| val.excel_eq(t)),
        FilterPredicate::And(preds) => preds.iter().all(|p| evaluate_filter_predicate(val, p)),
        FilterPredicate::Or(preds) => preds.iter().any(|p| evaluate_filter_predicate(val, p)),
    }
}

/// Multi-sheet sparse spreadsheet engine with dependency graph and incremental recalculation.
#[derive(Clone, Debug)]
pub struct SpreadsheetEngine {
    sheets: Vec<Sheet>,
    graph: DependencyGraph,
}

impl Default for SpreadsheetEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl SpreadsheetEngine {
    /// Creates a workbook with a single default `"Sheet1"` worksheet.
    pub fn new() -> Self {
        Self {
            sheets: vec![Sheet::new("Sheet1")],
            graph: DependencyGraph::new(),
        }
    }

    /// Creates a workbook with a custom initial sheet name.
    pub fn with_sheet_name(name: impl Into<String>) -> Self {
        Self {
            sheets: vec![Sheet::new(name)],
            graph: DependencyGraph::new(),
        }
    }

    pub fn sheet_count(&self) -> usize {
        self.sheets.len()
    }

    pub fn sheet_names(&self) -> Vec<&str> {
        self.sheets.iter().map(|s| s.name.as_str()).collect()
    }

    pub fn sheet_index(&self, name: &str) -> Option<usize> {
        self.sheets
            .iter()
            .position(|s| s.name.eq_ignore_ascii_case(name))
    }

    pub fn sheet(&self, idx: usize) -> Result<&Sheet, EngineError> {
        self.sheets.get(idx).ok_or(EngineError::SheetNotFound(idx))
    }

    pub fn sheet_mut(&mut self, idx: usize) -> Result<&mut Sheet, EngineError> {
        self.sheets
            .get_mut(idx)
            .ok_or(EngineError::SheetNotFound(idx))
    }

    /// Adds a new named sheet and returns its index.
    pub fn add_sheet(&mut self, name: impl Into<String>) -> Result<usize, EngineError> {
        let name = name.into();
        if self.sheet_index(&name).is_some() {
            return Err(EngineError::DuplicateSheetName(name));
        }
        self.sheets.push(Sheet::new(name));
        let idx = self.sheets.len() - 1;
        self.rebuild_all_dependencies();
        self.recalculate_all();
        Ok(idx)
    }

    /// Renames an existing sheet and recalculates formulas in case sheet references resolved by name.
    pub fn rename_sheet(&mut self, idx: usize, new_name: impl Into<String>) -> Result<(), EngineError> {
        let new_name = new_name.into();
        if idx >= self.sheets.len() {
            return Err(EngineError::SheetNotFound(idx));
        }
        if let Some(existing) = self.sheet_index(&new_name) {
            if existing != idx {
                return Err(EngineError::DuplicateSheetName(new_name));
            }
        }
        self.sheets[idx].name = new_name;
        self.rebuild_all_dependencies();
        self.recalculate_all();
        Ok(())
    }

    /// Removes a sheet (if more than one sheet exists) and updates indices/dependencies.
    pub fn remove_sheet(&mut self, idx: usize) -> Result<(), EngineError> {
        if idx >= self.sheets.len() {
            return Err(EngineError::SheetNotFound(idx));
        }
        if self.sheets.len() == 1 {
            return Err(EngineError::CannotDeleteLastSheet);
        }
        self.sheets.remove(idx);
        for (new_idx, s) in self.sheets.iter_mut().enumerate() {
            for m in &mut s.merges {
                m.sheet = new_idx;
            }
        }
        self.rebuild_all_dependencies();
        self.recalculate_all();
        Ok(())
    }

    /// Sets a cell's raw string input (literal or `=...` formula) and incrementally recalculates dependents.
    pub fn set_cell_raw(&mut self, addr: CellAddr, raw: impl Into<String>) -> Result<(), EngineError> {
        if addr.sheet >= self.sheets.len() {
            return Err(EngineError::SheetNotFound(addr.sheet));
        }
        let raw = raw.into();
        let existing_style = self.sheets[addr.sheet]
            .cells
            .get(&(addr.row, addr.col))
            .map(|c| c.style.clone())
            .unwrap_or_default();

        if raw.is_empty() {
            self.graph.clear_dependencies(addr);
            if existing_style == CellStyle::default() {
                self.sheets[addr.sheet].cells.remove(&(addr.row, addr.col));
            } else {
                self.sheets[addr.sheet].cells.insert(
                    (addr.row, addr.col),
                    CellData {
                        raw: String::new(),
                        parsed: None,
                        value: Value::Empty,
                        style: existing_style,
                    },
                );
            }
            self.recalculate_from(&[addr]);
            return Ok(());
        }

        if raw.starts_with('=') {
            let parsed = parse_formula(&raw);
            let mut dep_cells = Vec::new();
            let mut dep_ranges = Vec::new();
            if let Ok(ref expr) = parsed {
                let sheet_names: Vec<String> =
                    self.sheets.iter().map(|s| s.name.clone()).collect();
                let resolve = |name: &str| {
                    sheet_names
                        .iter()
                        .position(|s| s.eq_ignore_ascii_case(name))
                };
                collect_references(expr, addr.sheet, &resolve, &mut dep_cells, &mut dep_ranges);
            }
            self.graph.set_dependencies(addr, dep_cells, dep_ranges);
            self.sheets[addr.sheet].cells.insert(
                (addr.row, addr.col),
                CellData {
                    raw,
                    parsed: Some(parsed),
                    value: Value::Empty,
                    style: existing_style,
                },
            );
            self.recalculate_from(&[addr]);
        } else {
            self.graph.clear_dependencies(addr);
            let value = parse_literal(&raw);
            self.sheets[addr.sheet].cells.insert(
                (addr.row, addr.col),
                CellData {
                    raw,
                    parsed: None,
                    value,
                    style: existing_style,
                },
            );
            self.recalculate_from(&[addr]);
        }
        Ok(())
    }

    /// Sets the style for a cell (creating an empty cell entry if non-default).
    pub fn set_cell_style(&mut self, addr: CellAddr, style: CellStyle) -> Result<(), EngineError> {
        let sheet = self.sheet_mut(addr.sheet)?;
        if let Some(cell) = sheet.cells.get_mut(&(addr.row, addr.col)) {
            cell.style = style;
        } else if style != CellStyle::default() {
            sheet.cells.insert(
                (addr.row, addr.col),
                CellData {
                    style,
                    ..CellData::default()
                },
            );
        }
        Ok(())
    }

    /// Gets the evaluated `Value` of a cell (`Value::Empty` if unset).
    pub fn get_value(&self, addr: CellAddr) -> Value {
        self.sheets
            .get(addr.sheet)
            .and_then(|s| s.cells.get(&(addr.row, addr.col)))
            .map(|c| c.value.clone())
            .unwrap_or(Value::Empty)
    }

    /// Gets the formatted display string of a cell.
    pub fn get_display(&self, addr: CellAddr) -> String {
        match self
            .sheets
            .get(addr.sheet)
            .and_then(|s| s.cells.get(&(addr.row, addr.col)))
        {
            Some(c) => format_value(&c.value, &c.style.number_format),
            None => String::new(),
        }
    }

    /// Gets the raw string input of a cell.
    pub fn get_raw(&self, addr: CellAddr) -> &str {
        self.sheets
            .get(addr.sheet)
            .and_then(|s| s.cells.get(&(addr.row, addr.col)))
            .map(|c| c.raw.as_str())
            .unwrap_or("")
    }

    /// Gets the `CellStyle` of a cell (or default style).
    pub fn get_style(&self, addr: CellAddr) -> CellStyle {
        self.sheets
            .get(addr.sheet)
            .and_then(|s| s.cells.get(&(addr.row, addr.col)))
            .map(|c| c.style.clone())
            .unwrap_or_default()
    }

    /// Returns direct precedents of a formula cell.
    pub fn precedents_of(&self, addr: CellAddr) -> Vec<CellAddr> {
        self.graph.precedents_of(addr)
    }

    /// Returns immediate dependents of a cell.
    pub fn dependents_of(&self, addr: CellAddr) -> Vec<CellAddr> {
        self.graph.immediate_dependents(addr)
    }

    /// Adds a merged range to the sheet.
    pub fn add_merge(&mut self, range: CellRange) -> Result<(), EngineError> {
        let sheet = self.sheet_mut(range.sheet)?;
        let norm = CellRange::new(
            range.sheet,
            range.start_row,
            range.start_col,
            range.end_row,
            range.end_col,
        );
        if !sheet.merges.contains(&norm) {
            sheet.merges.push(norm);
        }
        Ok(())
    }

    pub fn set_col_width(&mut self, sheet: usize, col: u32, width: f64) -> Result<(), EngineError> {
        self.sheet_mut(sheet)?.col_widths.insert(col, width);
        Ok(())
    }

    pub fn get_col_width(&self, sheet: usize, col: u32) -> Result<f64, EngineError> {
        let s = self.sheet(sheet)?;
        Ok(*s.col_widths.get(&col).unwrap_or(&s.default_col_width))
    }

    pub fn set_row_height(&mut self, sheet: usize, row: u32, height: f64) -> Result<(), EngineError> {
        self.sheet_mut(sheet)?.row_heights.insert(row, height);
        Ok(())
    }

    pub fn get_row_height(&self, sheet: usize, row: u32) -> Result<f64, EngineError> {
        let s = self.sheet(sheet)?;
        Ok(*s.row_heights.get(&row).unwrap_or(&s.default_row_height))
    }

    pub fn set_freeze_panes(
        &mut self,
        sheet: usize,
        freeze: Option<FreezePanes>,
    ) -> Result<(), EngineError> {
        self.sheet_mut(sheet)?.freeze_panes = freeze;
        Ok(())
    }

    fn cell_to_viewport(row: u32, col: u32, cell: &CellData) -> ViewportCell {
        let display = format_value(&cell.value, &cell.style.number_format);
        ViewportCell {
            row,
            col,
            raw: cell.raw.clone(),
            display,
            value: cell.value.clone(),
            value_type: cell.value.value_type(),
            style: cell.style.clone(),
        }
    }

    /// Returns ONLY cells present in `sheet.cells` inside `(r0..=r1, c0..=c1)` in row-major order.
    pub fn get_viewport_sparse(
        &self,
        sheet_idx: usize,
        r0: u32,
        r1: u32,
        c0: u32,
        c1: u32,
    ) -> Result<Vec<ViewportCell>, EngineError> {
        let sheet = self.sheet(sheet_idx)?;
        let r1 = r1.min(MAX_ROW);
        let c1 = c1.min(MAX_COL);
        if r1 < r0 || c1 < c0 {
            return Ok(Vec::new());
        }
        let viewport_area = ((r1 - r0 + 1) as u64) * ((c1 - c0 + 1) as u64);
        let mut out = Vec::new();
        if (sheet.cells.len() as u64) < viewport_area {
            for (&(r, c), cell) in &sheet.cells {
                if r >= r0 && r <= r1 && c >= c0 && c <= c1 {
                    out.push(Self::cell_to_viewport(r, c, cell));
                }
            }
            out.sort_unstable_by_key(|v| (v.row, v.col));
        } else {
            for r in r0..=r1 {
                for c in c0..=c1 {
                    if let Some(cell) = sheet.cells.get(&(r, c)) {
                        out.push(Self::cell_to_viewport(r, c, cell));
                    }
                }
            }
        }
        Ok(out)
    }

    /// Inserts `count` rows at `at_row`, shifting cells, sizes, merges, hidden rows, and formula refs.
    pub fn insert_rows(
        &mut self,
        sheet_idx: usize,
        at_row: u32,
        count: u32,
    ) -> Result<(), EngineError> {
        self.apply_structural_op(
            sheet_idx,
            StructuralOp::InsertRows {
                at: at_row,
                count,
            },
        )
    }

    /// Deletes `count` rows starting at `at_row`, shifting cells, sizes, merges, hidden rows, and formula refs.
    pub fn delete_rows(
        &mut self,
        sheet_idx: usize,
        at_row: u32,
        count: u32,
    ) -> Result<(), EngineError> {
        self.apply_structural_op(
            sheet_idx,
            StructuralOp::DeleteRows {
                at: at_row,
                count,
            },
        )
    }

    /// Inserts `count` columns at `at_col`, shifting cells, widths, merges, and formula refs.
    pub fn insert_cols(
        &mut self,
        sheet_idx: usize,
        at_col: u32,
        count: u32,
    ) -> Result<(), EngineError> {
        self.apply_structural_op(
            sheet_idx,
            StructuralOp::InsertCols {
                at: at_col,
                count,
            },
        )
    }

    /// Deletes `count` columns starting at `at_col`, shifting cells, widths, merges, and formula refs.
    pub fn delete_cols(
        &mut self,
        sheet_idx: usize,
        at_col: u32,
        count: u32,
    ) -> Result<(), EngineError> {
        self.apply_structural_op(
            sheet_idx,
            StructuralOp::DeleteCols {
                at: at_col,
                count,
            },
        )
    }

    fn apply_structural_op(
        &mut self,
        sheet_idx: usize,
        op: StructuralOp,
    ) -> Result<(), EngineError> {
        if sheet_idx >= self.sheets.len() {
            return Err(EngineError::SheetNotFound(sheet_idx));
        }
        let count = match op {
            StructuralOp::InsertRows { count, .. }
            | StructuralOp::DeleteRows { count, .. }
            | StructuralOp::InsertCols { count, .. }
            | StructuralOp::DeleteCols { count, .. } => count,
        };
        if count == 0 {
            return Ok(());
        }

        {
            let sheet = &mut self.sheets[sheet_idx];
            match op {
                StructuralOp::InsertRows { at, count } => {
                    let old_cells = std::mem::take(&mut sheet.cells);
                    for ((r, c), cell) in old_cells {
                        let new_r = if r >= at { r.saturating_add(count) } else { r };
                        if new_r <= MAX_ROW {
                            sheet.cells.insert((new_r, c), cell);
                        }
                    }
                    let old_heights = std::mem::take(&mut sheet.row_heights);
                    for (r, h) in old_heights {
                        let new_r = if r >= at { r.saturating_add(count) } else { r };
                        if new_r <= MAX_ROW {
                            sheet.row_heights.insert(new_r, h);
                        }
                    }
                    let old_hidden = std::mem::take(&mut sheet.hidden_rows);
                    for r in old_hidden {
                        let new_r = if r >= at { r.saturating_add(count) } else { r };
                        if new_r <= MAX_ROW {
                            sheet.hidden_rows.insert(new_r);
                        }
                    }
                    sheet.merges.retain_mut(|m| {
                        if m.start_row >= at {
                            let next = m.start_row.saturating_add(count);
                            if next > MAX_ROW {
                                return false;
                            }
                            m.start_row = next;
                        }
                        if m.end_row >= at {
                            m.end_row = m.end_row.saturating_add(count).min(MAX_ROW);
                        }
                        m.end_row >= m.start_row
                    });
                }
                StructuralOp::DeleteRows { at, count } => {
                    let end_del = at.saturating_add(count);
                    let old_cells = std::mem::take(&mut sheet.cells);
                    for ((r, c), cell) in old_cells {
                        if r < at {
                            sheet.cells.insert((r, c), cell);
                        } else if r >= end_del {
                            sheet.cells.insert((r - count, c), cell);
                        }
                    }
                    let old_heights = std::mem::take(&mut sheet.row_heights);
                    for (r, h) in old_heights {
                        if r < at {
                            sheet.row_heights.insert(r, h);
                        } else if r >= end_del {
                            sheet.row_heights.insert(r - count, h);
                        }
                    }
                    let old_hidden = std::mem::take(&mut sheet.hidden_rows);
                    for r in old_hidden {
                        if r < at {
                            sheet.hidden_rows.insert(r);
                        } else if r >= end_del {
                            sheet.hidden_rows.insert(r - count);
                        }
                    }
                    sheet.merges.retain_mut(|m| {
                        if m.start_row >= at && m.end_row < end_del {
                            return false;
                        }
                        if m.start_row >= end_del {
                            m.start_row -= count;
                        } else if m.start_row >= at {
                            m.start_row = at;
                        }
                        if m.end_row >= end_del {
                            m.end_row -= count;
                        } else if m.end_row >= at {
                            m.end_row = at.saturating_sub(1);
                        }
                        m.end_row >= m.start_row
                    });
                }
                StructuralOp::InsertCols { at, count } => {
                    let old_cells = std::mem::take(&mut sheet.cells);
                    for ((r, c), cell) in old_cells {
                        let new_c = if c >= at { c.saturating_add(count) } else { c };
                        if new_c <= MAX_COL {
                            sheet.cells.insert((r, new_c), cell);
                        }
                    }
                    let old_widths = std::mem::take(&mut sheet.col_widths);
                    for (c, w) in old_widths {
                        let new_c = if c >= at { c.saturating_add(count) } else { c };
                        if new_c <= MAX_COL {
                            sheet.col_widths.insert(new_c, w);
                        }
                    }
                    sheet.merges.retain_mut(|m| {
                        if m.start_col >= at {
                            let next = m.start_col.saturating_add(count);
                            if next > MAX_COL {
                                return false;
                            }
                            m.start_col = next;
                        }
                        if m.end_col >= at {
                            m.end_col = m.end_col.saturating_add(count).min(MAX_COL);
                        }
                        m.end_col >= m.start_col
                    });
                }
                StructuralOp::DeleteCols { at, count } => {
                    let end_del = at.saturating_add(count);
                    let old_cells = std::mem::take(&mut sheet.cells);
                    for ((r, c), cell) in old_cells {
                        if c < at {
                            sheet.cells.insert((r, c), cell);
                        } else if c >= end_del {
                            sheet.cells.insert((r, c - count), cell);
                        }
                    }
                    let old_widths = std::mem::take(&mut sheet.col_widths);
                    for (c, w) in old_widths {
                        if c < at {
                            sheet.col_widths.insert(c, w);
                        } else if c >= end_del {
                            sheet.col_widths.insert(c - count, w);
                        }
                    }
                    sheet.merges.retain_mut(|m| {
                        if m.start_col >= at && m.end_col < end_del {
                            return false;
                        }
                        if m.start_col >= end_del {
                            m.start_col -= count;
                        } else if m.start_col >= at {
                            m.start_col = at;
                        }
                        if m.end_col >= end_del {
                            m.end_col -= count;
                        } else if m.end_col >= at {
                            m.end_col = at.saturating_sub(1);
                        }
                        m.end_col >= m.start_col
                    });
                }
            }
        }

        // Shift formula references across all sheets targeting `sheet_idx`
        let sheet_names: Vec<String> = self.sheets.iter().map(|s| s.name.clone()).collect();
        let resolve = |name: &str| {
            sheet_names
                .iter()
                .position(|s| s.eq_ignore_ascii_case(name))
        };
        for (s_idx, s) in self.sheets.iter_mut().enumerate() {
            for cell in s.cells.values_mut() {
                if !cell.raw.starts_with('=') {
                    continue;
                }
                if cell.parsed.is_none() {
                    cell.parsed = Some(parse_formula(&cell.raw));
                }
                if let Some(Ok(ref expr)) = cell.parsed {
                    let shifted = expr.shift_structural(op, s_idx, sheet_idx, &resolve);
                    if &shifted != expr {
                        cell.raw = shifted.to_formula_string();
                        cell.parsed = Some(Ok(shifted));
                    }
                }
            }
        }

        self.rebuild_all_dependencies();
        self.recalculate_all();
        Ok(())
    }

    /// Excel-accurate `Ctrl+Arrow` jump across sparse populated blocks up to `MAX_ROW`/`MAX_COL`.
    pub fn find_edge_cell(
        &self,
        sheet_idx: usize,
        row: u32,
        col: u32,
        dr: i32,
        dc: i32,
    ) -> Result<(u32, u32), EngineError> {
        let sheet = self.sheet(sheet_idx)?;
        let row = row.min(MAX_ROW);
        let col = col.min(MAX_COL);
        if dr == 0 && dc == 0 {
            return Ok((row, col));
        }

        let is_populated = |r: u32, c: u32| -> bool {
            if sheet.hidden_rows.contains(&r) {
                return false;
            }
            sheet
                .cells
                .get(&(r, c))
                .is_some_and(|cell| !cell.raw.is_empty() || !cell.value.is_empty())
        };

        if dr != 0 {
            let step = dr.signum();
            if (step < 0 && row == 0) || (step > 0 && row == MAX_ROW) {
                return Ok((row, col));
            }
            let mut pop_rows: Vec<u32> = sheet
                .cells
                .iter()
                .filter_map(|(&(r, c), cell)| {
                    if c == col
                        && !sheet.hidden_rows.contains(&r)
                        && (!cell.raw.is_empty() || !cell.value.is_empty())
                    {
                        Some(r)
                    } else {
                        None
                    }
                })
                .collect();
            pop_rows.sort_unstable();
            pop_rows.dedup();

            let cur_pop = is_populated(row, col);
            let next_row = (row as i64 + step as i64) as u32;
            let next_pop = is_populated(next_row, col);

            if cur_pop && next_pop {
                if let Ok(mut idx) = pop_rows.binary_search(&row) {
                    if step > 0 {
                        while idx + 1 < pop_rows.len() && pop_rows[idx + 1] == pop_rows[idx] + 1 {
                            idx += 1;
                        }
                        return Ok((pop_rows[idx], col));
                    } else {
                        while idx > 0 && pop_rows[idx - 1] + 1 == pop_rows[idx] {
                            idx -= 1;
                        }
                        return Ok((pop_rows[idx], col));
                    }
                }
            }

            if step > 0 {
                let pos = pop_rows.partition_point(|&r| r <= row);
                if pos < pop_rows.len() {
                    return Ok((pop_rows[pos], col));
                }
                return Ok((MAX_ROW, col));
            } else {
                let pos = pop_rows.partition_point(|&r| r < row);
                if pos > 0 {
                    return Ok((pop_rows[pos - 1], col));
                }
                return Ok((0, col));
            }
        }

        let step = dc.signum();
        if (step < 0 && col == 0) || (step > 0 && col == MAX_COL) {
            return Ok((row, col));
        }
        let mut pop_cols: Vec<u32> = sheet
            .cells
            .iter()
            .filter_map(|(&(r, c), cell)| {
                if r == row && (!cell.raw.is_empty() || !cell.value.is_empty()) {
                    Some(c)
                } else {
                    None
                }
            })
            .collect();
        pop_cols.sort_unstable();
        pop_cols.dedup();

        let cur_pop = is_populated(row, col);
        let next_col = (col as i64 + step as i64) as u32;
        let next_pop = is_populated(row, next_col);

        if cur_pop && next_pop {
            if let Ok(mut idx) = pop_cols.binary_search(&col) {
                if step > 0 {
                    while idx + 1 < pop_cols.len() && pop_cols[idx + 1] == pop_cols[idx] + 1 {
                        idx += 1;
                    }
                    return Ok((row, pop_cols[idx]));
                } else {
                    while idx > 0 && pop_cols[idx - 1] + 1 == pop_cols[idx] {
                        idx -= 1;
                    }
                    return Ok((row, pop_cols[idx]));
                }
            }
        }

        if step > 0 {
            let pos = pop_cols.partition_point(|&c| c <= col);
            if pos < pop_cols.len() {
                return Ok((row, pop_cols[pos]));
            }
            Ok((row, MAX_COL))
        } else {
            let pos = pop_cols.partition_point(|&c| c < col);
            if pos > 0 {
                return Ok((row, pop_cols[pos - 1]));
            }
            Ok((row, 0))
        }
    }

    /// Returns viewport cells for `(r0..=r1, c0..=c1)` in row-major order.
    pub fn get_viewport(
        &self,
        sheet_idx: usize,
        r0: u32,
        r1: u32,
        c0: u32,
        c1: u32,
    ) -> Result<Vec<ViewportCell>, EngineError> {
        let sheet = self.sheet(sheet_idx)?;
        if r1 < r0 || c1 < c0 {
            return Ok(Vec::new());
        }
        let rows = (r1 - r0 + 1) as usize;
        let cols = (c1 - c0 + 1) as usize;
        let mut out = Vec::with_capacity(rows * cols);
        let default_style = CellStyle::default();

        for r in r0..=r1 {
            for c in c0..=c1 {
                if let Some(cell) = sheet.cells.get(&(r, c)) {
                    let display = format_value(&cell.value, &cell.style.number_format);
                    out.push(ViewportCell {
                        row: r,
                        col: c,
                        raw: cell.raw.clone(),
                        display,
                        value: cell.value.clone(),
                        value_type: cell.value.value_type(),
                        style: cell.style.clone(),
                    });
                } else {
                    out.push(ViewportCell {
                        row: r,
                        col: c,
                        raw: String::new(),
                        display: String::new(),
                        value: Value::Empty,
                        value_type: ValueType::Empty,
                        style: default_style.clone(),
                    });
                }
            }
        }
        Ok(out)
    }

    /// Sorts rows within `range` by `sort_col` (ascending or descending), shifting relative
    /// formula row references for moved rows and recalculating affected formulas.
    pub fn sort_range(
        &mut self,
        sheet_idx: usize,
        range: CellRange,
        sort_col: u32,
        ascending: bool,
        has_header: bool,
    ) -> Result<(), EngineError> {
        if sheet_idx >= self.sheets.len() {
            return Err(EngineError::SheetNotFound(sheet_idx));
        }
        let norm = CellRange::new(
            sheet_idx,
            range.start_row,
            range.start_col,
            range.end_row,
            range.end_col,
        );
        if sort_col < norm.start_col || sort_col > norm.end_col {
            return Err(EngineError::InvalidSortColumn {
                col: sort_col,
                start: norm.start_col,
                end: norm.end_col,
            });
        }
        let first_data_row = if has_header {
            norm.start_row + 1
        } else {
            norm.start_row
        };
        if first_data_row >= norm.end_row {
            return Ok(());
        }

        // Snapshot rows and their sort keys
        type RowEntry = (u32, Value, Vec<(u32, Option<CellData>)>);
        let mut row_entries: Vec<RowEntry> = Vec::new();
        for r in first_data_row..=norm.end_row {
            let key = self.get_value(CellAddr::new(sheet_idx, r, sort_col));
            let mut cols_data = Vec::with_capacity(norm.cols() as usize);
            for c in norm.start_col..=norm.end_col {
                let data = self.sheets[sheet_idx].cells.get(&(r, c)).cloned();
                cols_data.push((c, data));
            }
            row_entries.push((r, key, cols_data));
        }

        row_entries.sort_by(|(_, ka, _), (_, kb, _)| match (ka.is_empty(), kb.is_empty()) {
            (true, true) => Ordering::Equal,
            (true, false) => Ordering::Greater,
            (false, true) => Ordering::Less,
            (false, false) => {
                let ord = ka.excel_cmp(kb);
                if ascending {
                    ord
                } else {
                    ord.reverse()
                }
            }
        });

        // Write rows back into target positions
        let mut touched_cells = Vec::new();
        for (offset, (src_row, _, cols_data)) in row_entries.into_iter().enumerate() {
            let dest_row = first_data_row + offset as u32;
            let d_row = dest_row as i64 - src_row as i64;
            for (c, maybe_cell) in cols_data {
                let addr = CellAddr::new(sheet_idx, dest_row, c);
                touched_cells.push(addr);
                self.graph.clear_dependencies(addr);
                match maybe_cell {
                    Some(mut cell) => {
                        if d_row != 0 && cell.raw.starts_with('=') {
                            if let Some(Ok(expr)) = &cell.parsed {
                                let shifted = expr.shift_relative(d_row, 0);
                                cell.raw = shifted.to_formula_string();
                                cell.parsed = Some(Ok(shifted));
                            }
                        }
                        self.sheets[sheet_idx].cells.insert((dest_row, c), cell);
                    }
                    None => {
                        self.sheets[sheet_idx].cells.remove(&(dest_row, c));
                    }
                }
            }
        }

        self.rebuild_dependencies_for_cells(&touched_cells);
        self.recalculate_from(&touched_cells);
        Ok(())
    }

    /// Evaluates Auto-Filter predicates `(col, predicate)` over `range`, updates `sheet.hidden_rows`
    /// for non-matching data rows, and returns matching data row indices.
    pub fn apply_auto_filter(
        &mut self,
        sheet_idx: usize,
        range: CellRange,
        col_predicates: &[(u32, FilterPredicate)],
        has_header: bool,
    ) -> Result<Vec<u32>, EngineError> {
        if sheet_idx >= self.sheets.len() {
            return Err(EngineError::SheetNotFound(sheet_idx));
        }
        let norm = CellRange::new(
            sheet_idx,
            range.start_row,
            range.start_col,
            range.end_row,
            range.end_col,
        );
        let first_data_row = if has_header {
            norm.start_row + 1
        } else {
            norm.start_row
        };

        let mut visible_rows = Vec::new();
        for r in first_data_row..=norm.end_row {
            let matches = col_predicates.iter().all(|(col, pred)| {
                let val = self.get_value(CellAddr::new(sheet_idx, r, *col));
                evaluate_filter_predicate(&val, pred)
            });
            if matches {
                self.sheets[sheet_idx].hidden_rows.remove(&r);
                visible_rows.push(r);
            } else {
                self.sheets[sheet_idx].hidden_rows.insert(r);
            }
        }
        Ok(visible_rows)
    }

    /// Clears all hidden rows on a sheet.
    pub fn clear_auto_filter(&mut self, sheet_idx: usize) -> Result<(), EngineError> {
        self.sheet_mut(sheet_idx)?.hidden_rows.clear();
        Ok(())
    }

    /// Recalculates every formula cell in the workbook.
    pub fn recalculate_all(&mut self) {
        let mut all_formulas = Vec::new();
        for (s_idx, sheet) in self.sheets.iter().enumerate() {
            for (&(r, c), data) in &sheet.cells {
                if data.raw.starts_with('=') {
                    all_formulas.push(CellAddr::new(s_idx, r, c));
                }
            }
        }
        self.recalculate_from(&all_formulas);
    }

    pub(crate) fn rebuild_all_dependencies(&mut self) {
        self.graph = DependencyGraph::new();
        let mut formula_cells = Vec::new();
        for (s_idx, sheet) in self.sheets.iter().enumerate() {
            for (&(r, c), data) in &sheet.cells {
                if data.raw.starts_with('=') {
                    formula_cells.push(CellAddr::new(s_idx, r, c));
                }
            }
        }
        self.rebuild_dependencies_for_cells(&formula_cells);
    }

    fn rebuild_dependencies_for_cells(&mut self, cells: &[CellAddr]) {
        let sheet_names: Vec<String> = self.sheets.iter().map(|s| s.name.clone()).collect();
        let resolve = |name: &str| {
            sheet_names
                .iter()
                .position(|s| s.eq_ignore_ascii_case(name))
        };

        for &addr in cells {
            if let Some(cell) = self
                .sheets
                .get(addr.sheet)
                .and_then(|s| s.cells.get(&(addr.row, addr.col)))
            {
                if let Some(Ok(ref expr)) = cell.parsed {
                    let mut dep_cells = Vec::new();
                    let mut dep_ranges = Vec::new();
                    collect_references(expr, addr.sheet, &resolve, &mut dep_cells, &mut dep_ranges);
                    self.graph.set_dependencies(addr, dep_cells, dep_ranges);
                }
            }
        }
    }

    fn recalculate_from(&mut self, seeds: &[CellAddr]) {
        if seeds.is_empty() {
            return;
        }
        let affected = self.graph.collect_affected(seeds);
        let sccs = self.graph.topological_sccs(&affected);

        for scc in sccs {
            if scc.is_cycle {
                for addr in scc.cells {
                    if let Some(cell) = self
                        .sheets
                        .get_mut(addr.sheet)
                        .and_then(|s| s.cells.get_mut(&(addr.row, addr.col)))
                    {
                        if cell.raw.starts_with('=') {
                            cell.value = Value::Error(FormulaError::Cycle);
                        }
                    }
                }
            } else {
                for addr in scc.cells {
                    let parsed = self
                        .sheets
                        .get(addr.sheet)
                        .and_then(|s| s.cells.get(&(addr.row, addr.col)))
                        .and_then(|c| {
                            if c.raw.starts_with('=') {
                                c.parsed.clone()
                            } else {
                                None
                            }
                        });

                    if let Some(parsed_res) = parsed {
                        let new_val = match parsed_res {
                            Ok(ref expr) => {
                                let ctx = EngineEvalContext {
                                    engine: self,
                                    current: addr,
                                };
                                eval_expr(&ctx, expr)
                            }
                            Err(e) => Value::Error(e),
                        };
                        if let Some(cell) = self
                            .sheets
                            .get_mut(addr.sheet)
                            .and_then(|s| s.cells.get_mut(&(addr.row, addr.col)))
                        {
                            cell.value = new_val;
                        }
                    }
                }
            }
        }
    }
}

struct EngineEvalContext<'a> {
    engine: &'a SpreadsheetEngine,
    current: CellAddr,
}

impl<'a> EvalContext for EngineEvalContext<'a> {
    fn current_cell(&self) -> CellAddr {
        self.current
    }

    fn resolve_sheet(&self, name: &str) -> Option<usize> {
        self.engine.sheet_index(name)
    }

    fn get_cell(&self, addr: CellAddr) -> Value {
        self.engine.get_value(addr)
    }

    fn sparse_range_values(&self, range: CellRange) -> Vec<(u32, u32, Value)> {
        let Some(sheet) = self.engine.sheets.get(range.sheet) else {
            return Vec::new();
        };
        let mut items: Vec<(u32, u32, Value)> = sheet
            .cells
            .iter()
            .filter_map(|(&(r, c), cell)| {
                if r >= range.start_row
                    && r <= range.end_row
                    && c >= range.start_col
                    && c <= range.end_col
                    && !cell.value.is_empty()
                {
                    Some((r, c, cell.value.clone()))
                } else {
                    None
                }
            })
            .collect();
        // Sort in row-major order so VLOOKUP/HLOOKUP/MATCH/CONCAT iterate deterministically
        items.sort_unstable_by_key(|(r, c, _)| (*r, *c));
        items
    }
}

/// Parses a non-formula literal input string into a `Value`.
pub fn parse_literal(raw: &str) -> Value {
    if raw.is_empty() {
        return Value::Empty;
    }
    if let Some(stripped) = raw.strip_prefix('\'') {
        return Value::Text(stripped.to_string());
    }
    let trimmed = raw.trim();
    if trimmed.eq_ignore_ascii_case("TRUE") {
        return Value::Bool(true);
    }
    if trimmed.eq_ignore_ascii_case("FALSE") {
        return Value::Bool(false);
    }
    if let Some(err) = FormulaError::parse(trimmed) {
        return Value::Error(err);
    }
    if let Ok(n) = trimmed.parse::<f64>() {
        if n.is_finite() {
            return Value::Number(n);
        }
    }
    Value::Text(raw.to_string())
}
