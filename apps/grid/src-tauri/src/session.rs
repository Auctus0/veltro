use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use veltro_core::{
    AppId, AppSettings, AtomicWriter, RecentFileEntry, RecentFilesStore, RecoveryManager,
    RecoverySnapshot, VeltroPaths,
};
use veltro_formula::{
    col_to_letters, parse_csv, parse_literal, write_csv, CellAddr, CellRange, CellStyle,
    CsvOptions, FreezePanes, SpreadsheetEngine, Value, ValueType, MAX_COL, MAX_ROW,
};
use veltro_ooxml::{
    read_xlsx, write_xlsx_bytes, CellBorders, CellRecord, ChartSpec, SheetData, Workbook,
};
use veltro_pdf::export_workbook_pdf;

use crate::types::{
    formula_style_to_ooxml, ooxml_style_to_formula, ActiveFilterState, CellEdit,
    CellMutationResult, CellRangeDto, CellStyleDto, ChartDataPayload, ChartSeries,
    GridBackendError, GridCellDto, SelectionStats, SheetMeta, StylePatch, WorkbookMeta,
};

const MAX_HISTORY: usize = 100;
const DEFAULT_COL_WIDTH_PX: f64 = 104.0;
const DEFAULT_ROW_HEIGHT_PX: f64 = 24.0;

#[derive(Clone, Debug)]
struct SessionSnapshot {
    engine: SpreadsheetEngine,
    charts: Vec<Vec<ChartSpec>>,
    borders: Vec<HashMap<(u32, u32), CellBorders>>,
    active_sheet: usize,
    active_filter: Vec<Option<ActiveFilterState>>,
}

type StyleChange = (u32, u32, CellStyle, CellBorders, CellStyle, CellBorders);

#[derive(Clone, Debug)]
enum UndoEntry {
    Cells {
        sheet: usize,
        active_sheet: usize,
        changes: Vec<(u32, u32, String, String)>,
    },
    Styles {
        sheet: usize,
        active_sheet: usize,
        changes: Vec<StyleChange>,
    },
    ColWidth {
        sheet: usize,
        active_sheet: usize,
        col: u32,
        old_width: Option<f64>,
        new_width: f64,
    },
    RowHeight {
        sheet: usize,
        active_sheet: usize,
        row: u32,
        old_height: Option<f64>,
        new_height: f64,
    },
    Snapshot(Box<SessionSnapshot>),
}

pub struct GridSession {
    pub engine: SpreadsheetEngine,
    pub charts: Vec<Vec<ChartSpec>>,
    pub borders: Vec<HashMap<(u32, u32), CellBorders>>,
    pub active_sheet: usize,
    pub active_filter: Vec<Option<ActiveFilterState>>,
    pub file_path: Option<PathBuf>,
    pub dirty: bool,
    undo_stack: Vec<UndoEntry>,
    redo_stack: Vec<UndoEntry>,
}

impl Default for GridSession {
    fn default() -> Self {
        Self::new()
    }
}

impl GridSession {
    pub fn new() -> Self {
        let mut engine = SpreadsheetEngine::with_sheet_name("Sayfa1");
        if let Ok(sheet) = engine.sheet_mut(0) {
            sheet.default_col_width = DEFAULT_COL_WIDTH_PX;
            sheet.default_row_height = DEFAULT_ROW_HEIGHT_PX;
        }
        Self {
            engine,
            charts: vec![Vec::new()],
            borders: vec![HashMap::new()],
            active_sheet: 0,
            active_filter: vec![None],
            file_path: None,
            dirty: false,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
        }
    }

    pub fn reset_to_new(&mut self) -> WorkbookMeta {
        *self = Self::new();
        self.meta()
    }

    fn snapshot(&self) -> SessionSnapshot {
        SessionSnapshot {
            engine: self.engine.clone(),
            charts: self.charts.clone(),
            borders: self.borders.clone(),
            active_sheet: self.active_sheet,
            active_filter: self.active_filter.clone(),
        }
    }

    fn push_undo_entry(&mut self, entry: UndoEntry) {
        self.undo_stack.push(entry);
        if self.undo_stack.len() > MAX_HISTORY {
            self.undo_stack.remove(0);
        }
        self.redo_stack.clear();
        self.dirty = true;
    }

    fn push_undo(&mut self) {
        let snap = self.snapshot();
        self.push_undo_entry(UndoEntry::Snapshot(Box::new(snap)));
    }

    fn restore_snapshot(&mut self, snap: SessionSnapshot) {
        self.engine = snap.engine;
        self.charts = snap.charts;
        self.borders = snap.borders;
        self.active_sheet = snap
            .active_sheet
            .min(self.engine.sheet_count().saturating_sub(1));
        self.active_filter = snap.active_filter;
        self.dirty = true;
    }

    fn apply_delta_entry(
        &mut self,
        entry: &UndoEntry,
        is_undo: bool,
    ) -> Result<UndoEntry, GridBackendError> {
        match entry {
            UndoEntry::Snapshot(snap) => {
                let current = self.snapshot();
                self.restore_snapshot((**snap).clone());
                Ok(UndoEntry::Snapshot(Box::new(current)))
            }
            UndoEntry::Cells {
                sheet,
                active_sheet,
                changes,
            } => {
                let prev_active = self.active_sheet;
                if is_undo {
                    for (r, c, old_raw, _) in changes.iter().rev() {
                        self.engine
                            .set_cell_raw(CellAddr::new(*sheet, *r, *c), old_raw.clone())?;
                    }
                    self.active_sheet = (*active_sheet).min(self.engine.sheet_count().saturating_sub(1));
                } else {
                    for (r, c, _, new_raw) in changes.iter() {
                        self.engine
                            .set_cell_raw(CellAddr::new(*sheet, *r, *c), new_raw.clone())?;
                    }
                    self.active_sheet = (*sheet).min(self.engine.sheet_count().saturating_sub(1));
                }
                self.dirty = true;
                Ok(UndoEntry::Cells {
                    sheet: *sheet,
                    active_sheet: if is_undo { prev_active } else { *active_sheet },
                    changes: changes.clone(),
                })
            }
            UndoEntry::Styles {
                sheet,
                active_sheet,
                changes,
            } => {
                let prev_active = self.active_sheet;
                if self.borders.len() <= *sheet {
                    self.borders.resize_with(*sheet + 1, HashMap::new);
                }
                let default_style = CellStyle::default();
                let default_borders = CellBorders::default();
                let mut apply_one = |(r, c, old_st, old_b, new_st, new_b): &StyleChange| -> Result<(), GridBackendError> {
                    let target_st = if is_undo { old_st } else { new_st };
                    let target_b = if is_undo { old_b } else { new_b };
                    let addr = CellAddr::new(*sheet, *r, *c);
                    self.engine.set_cell_style(addr, target_st.clone())?;
                    if *target_st == default_style && self.engine.get_raw(addr).is_empty() {
                        if let Ok(s) = self.engine.sheet_mut(*sheet) {
                            s.cells.remove(&(*r, *c));
                        }
                    }
                    if *target_b == default_borders {
                        self.borders[*sheet].remove(&(*r, *c));
                    } else {
                        self.borders[*sheet].insert((*r, *c), target_b.clone());
                    }
                    Ok(())
                };
                if is_undo {
                    for ch in changes.iter().rev() {
                        apply_one(ch)?;
                    }
                } else {
                    for ch in changes.iter() {
                        apply_one(ch)?;
                    }
                }
                self.active_sheet = if is_undo {
                    (*active_sheet).min(self.engine.sheet_count().saturating_sub(1))
                } else {
                    (*sheet).min(self.engine.sheet_count().saturating_sub(1))
                };
                self.dirty = true;
                Ok(UndoEntry::Styles {
                    sheet: *sheet,
                    active_sheet: if is_undo { prev_active } else { *active_sheet },
                    changes: changes.clone(),
                })
            }
            UndoEntry::ColWidth {
                sheet,
                active_sheet,
                col,
                old_width,
                new_width,
            } => {
                let prev_active = self.active_sheet;
                let s = self.engine.sheet_mut(*sheet)?;
                if is_undo {
                    match old_width {
                        Some(w) => {
                            s.col_widths.insert(*col, *w);
                        }
                        None => {
                            s.col_widths.remove(col);
                        }
                    }
                    self.active_sheet = (*active_sheet).min(self.engine.sheet_count().saturating_sub(1));
                } else {
                    s.col_widths.insert(*col, *new_width);
                    self.active_sheet = (*sheet).min(self.engine.sheet_count().saturating_sub(1));
                }
                self.dirty = true;
                Ok(UndoEntry::ColWidth {
                    sheet: *sheet,
                    active_sheet: if is_undo { prev_active } else { *active_sheet },
                    col: *col,
                    old_width: *old_width,
                    new_width: *new_width,
                })
            }
            UndoEntry::RowHeight {
                sheet,
                active_sheet,
                row,
                old_height,
                new_height,
            } => {
                let prev_active = self.active_sheet;
                let s = self.engine.sheet_mut(*sheet)?;
                if is_undo {
                    match old_height {
                        Some(h) => {
                            s.row_heights.insert(*row, *h);
                        }
                        None => {
                            s.row_heights.remove(row);
                        }
                    }
                    self.active_sheet = (*active_sheet).min(self.engine.sheet_count().saturating_sub(1));
                } else {
                    s.row_heights.insert(*row, *new_height);
                    self.active_sheet = (*sheet).min(self.engine.sheet_count().saturating_sub(1));
                }
                self.dirty = true;
                Ok(UndoEntry::RowHeight {
                    sheet: *sheet,
                    active_sheet: if is_undo { prev_active } else { *active_sheet },
                    row: *row,
                    old_height: *old_height,
                    new_height: *new_height,
                })
            }
        }
    }

    pub fn undo(&mut self) -> Result<WorkbookMeta, GridBackendError> {
        let Some(prev) = self.undo_stack.pop() else {
            return Ok(self.meta());
        };
        let redo_entry = self.apply_delta_entry(&prev, true)?;
        self.redo_stack.push(redo_entry);
        Ok(self.meta())
    }

    pub fn redo(&mut self) -> Result<WorkbookMeta, GridBackendError> {
        let Some(next) = self.redo_stack.pop() else {
            return Ok(self.meta());
        };
        let undo_entry = self.apply_delta_entry(&next, false)?;
        self.undo_stack.push(undo_entry);
        Ok(self.meta())
    }

    pub fn meta(&self) -> WorkbookMeta {
        let mut sheets = Vec::with_capacity(self.engine.sheet_count());
        for idx in 0..self.engine.sheet_count() {
            if let Ok(sheet) = self.engine.sheet(idx) {
                let (freeze_rows, freeze_cols) = match sheet.freeze_panes {
                    Some(fp) => (fp.row, fp.col),
                    None => (0, 0),
                };
                let (used_max_row, used_max_col) = sheet.used_bounds().unwrap_or((0, 0));
                let mut hidden_rows: Vec<u32> = sheet.hidden_rows.iter().copied().collect();
                hidden_rows.sort_unstable();

                sheets.push(SheetMeta {
                    name: sheet.name.clone(),
                    freeze_rows,
                    freeze_cols,
                    col_widths: sheet.col_widths.clone(),
                    row_heights: sheet.row_heights.clone(),
                    merges: sheet
                        .merges
                        .iter()
                        .map(|m| CellRangeDto {
                            start_row: m.start_row,
                            start_col: m.start_col,
                            end_row: m.end_row,
                            end_col: m.end_col,
                        })
                        .collect(),
                    charts: self.charts.get(idx).cloned().unwrap_or_default(),
                    hidden_rows,
                    active_filter: self.active_filter.get(idx).cloned().flatten(),
                    used_max_row,
                    used_max_col,
                });
            }
        }

        WorkbookMeta {
            sheets,
            active_sheet: self
                .active_sheet
                .min(self.engine.sheet_count().saturating_sub(1)),
            dirty: self.dirty,
            file_path: self
                .file_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            can_undo: !self.undo_stack.is_empty(),
            can_redo: !self.redo_stack.is_empty(),
        }
    }

    pub fn set_active_sheet(&mut self, idx: usize) -> Result<WorkbookMeta, GridBackendError> {
        if idx >= self.engine.sheet_count() {
            return Err(GridBackendError::Message(format!(
                "Sayfa dizini geçersiz: {idx}"
            )));
        }
        self.active_sheet = idx;
        Ok(self.meta())
    }

    pub fn get_viewport(
        &self,
        sheet: usize,
        r0: u32,
        r1: u32,
        c0: u32,
        c1: u32,
    ) -> Result<Vec<GridCellDto>, GridBackendError> {
        let clamped_r1 = r1.min(MAX_ROW);
        let clamped_c1 = c1.min(MAX_COL);
        if clamped_r1 < r0 || clamped_c1 < c0 {
            return Ok(Vec::new());
        }
        let raw_cells = self
            .engine
            .get_viewport_sparse(sheet, r0, clamped_r1, c0, clamped_c1)?;
        let border_map = self.borders.get(sheet);
        let default_border = CellBorders::default();

        let mut out = Vec::with_capacity(raw_cells.len());
        let mut seen = HashSet::with_capacity(raw_cells.len());
        for cell in raw_cells {
            seen.insert((cell.row, cell.col));
            let borders = border_map
                .and_then(|m| m.get(&(cell.row, cell.col)))
                .unwrap_or(&default_border);
            let is_error = cell.value.is_error();
            out.push(GridCellDto {
                row: cell.row,
                col: cell.col,
                raw: cell.raw,
                display: cell.display,
                value: cell.value,
                value_type: cell.value_type,
                is_error,
                style: CellStyleDto::from_parts(&cell.style, borders),
            });
        }

        if let Some(bmap) = border_map {
            let default_style = CellStyle::default();
            let mut added_border_cells = false;
            for (&(r, c), borders) in bmap {
                if r >= r0
                    && r <= clamped_r1
                    && c >= c0
                    && c <= clamped_c1
                    && *borders != default_border
                    && !seen.contains(&(r, c))
                {
                    added_border_cells = true;
                    out.push(GridCellDto {
                        row: r,
                        col: c,
                        raw: String::new(),
                        display: String::new(),
                        value: Value::Empty,
                        value_type: ValueType::Empty,
                        is_error: false,
                        style: CellStyleDto::from_parts(&default_style, borders),
                    });
                }
            }
            if added_border_cells {
                out.sort_unstable_by_key(|c| (c.row, c.col));
            }
        }
        Ok(out)
    }

    pub fn set_cell(
        &mut self,
        sheet: usize,
        row: u32,
        col: u32,
        raw: String,
        vp: Option<(u32, u32, u32, u32)>,
    ) -> Result<CellMutationResult, GridBackendError> {
        self.engine.sheet(sheet)?;
        let addr = CellAddr::new(sheet, row, col);
        let old_raw = self.engine.get_raw(addr).to_string();
        self.engine.set_cell_raw(addr, raw.clone())?;
        if old_raw != raw {
            self.push_undo_entry(UndoEntry::Cells {
                sheet,
                active_sheet: self.active_sheet,
                changes: vec![(row, col, old_raw, raw)],
            });
        }

        let (r0, r1, c0, c1) = vp.unwrap_or((
            row.saturating_sub(25),
            row.saturating_add(40).min(MAX_ROW),
            col.saturating_sub(10),
            col.saturating_add(20).min(MAX_COL),
        ));
        let cells = self.get_viewport(sheet, r0, r1, c0, c1)?;
        Ok(CellMutationResult {
            meta: self.meta(),
            cells,
        })
    }

    pub fn set_cells_batch(
        &mut self,
        sheet: usize,
        edits: Vec<CellEdit>,
        vp: Option<(u32, u32, u32, u32)>,
    ) -> Result<CellMutationResult, GridBackendError> {
        self.engine.sheet(sheet)?;
        if edits.is_empty() {
            let (r0, r1, c0, c1) = vp.unwrap_or((0, 40, 0, 20));
            return Ok(CellMutationResult {
                meta: self.meta(),
                cells: self.get_viewport(sheet, r0, r1, c0, c1)?,
            });
        }
        let mut changes = Vec::with_capacity(edits.len());
        for edit in edits {
            let addr = CellAddr::new(sheet, edit.row, edit.col);
            let old_raw = self.engine.get_raw(addr).to_string();
            self.engine.set_cell_raw(addr, edit.raw.clone())?;
            if old_raw != edit.raw {
                changes.push((edit.row, edit.col, old_raw, edit.raw));
            }
        }
        if !changes.is_empty() {
            self.push_undo_entry(UndoEntry::Cells {
                sheet,
                active_sheet: self.active_sheet,
                changes,
            });
        }
        let (r0, r1, c0, c1) = vp.unwrap_or((0, 40, 0, 20));
        let cells = self.get_viewport(sheet, r0, r1, c0, c1)?;
        Ok(CellMutationResult {
            meta: self.meta(),
            cells,
        })
    }

    pub fn set_range_style(
        &mut self,
        sheet: usize,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
        patch: StylePatch,
    ) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        let range = CellRange::new(sheet, start_row, start_col, end_row, end_col);
        if range.len() > 25_000 {
            return Err(GridBackendError::Message(
                "Biçimlendirilecek aralık çok büyük (en fazla 25.000 hücre).".to_string(),
            ));
        }

        if self.borders.len() <= sheet {
            self.borders.resize_with(sheet + 1, HashMap::new);
        }

        let default_borders = CellBorders::default();
        let mut changes = Vec::new();
        for addr in range.iter_cells() {
            let old_st = self.engine.get_style(addr);
            let mut st = old_st.clone();
            if let Some(ref ff) = patch.font_family {
                st.font_family = ff.clone();
            }
            if let Some(fs) = patch.font_size {
                st.font_size = fs.clamp(6.0, 72.0);
            }
            if let Some(b) = patch.bold {
                st.bold = b;
            }
            if let Some(i) = patch.italic {
                st.italic = i;
            }
            if let Some(u) = patch.underline {
                st.underline = u;
            }
            if let Some(ref tc) = patch.text_color {
                st.text_color = tc.clone();
            }
            if let Some(ref fc) = patch.fill_color {
                st.fill_color = fc.clone();
            }
            if let Some(ha) = patch.h_align {
                st.h_align = ha;
            }
            if let Some(va) = patch.v_align {
                st.v_align = va;
            }
            if let Some(wt) = patch.wrap_text {
                st.wrap_text = wt;
            }
            if let Some(ref nf) = patch.number_format {
                st.number_format = nf.clone();
            }

            let old_borders = self.borders[sheet]
                .get(&(addr.row, addr.col))
                .cloned()
                .unwrap_or_else(|| default_borders.clone());
            let new_borders = match patch.borders {
                Some(ref borders) => borders.clone(),
                None => old_borders.clone(),
            };

            if st != old_st || new_borders != old_borders {
                changes.push((
                    addr.row,
                    addr.col,
                    old_st,
                    old_borders,
                    st.clone(),
                    new_borders.clone(),
                ));
                self.engine.set_cell_style(addr, st)?;
                if patch.borders.is_some() {
                    if new_borders == default_borders {
                        self.borders[sheet].remove(&(addr.row, addr.col));
                    } else {
                        self.borders[sheet].insert((addr.row, addr.col), new_borders);
                    }
                }
            }
        }

        if !changes.is_empty() {
            self.push_undo_entry(UndoEntry::Styles {
                sheet,
                active_sheet: self.active_sheet,
                changes,
            });
        }

        Ok(self.meta())
    }

    pub fn merge_cells(
        &mut self,
        sheet: usize,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let range = CellRange::new(sheet, start_row, start_col, end_row, end_col);
        if range.rows() == 1 && range.cols() == 1 {
            return Ok(self.meta());
        }
        self.engine.sheet(sheet)?;
        self.push_undo();

        // Remove overlapping merges first
        let s = self.engine.sheet_mut(sheet)?;
        s.merges.retain(|m| {
            m.end_row < range.start_row
                || m.start_row > range.end_row
                || m.end_col < range.start_col
                || m.start_col > range.end_col
        });
        self.engine.add_merge(range)?;
        Ok(self.meta())
    }

    pub fn unmerge_cells(
        &mut self,
        sheet: usize,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let range = CellRange::new(sheet, start_row, start_col, end_row, end_col);
        self.engine.sheet(sheet)?;
        self.push_undo();
        let s = self.engine.sheet_mut(sheet)?;
        s.merges.retain(|m| {
            m.end_row < range.start_row
                || m.start_row > range.end_row
                || m.end_col < range.start_col
                || m.start_col > range.end_col
        });
        Ok(self.meta())
    }

    pub fn set_freeze_panes(
        &mut self,
        sheet: usize,
        rows: u32,
        cols: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        self.push_undo();
        let fp = if rows == 0 && cols == 0 {
            None
        } else {
            Some(FreezePanes {
                row: rows,
                col: cols,
            })
        };
        self.engine.set_freeze_panes(sheet, fp)?;
        Ok(self.meta())
    }

    pub fn set_col_width(
        &mut self,
        sheet: usize,
        col: u32,
        width: f64,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let clamped = width.clamp(28.0, 600.0);
        let old_width = self.engine.sheet(sheet)?.col_widths.get(&col).copied();
        self.engine.set_col_width(sheet, col, clamped)?;
        if old_width != Some(clamped) {
            self.push_undo_entry(UndoEntry::ColWidth {
                sheet,
                active_sheet: self.active_sheet,
                col,
                old_width,
                new_width: clamped,
            });
        }
        Ok(self.meta())
    }

    pub fn set_row_height(
        &mut self,
        sheet: usize,
        row: u32,
        height: f64,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let clamped = height.clamp(16.0, 400.0);
        let old_height = self.engine.sheet(sheet)?.row_heights.get(&row).copied();
        self.engine.set_row_height(sheet, row, clamped)?;
        if old_height != Some(clamped) {
            self.push_undo_entry(UndoEntry::RowHeight {
                sheet,
                active_sheet: self.active_sheet,
                row,
                old_height,
                new_height: clamped,
            });
        }
        Ok(self.meta())
    }

    pub fn add_sheet(&mut self, name: String) -> Result<WorkbookMeta, GridBackendError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(GridBackendError::Message(
                "Sayfa adı boş olamaz.".to_string(),
            ));
        }
        self.push_undo();
        let idx = self.engine.add_sheet(trimmed)?;
        if let Ok(s) = self.engine.sheet_mut(idx) {
            s.default_col_width = DEFAULT_COL_WIDTH_PX;
            s.default_row_height = DEFAULT_ROW_HEIGHT_PX;
        }
        self.charts.push(Vec::new());
        self.borders.push(HashMap::new());
        self.active_filter.push(None);
        self.active_sheet = idx;
        Ok(self.meta())
    }

    pub fn rename_sheet(
        &mut self,
        idx: usize,
        name: String,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(GridBackendError::Message(
                "Sayfa adı boş olamaz.".to_string(),
            ));
        }
        self.engine.sheet(idx)?;
        self.push_undo();
        self.engine.rename_sheet(idx, trimmed)?;
        Ok(self.meta())
    }

    pub fn delete_sheet(&mut self, idx: usize) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(idx)?;
        if self.engine.sheet_count() <= 1 {
            return Err(GridBackendError::Message(
                "Son kalan sayfa silinemez.".to_string(),
            ));
        }
        self.push_undo();
        self.engine.remove_sheet(idx)?;
        if idx < self.charts.len() {
            self.charts.remove(idx);
        }
        if idx < self.borders.len() {
            self.borders.remove(idx);
        }
        if idx < self.active_filter.len() {
            self.active_filter.remove(idx);
        }
        if self.active_sheet >= self.engine.sheet_count() {
            self.active_sheet = self.engine.sheet_count() - 1;
        }
        Ok(self.meta())
    }

    pub fn insert_rows(
        &mut self,
        sheet: usize,
        at_row: u32,
        count: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        if count == 0 {
            return Ok(self.meta());
        }
        self.engine.sheet(sheet)?;
        self.push_undo();
        self.engine.insert_rows(sheet, at_row, count)?;

        if let Some(bmap) = self.borders.get_mut(sheet) {
            let old_b = std::mem::take(bmap);
            for ((r, c), b) in old_b {
                let new_r = if r >= at_row { r.saturating_add(count) } else { r };
                if new_r <= MAX_ROW {
                    bmap.insert((new_r, c), b);
                }
            }
        }
        Ok(self.meta())
    }

    pub fn delete_rows(
        &mut self,
        sheet: usize,
        at_row: u32,
        count: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        if count == 0 {
            return Ok(self.meta());
        }
        self.engine.sheet(sheet)?;
        self.push_undo();
        self.engine.delete_rows(sheet, at_row, count)?;

        let end_del = at_row.saturating_add(count);
        if let Some(bmap) = self.borders.get_mut(sheet) {
            let old_b = std::mem::take(bmap);
            for ((r, c), b) in old_b {
                if r < at_row {
                    bmap.insert((r, c), b);
                } else if r >= end_del {
                    bmap.insert((r - count, c), b);
                }
            }
        }
        Ok(self.meta())
    }

    pub fn insert_cols(
        &mut self,
        sheet: usize,
        at_col: u32,
        count: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        if count == 0 {
            return Ok(self.meta());
        }
        self.engine.sheet(sheet)?;
        self.push_undo();
        self.engine.insert_cols(sheet, at_col, count)?;

        if let Some(bmap) = self.borders.get_mut(sheet) {
            let old_b = std::mem::take(bmap);
            for ((r, c), b) in old_b {
                let new_c = if c >= at_col { c.saturating_add(count) } else { c };
                if new_c <= MAX_COL {
                    bmap.insert((r, new_c), b);
                }
            }
        }
        Ok(self.meta())
    }

    pub fn delete_cols(
        &mut self,
        sheet: usize,
        at_col: u32,
        count: u32,
    ) -> Result<WorkbookMeta, GridBackendError> {
        if count == 0 {
            return Ok(self.meta());
        }
        self.engine.sheet(sheet)?;
        self.push_undo();
        self.engine.delete_cols(sheet, at_col, count)?;

        let end_del = at_col.saturating_add(count);
        if let Some(bmap) = self.borders.get_mut(sheet) {
            let old_b = std::mem::take(bmap);
            for ((r, c), b) in old_b {
                if c < at_col {
                    bmap.insert((r, c), b);
                } else if c >= end_del {
                    bmap.insert((r, c - count), b);
                }
            }
        }
        Ok(self.meta())
    }

    pub fn find_edge_cell(
        &self,
        sheet: usize,
        row: u32,
        col: u32,
        dr: i32,
        dc: i32,
    ) -> Result<(u32, u32), GridBackendError> {
        Ok(self.engine.find_edge_cell(sheet, row, col, dr, dc)?)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn sort_range(
        &mut self,
        sheet: usize,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
        sort_col: u32,
        ascending: bool,
    ) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        let norm = CellRange::new(sheet, start_row, start_col, end_row, end_col);
        if norm.rows() <= 1 {
            return Ok(self.meta());
        }

        // Heuristic: if first row is text and second row in sort_col is not text (or all row 0 is bold/text headers), treat row 0 as header
        let has_header = {
            let top_val = self
                .engine
                .get_value(CellAddr::new(sheet, norm.start_row, sort_col));
            let next_val = self
                .engine
                .get_value(CellAddr::new(sheet, norm.start_row + 1, sort_col));
            let top_bold = self
                .engine
                .get_style(CellAddr::new(sheet, norm.start_row, sort_col))
                .bold;
            (matches!(top_val, Value::Text(_)) && matches!(next_val, Value::Number(_))) || top_bold
        };

        self.push_undo();
        self.engine
            .sort_range(sheet, norm, sort_col, ascending, has_header)?;
        Ok(self.meta())
    }

    pub fn get_column_unique_values(
        &self,
        sheet: usize,
        col: u32,
    ) -> Result<Vec<String>, GridBackendError> {
        let s = self.engine.sheet(sheet)?;
        let Some((max_row, _)) = s.used_bounds() else {
            return Ok(Vec::new());
        };
        let header_row = self
            .active_filter
            .get(sheet)
            .and_then(|f| f.as_ref().map(|a| a.header_row))
            .unwrap_or(0);
        let mut set = BTreeSet::new();
        for r in (header_row + 1)..=max_row {
            let disp = self.engine.get_display(CellAddr::new(sheet, r, col));
            set.insert(disp);
        }
        Ok(set.into_iter().collect())
    }

    pub fn apply_filter(
        &mut self,
        sheet: usize,
        col: u32,
        allowed_values: Vec<String>,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let s = self.engine.sheet(sheet)?;
        let (max_row, max_col) = s.used_bounds().unwrap_or((0, col));
        self.push_undo();

        if self.active_filter.len() <= sheet {
            self.active_filter.resize(sheet + 1, None);
        }

        let mut filter_state = self.active_filter[sheet].clone().unwrap_or(ActiveFilterState {
            header_row: 0,
            start_col: 0,
            end_col: max_col.max(col),
            end_row: max_row,
            col_filters: HashMap::new(),
        });
        filter_state.end_row = filter_state.end_row.max(max_row);
        filter_state.end_col = filter_state.end_col.max(max_col).max(col);
        filter_state.col_filters.insert(col, allowed_values);

        // Evaluate hidden rows using display strings against every active column filter
        let first_data = filter_state.header_row + 1;
        let end_r = filter_state.end_row;
        let filters_snapshot = filter_state.col_filters.clone();

        let mut hidden = Vec::new();
        for r in first_data..=end_r {
            let matches = filters_snapshot.iter().all(|(&f_col, allowed)| {
                let disp = self.engine.get_display(CellAddr::new(sheet, r, f_col));
                allowed.iter().any(|a| a == &disp)
            });
            if !matches {
                hidden.push(r);
            }
        }

        let sheet_mut = self.engine.sheet_mut(sheet)?;
        sheet_mut.hidden_rows.clear();
        for r in hidden {
            sheet_mut.hidden_rows.insert(r);
        }
        self.active_filter[sheet] = Some(filter_state);
        Ok(self.meta())
    }

    pub fn clear_filter(&mut self, sheet: usize) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        self.push_undo();
        self.engine.clear_auto_filter(sheet)?;
        if let Some(slot) = self.active_filter.get_mut(sheet) {
            *slot = None;
        }
        Ok(self.meta())
    }

    pub fn add_chart(
        &mut self,
        sheet: usize,
        chart_spec: ChartSpec,
    ) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        self.push_undo();
        if self.charts.len() <= sheet {
            self.charts.resize_with(sheet + 1, Vec::new);
        }
        self.charts[sheet].push(chart_spec);
        Ok(self.meta())
    }

    pub fn update_chart(
        &mut self,
        sheet: usize,
        chart_spec: ChartSpec,
    ) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        self.push_undo();
        if let Some(list) = self.charts.get_mut(sheet) {
            if let Some(existing) = list.iter_mut().find(|c| c.id == chart_spec.id) {
                *existing = chart_spec;
            } else {
                list.push(chart_spec);
            }
        }
        Ok(self.meta())
    }

    pub fn delete_chart(
        &mut self,
        sheet: usize,
        chart_id: String,
    ) -> Result<WorkbookMeta, GridBackendError> {
        self.engine.sheet(sheet)?;
        self.push_undo();
        if let Some(list) = self.charts.get_mut(sheet) {
            list.retain(|c| c.id != chart_id);
        }
        Ok(self.meta())
    }

    pub fn get_chart_data(
        &self,
        sheet: usize,
        range_str: &str,
    ) -> Result<ChartDataPayload, GridBackendError> {
        let trimmed = range_str.trim();
        let (target_sheet, a1_part) = if let Some((sh, rest)) = trimmed.split_once('!') {
            let clean_sh = sh.trim().trim_matches('\'');
            let idx = self.engine.sheet_index(clean_sh).unwrap_or(sheet);
            (idx, rest.trim())
        } else {
            (sheet, trimmed)
        };
        self.engine.sheet(target_sheet)?;

        let (start_s, end_s) = a1_part.split_once(':').unwrap_or((a1_part, a1_part));
        let (r0, c0) = CellAddr::parse_a1(start_s).ok_or_else(|| {
            GridBackendError::Message(format!("Geçersiz grafik aralığı: {range_str}"))
        })?;
        let (r1, c1) = CellAddr::parse_a1(end_s).ok_or_else(|| {
            GridBackendError::Message(format!("Geçersiz grafik aralığı: {range_str}"))
        })?;
        let norm = CellRange::new(target_sheet, r0, c0, r1, c1);

        let rows = norm.rows().min(200);
        let cols = norm.cols().min(20);
        let end_r = norm.start_row + rows - 1;
        let end_c = norm.start_col + cols - 1;

        let mut categories = Vec::new();
        let mut series = Vec::new();

        if cols == 1 {
            let has_header = rows >= 2
                && matches!(
                    self.engine
                        .get_value(CellAddr::new(target_sheet, norm.start_row, norm.start_col)),
                    Value::Text(_)
                );
            let data_start = if has_header {
                norm.start_row + 1
            } else {
                norm.start_row
            };
            let title = if has_header {
                self.engine
                    .get_display(CellAddr::new(target_sheet, norm.start_row, norm.start_col))
            } else {
                col_to_letters(norm.start_col)
            };
            let mut vals = Vec::new();
            for r in data_start..=end_r {
                categories.push(format!("{}", r + 1));
                vals.push(self.cell_as_f64(target_sheet, r, norm.start_col));
            }
            series.push(ChartSeries {
                name: title,
                values: vals,
            });
        } else {
            // Multiple columns: check if first row is header
            let first_row_has_text = (norm.start_col + 1..=end_c).any(|c| {
                matches!(
                    self.engine
                        .get_value(CellAddr::new(target_sheet, norm.start_row, c)),
                    Value::Text(_)
                )
            });
            let data_start = if first_row_has_text && rows >= 2 {
                norm.start_row + 1
            } else {
                norm.start_row
            };

            for r in data_start..=end_r {
                let label = self
                    .engine
                    .get_display(CellAddr::new(target_sheet, r, norm.start_col));
                categories.push(if label.is_empty() {
                    format!("{}", r + 1)
                } else {
                    label
                });
            }

            for (idx, c) in (norm.start_col + 1..=end_c).enumerate() {
                let name = if first_row_has_text && rows >= 2 {
                    let h = self
                        .engine
                        .get_display(CellAddr::new(target_sheet, norm.start_row, c));
                    if h.is_empty() {
                        format!("Seri {}", idx + 1)
                    } else {
                        h
                    }
                } else {
                    format!("Seri {}", idx + 1)
                };
                let mut vals = Vec::with_capacity((end_r - data_start + 1) as usize);
                for r in data_start..=end_r {
                    vals.push(self.cell_as_f64(target_sheet, r, c));
                }
                series.push(ChartSeries { name, values: vals });
            }
        }

        Ok(ChartDataPayload {
            range: range_str.to_string(),
            categories,
            series,
        })
    }

    fn cell_as_f64(&self, sheet: usize, row: u32, col: u32) -> f64 {
        match self.engine.get_value(CellAddr::new(sheet, row, col)) {
            Value::Number(n) if n.is_finite() => n,
            Value::Bool(true) => 1.0,
            Value::Bool(false) => 0.0,
            Value::Text(s) => s.trim().replace(',', ".").parse::<f64>().unwrap_or(0.0),
            _ => 0.0,
        }
    }

    pub fn get_selection_stats(
        &self,
        sheet: usize,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<SelectionStats, GridBackendError> {
        let sheet_data = self.engine.sheet(sheet)?;
        let norm = CellRange::new(sheet, start_row, start_col, end_row, end_col);
        let mut stats = SelectionStats::default();

        for (&(r, c), cell) in &sheet_data.cells {
            if r < norm.start_row || r > norm.end_row || c < norm.start_col || c > norm.end_col {
                continue;
            }
            if !cell.value.is_empty() || !cell.raw.is_empty() {
                stats.count += 1;
            }
            if let Value::Number(n) = cell.value {
                if n.is_finite() {
                    stats.numeric_count += 1;
                    stats.sum += n;
                    stats.min = Some(stats.min.map_or(n, |m| m.min(n)));
                    stats.max = Some(stats.max.map_or(n, |m| m.max(n)));
                }
            }
        }

        if stats.numeric_count > 0 {
            stats.average = Some(stats.sum / stats.numeric_count as f64);
        }
        Ok(stats)
    }

    pub fn to_ooxml_workbook(&self) -> Workbook {
        let mut sheets = Vec::with_capacity(self.engine.sheet_count());
        for idx in 0..self.engine.sheet_count() {
            if let Ok(s) = self.engine.sheet(idx) {
                let border_map = self.borders.get(idx);
                let mut cells: Vec<CellRecord> = s
                    .cells
                    .iter()
                    .map(|(&(row, col), data)| {
                        let borders = border_map
                            .and_then(|m| m.get(&(row, col)))
                            .cloned()
                            .unwrap_or_default();
                        CellRecord {
                            row,
                            col,
                            raw: data.raw.clone(),
                            style: formula_style_to_ooxml(&data.style, &borders),
                        }
                    })
                    .collect();

                // Include cells that only have borders
                if let Some(bmap) = border_map {
                    for (&(row, col), borders) in bmap {
                        if !s.cells.contains_key(&(row, col)) && *borders != CellBorders::default() {
                            cells.push(CellRecord {
                                row,
                                col,
                                raw: String::new(),
                                style: formula_style_to_ooxml(&CellStyle::default(), borders),
                            });
                        }
                    }
                }
                cells.sort_by_key(|c| (c.row, c.col));

                let (freeze_rows, freeze_cols) = match s.freeze_panes {
                    Some(fp) => (fp.row, fp.col),
                    None => (0, 0),
                };

                sheets.push(SheetData {
                    name: s.name.clone(),
                    cells,
                    merges: s
                        .merges
                        .iter()
                        .map(|m| veltro_ooxml::CellRange {
                            start_row: m.start_row,
                            start_col: m.start_col,
                            end_row: m.end_row,
                            end_col: m.end_col,
                        })
                        .collect(),
                    col_widths: s.col_widths.clone(),
                    row_heights: s.row_heights.clone(),
                    freeze_rows,
                    freeze_cols,
                    charts: self.charts.get(idx).cloned().unwrap_or_default(),
                });
            }
        }

        Workbook {
            sheets,
            active_sheet: self.active_sheet,
        }
    }

    pub fn load_from_ooxml_workbook(
        &mut self,
        wb: Workbook,
        file_path: Option<PathBuf>,
    ) -> Result<WorkbookMeta, GridBackendError> {
        let mut engine = if let Some(first) = wb.sheets.first() {
            let name = if first.name.trim().is_empty() {
                "Sayfa1".to_string()
            } else {
                first.name.clone()
            };
            SpreadsheetEngine::with_sheet_name(name)
        } else {
            SpreadsheetEngine::with_sheet_name("Sayfa1")
        };

        for (idx, sheet_data) in wb.sheets.iter().enumerate() {
            if idx > 0 {
                let name = if sheet_data.name.trim().is_empty() {
                    format!("Sayfa{}", idx + 1)
                } else {
                    sheet_data.name.clone()
                };
                engine.add_sheet(name)?;
            }
        }

        let mut charts = Vec::with_capacity(engine.sheet_count());
        let mut borders = Vec::with_capacity(engine.sheet_count());
        let mut active_filter = Vec::with_capacity(engine.sheet_count());

        for (idx, sheet_data) in wb.sheets.iter().enumerate() {
            let mut sheet_borders = HashMap::new();
            if let Ok(s) = engine.sheet_mut(idx) {
                s.default_col_width = DEFAULT_COL_WIDTH_PX;
                s.default_row_height = DEFAULT_ROW_HEIGHT_PX;
                for (&c, &w) in &sheet_data.col_widths {
                    let px = if w <= 45.0 {
                        (w * 7.5).clamp(48.0, 480.0)
                    } else {
                        w.clamp(36.0, 600.0)
                    };
                    s.col_widths.insert(c, px);
                }
                for (&r, &h) in &sheet_data.row_heights {
                    s.row_heights.insert(r, h.clamp(16.0, 400.0));
                }
                if sheet_data.freeze_rows > 0 || sheet_data.freeze_cols > 0 {
                    s.freeze_panes = Some(FreezePanes {
                        row: sheet_data.freeze_rows,
                        col: sheet_data.freeze_cols,
                    });
                }
            }

            for cell in &sheet_data.cells {
                let addr = CellAddr::new(idx, cell.row, cell.col);
                if !cell.raw.is_empty() {
                    engine.set_cell_raw(addr, cell.raw.clone())?;
                }
                let (f_style, cell_borders) = ooxml_style_to_formula(&cell.style);
                if f_style != CellStyle::default() {
                    engine.set_cell_style(addr, f_style)?;
                }
                if cell_borders != CellBorders::default() {
                    sheet_borders.insert((cell.row, cell.col), cell_borders);
                }
            }

            for m in &sheet_data.merges {
                engine.add_merge(CellRange::new(
                    idx,
                    m.start_row,
                    m.start_col,
                    m.end_row,
                    m.end_col,
                ))?;
            }

            charts.push(sheet_data.charts.clone());
            borders.push(sheet_borders);
            active_filter.push(None);
        }

        if charts.is_empty() {
            charts.push(Vec::new());
            borders.push(HashMap::new());
            active_filter.push(None);
        }

        engine.recalculate_all();

        self.engine = engine;
        self.charts = charts;
        self.borders = borders;
        self.active_filter = active_filter;
        self.active_sheet = wb.active_sheet.min(self.engine.sheet_count().saturating_sub(1));
        self.file_path = file_path;
        self.dirty = false;
        self.undo_stack.clear();
        self.redo_stack.clear();
        Ok(self.meta())
    }

    pub fn evaluated_display_map(&self) -> HashMap<(usize, u32, u32), String> {
        let mut map = HashMap::new();
        for s_idx in 0..self.engine.sheet_count() {
            if let Ok(sheet) = self.engine.sheet(s_idx) {
                for &(r, c) in sheet.cells.keys() {
                    let disp = self.engine.get_display(CellAddr::new(s_idx, r, c));
                    if !disp.is_empty() {
                        map.insert((s_idx, r, c), disp);
                    }
                }
            }
        }
        map
    }
}

/// Inspects CLI args for `.xlsx` or `.csv` file path.
pub fn extract_initial_grid_arg<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().skip(1).find_map(|raw| {
        let trimmed = raw.as_ref().trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            return None;
        }
        let path = Path::new(trimmed);
        let is_supported = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                ext.eq_ignore_ascii_case("xlsx") || ext.eq_ignore_ascii_case("csv")
            });
        if is_supported {
            Some(trimmed.to_string())
        } else {
            None
        }
    })
}

pub fn open_xlsx_with_paths(
    session: &mut GridSession,
    paths: &VeltroPaths,
    file_path: &Path,
) -> Result<WorkbookMeta, GridBackendError> {
    let wb = read_xlsx(file_path)?;
    let meta = session.load_from_ooxml_workbook(wb, Some(file_path.to_path_buf()))?;
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Grid, file_path, None);
    store.save_to_paths(paths)?;
    Ok(meta)
}

pub fn save_xlsx_with_paths(
    session: &mut GridSession,
    paths: &VeltroPaths,
    file_path: &Path,
) -> Result<WorkbookMeta, GridBackendError> {
    let wb = session.to_ooxml_workbook();
    let bytes = write_xlsx_bytes(&wb)?;
    AtomicWriter::write_bytes(file_path, &bytes)?;
    session.file_path = Some(file_path.to_path_buf());
    session.dirty = false;

    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Grid, file_path, None);
    store.save_to_paths(paths)?;
    Ok(session.meta())
}

pub fn import_csv_with_paths(
    session: &mut GridSession,
    paths: &VeltroPaths,
    file_path: &Path,
) -> Result<WorkbookMeta, GridBackendError> {
    let content = fs::read_to_string(file_path)?;
    let (_, rows) = parse_csv(&content, None)?;

    let sheet_name = file_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("CSV")
        .to_string();

    let mut engine = SpreadsheetEngine::with_sheet_name(&sheet_name);
    if let Ok(s) = engine.sheet_mut(0) {
        s.default_col_width = DEFAULT_COL_WIDTH_PX;
        s.default_row_height = DEFAULT_ROW_HEIGHT_PX;
    }

    for (r_idx, row) in rows.into_iter().enumerate() {
        for (c_idx, raw) in row.into_iter().enumerate() {
            if !raw.is_empty() {
                engine.set_cell_raw(CellAddr::new(0, r_idx as u32, c_idx as u32), raw)?;
            }
        }
    }

    session.engine = engine;
    session.charts = vec![Vec::new()];
    session.borders = vec![HashMap::new()];
    session.active_filter = vec![None];
    session.active_sheet = 0;
    session.file_path = Some(file_path.to_path_buf());
    session.dirty = false;
    session.undo_stack.clear();
    session.redo_stack.clear();

    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Grid, file_path, None);
    store.save_to_paths(paths)?;
    Ok(session.meta())
}

pub fn export_csv_to_path(
    session: &GridSession,
    file_path: &Path,
    sheet_idx: Option<usize>,
) -> Result<(), GridBackendError> {
    let target = sheet_idx.unwrap_or(session.active_sheet);
    let csv_text = session.engine.export_csv(
        target,
        &CsvOptions {
            delimiter: None,
            write_delimiter: ',',
            write_bom: true,
            export_evaluated: true,
        },
    )?;
    AtomicWriter::write_bytes(file_path, csv_text.as_bytes())?;
    Ok(())
}

pub fn export_pdf_to_path(
    session: &GridSession,
    file_path: &Path,
) -> Result<(), GridBackendError> {
    let wb = session.to_ooxml_workbook();
    let eval_map = session.evaluated_display_map();
    export_workbook_pdf(&wb, &eval_map, file_path)?;
    Ok(())
}

pub fn get_recent_files_with_paths(
    paths: &VeltroPaths,
) -> Result<Vec<RecentFileEntry>, GridBackendError> {
    let store = RecentFilesStore::load_from_paths(paths)?;
    Ok(store.list(AppId::Grid).to_vec())
}

pub fn remove_recent_file_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
) -> Result<Vec<RecentFileEntry>, GridBackendError> {
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    if store.remove(AppId::Grid, file_path) {
        store.save_to_paths(paths)?;
    }
    Ok(store.list(AppId::Grid).to_vec())
}

pub fn get_settings_with_paths(paths: &VeltroPaths) -> Result<AppSettings, GridBackendError> {
    Ok(AppSettings::load_from_paths(paths)?)
}

pub fn save_settings_with_paths(
    paths: &VeltroPaths,
    settings: &AppSettings,
) -> Result<(), GridBackendError> {
    settings.save_to_paths(paths)?;
    Ok(())
}

pub fn save_recovery_with_paths(
    session: &GridSession,
    paths: &VeltroPaths,
    doc_id: &str,
    title: &str,
) -> Result<(), GridBackendError> {
    let wb = session.to_ooxml_workbook();
    let payload = serde_json::to_value(&wb)?;
    let orig = session
        .file_path
        .as_ref()
        .map(|p| p.to_string_lossy().into_owned());
    let snapshot = RecoverySnapshot::new(AppId::Grid, doc_id, orig, title, payload);
    let manager = RecoveryManager::from_paths(paths);
    manager.save(&snapshot)?;
    Ok(())
}

pub fn check_recovery_with_paths(
    paths: &VeltroPaths,
) -> Result<Vec<RecoverySnapshot>, GridBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    Ok(manager.list(AppId::Grid)?)
}

pub fn clear_recovery_with_paths(
    paths: &VeltroPaths,
    doc_id: &str,
) -> Result<(), GridBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    if doc_id == "*" {
        manager.clear(AppId::Grid)?;
    } else {
        manager.remove(AppId::Grid, doc_id)?;
    }
    Ok(())
}

pub fn restore_recovery_with_paths(
    session: &mut GridSession,
    paths: &VeltroPaths,
    doc_id: &str,
) -> Result<WorkbookMeta, GridBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    let snapshot = manager.load(AppId::Grid, doc_id)?.ok_or_else(|| {
        GridBackendError::Message(format!("Kurtarma kaydı bulunamadı: {doc_id}"))
    })?;
    let wb: Workbook = serde_json::from_value(snapshot.payload)?;
    let orig = snapshot.original_path.map(PathBuf::from);
    let mut meta = session.load_from_ooxml_workbook(wb, orig)?;
    session.dirty = true;
    meta.dirty = true;
    Ok(meta)
}

#[allow(dead_code)]
fn _keep_imports_used() {
    let _ = (parse_literal, write_csv);
}
