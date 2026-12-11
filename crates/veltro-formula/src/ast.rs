//! AST and token types for Excel-compatible formulas.

use crate::types::{col_to_letters, FormulaError, MAX_COL, MAX_ROW};

/// Structural row/column insertion or deletion operation for formula reference shifting.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum StructuralOp {
    InsertRows { at: u32, count: u32 },
    DeleteRows { at: u32, count: u32 },
    InsertCols { at: u32, count: u32 },
    DeleteCols { at: u32, count: u32 },
}

fn shift_axis_point(val: u32, at: u32, count: u32, is_insert: bool, max_val: u32) -> Option<u32> {
    if is_insert {
        if val >= at {
            let next = val.saturating_add(count);
            if next > max_val {
                None
            } else {
                Some(next)
            }
        } else {
            Some(val)
        }
    } else {
        let end_del = at.saturating_add(count);
        if val < at {
            Some(val)
        } else if val < end_del {
            None
        } else {
            Some(val - count)
        }
    }
}

fn shift_axis_range(
    lo: u32,
    hi: u32,
    at: u32,
    count: u32,
    is_insert: bool,
    max_val: u32,
) -> Option<(u32, u32)> {
    if is_insert {
        if hi < at {
            Some((lo, hi))
        } else if lo >= at {
            let next_lo = lo.saturating_add(count);
            if next_lo > max_val {
                None
            } else {
                Some((next_lo, hi.saturating_add(count).min(max_val)))
            }
        } else {
            Some((lo, hi.saturating_add(count).min(max_val)))
        }
    } else {
        let end_del = at.saturating_add(count);
        if hi < at {
            Some((lo, hi))
        } else if lo >= at && hi < end_del {
            None
        } else if lo >= end_del {
            Some((lo - count, hi - count))
        } else if lo < at && hi >= end_del {
            Some((lo, hi - count))
        } else if lo < at {
            // hi is inside at..end_del
            Some((lo, at.saturating_sub(1)))
        } else {
            // lo is inside at..end_del, hi >= end_del
            Some((at, hi - count))
        }
    }
}

/// Binary operators ordered by precedence.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
    Pow,
    Concat,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}

/// Unary prefix operators.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum UnaryOp {
    Plus,
    Minus,
}

/// A parsed cell reference, optionally qualified by a sheet name and `$` anchors.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CellRef {
    pub sheet: Option<String>,
    pub row: u32,
    pub col: u32,
    pub abs_row: bool,
    pub abs_col: bool,
}

impl CellRef {
    /// Shifts non-absolute row/col coordinates by `(d_row, d_col)`.
    pub fn shift(&self, d_row: i64, d_col: i64) -> Self {
        let new_row = if self.abs_row {
            self.row
        } else {
            (self.row as i64 + d_row).max(0) as u32
        };
        let new_col = if self.abs_col {
            self.col
        } else {
            (self.col as i64 + d_col).max(0) as u32
        };
        Self {
            sheet: self.sheet.clone(),
            row: new_row,
            col: new_col,
            abs_row: self.abs_row,
            abs_col: self.abs_col,
        }
    }

    /// Formats back to Excel reference notation (preserving `$` anchors and sheet qualifier).
    pub fn to_formula_string(&self) -> String {
        let mut s = String::new();
        if let Some(sheet) = &self.sheet {
            s.push_str(&format_sheet_prefix(sheet));
            s.push('!');
        }
        if self.abs_col {
            s.push('$');
        }
        s.push_str(&col_to_letters(self.col));
        if self.abs_row {
            s.push('$');
        }
        s.push_str(&(self.row + 1).to_string());
        s
    }
}

/// A parsed rectangular cell range (`Sheet2!A1:B10`).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RangeRef {
    pub sheet: Option<String>,
    pub start: CellRef,
    pub end: CellRef,
}

impl RangeRef {
    pub fn shift(&self, d_row: i64, d_col: i64) -> Self {
        Self {
            sheet: self.sheet.clone(),
            start: self.start.shift(d_row, d_col),
            end: self.end.shift(d_row, d_col),
        }
    }

    pub fn to_formula_string(&self) -> String {
        let mut s = String::new();
        if let Some(sheet) = &self.sheet {
            s.push_str(&format_sheet_prefix(sheet));
            s.push('!');
        }
        let start_no_sheet = CellRef {
            sheet: None,
            ..self.start.clone()
        };
        let end_no_sheet = CellRef {
            sheet: None,
            ..self.end.clone()
        };
        s.push_str(&start_no_sheet.to_formula_string());
        s.push(':');
        s.push_str(&end_no_sheet.to_formula_string());
        s
    }
}

fn format_sheet_prefix(sheet: &str) -> String {
    let simple = !sheet.is_empty()
        && sheet
            .chars()
            .all(|c| c.is_alphanumeric() || c == '_');
    if simple {
        sheet.to_string()
    } else {
        format!("'{}'", sheet.replace('\'', "''"))
    }
}

/// Formula expression AST.
#[derive(Clone, Debug, PartialEq)]
pub enum Expr {
    Empty,
    Number(f64),
    Text(String),
    Bool(bool),
    Error(FormulaError),
    Cell(CellRef),
    Range(RangeRef),
    Unary {
        op: UnaryOp,
        expr: Box<Expr>,
    },
    Percent(Box<Expr>),
    Binary {
        op: BinOp,
        left: Box<Expr>,
        right: Box<Expr>,
    },
    Call {
        name: String,
        args: Vec<Expr>,
    },
}

impl Expr {
    /// Shifts all relative cell/range references in this AST by `(d_row, d_col)`.
    pub fn shift_relative(&self, d_row: i64, d_col: i64) -> Self {
        match self {
            Expr::Cell(c) => Expr::Cell(c.shift(d_row, d_col)),
            Expr::Range(r) => Expr::Range(r.shift(d_row, d_col)),
            Expr::Unary { op, expr } => Expr::Unary {
                op: *op,
                expr: Box::new(expr.shift_relative(d_row, d_col)),
            },
            Expr::Percent(inner) => Expr::Percent(Box::new(inner.shift_relative(d_row, d_col))),
            Expr::Binary { op, left, right } => Expr::Binary {
                op: *op,
                left: Box::new(left.shift_relative(d_row, d_col)),
                right: Box::new(right.shift_relative(d_row, d_col)),
            },
            Expr::Call { name, args } => Expr::Call {
                name: name.clone(),
                args: args.iter().map(|a| a.shift_relative(d_row, d_col)).collect(),
            },
            other => other.clone(),
        }
    }

    /// Shifts all references targeting `target_sheet` (including `$` anchors) for structural row/col mutations.
    pub fn shift_structural<F>(
        &self,
        op: StructuralOp,
        formula_sheet: usize,
        target_sheet: usize,
        resolve_sheet: &F,
    ) -> Self
    where
        F: Fn(&str) -> Option<usize>,
    {
        let targets_sheet = |sheet_opt: &Option<String>| -> bool {
            match sheet_opt {
                None => formula_sheet == target_sheet,
                Some(name) => resolve_sheet(name) == Some(target_sheet),
            }
        };

        match self {
            Expr::Cell(c) => {
                if !targets_sheet(&c.sheet) {
                    return self.clone();
                }
                let mut next = c.clone();
                match op {
                    StructuralOp::InsertRows { at, count } => {
                        match shift_axis_point(c.row, at, count, true, MAX_ROW) {
                            Some(r) => next.row = r,
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                    StructuralOp::DeleteRows { at, count } => {
                        match shift_axis_point(c.row, at, count, false, MAX_ROW) {
                            Some(r) => next.row = r,
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                    StructuralOp::InsertCols { at, count } => {
                        match shift_axis_point(c.col, at, count, true, MAX_COL) {
                            Some(col) => next.col = col,
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                    StructuralOp::DeleteCols { at, count } => {
                        match shift_axis_point(c.col, at, count, false, MAX_COL) {
                            Some(col) => next.col = col,
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                }
                Expr::Cell(next)
            }
            Expr::Range(r) => {
                if !targets_sheet(&r.sheet) {
                    return self.clone();
                }
                let mut next = r.clone();
                let r_min = r.start.row.min(r.end.row);
                let r_max = r.start.row.max(r.end.row);
                let c_min = r.start.col.min(r.end.col);
                let c_max = r.start.col.max(r.end.col);
                match op {
                    StructuralOp::InsertRows { at, count } => {
                        match shift_axis_range(r_min, r_max, at, count, true, MAX_ROW) {
                            Some((n0, n1)) => {
                                next.start.row = n0;
                                next.end.row = n1;
                            }
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                    StructuralOp::DeleteRows { at, count } => {
                        match shift_axis_range(r_min, r_max, at, count, false, MAX_ROW) {
                            Some((n0, n1)) => {
                                next.start.row = n0;
                                next.end.row = n1;
                            }
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                    StructuralOp::InsertCols { at, count } => {
                        match shift_axis_range(c_min, c_max, at, count, true, MAX_COL) {
                            Some((n0, n1)) => {
                                next.start.col = n0;
                                next.end.col = n1;
                            }
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                    StructuralOp::DeleteCols { at, count } => {
                        match shift_axis_range(c_min, c_max, at, count, false, MAX_COL) {
                            Some((n0, n1)) => {
                                next.start.col = n0;
                                next.end.col = n1;
                            }
                            None => return Expr::Error(FormulaError::Ref),
                        }
                    }
                }
                Expr::Range(next)
            }
            Expr::Unary { op: uop, expr } => Expr::Unary {
                op: *uop,
                expr: Box::new(expr.shift_structural(op, formula_sheet, target_sheet, resolve_sheet)),
            },
            Expr::Percent(inner) => Expr::Percent(Box::new(inner.shift_structural(
                op,
                formula_sheet,
                target_sheet,
                resolve_sheet,
            ))),
            Expr::Binary {
                op: bop,
                left,
                right,
            } => Expr::Binary {
                op: *bop,
                left: Box::new(left.shift_structural(op, formula_sheet, target_sheet, resolve_sheet)),
                right: Box::new(right.shift_structural(op, formula_sheet, target_sheet, resolve_sheet)),
            },
            Expr::Call { name, args } => Expr::Call {
                name: name.clone(),
                args: args
                    .iter()
                    .map(|a| a.shift_structural(op, formula_sheet, target_sheet, resolve_sheet))
                    .collect(),
            },
            other => other.clone(),
        }
    }

    /// Serializes the AST back into a formula string (with leading `=`).
    pub fn to_formula_string(&self) -> String {
        format!("={}", self.to_inner_string())
    }

    fn to_inner_string(&self) -> String {
        match self {
            Expr::Empty => String::new(),
            Expr::Number(n) => crate::types::format_general_number(*n),
            Expr::Text(t) => format!("\"{}\"", t.replace('"', "\"\"")),
            Expr::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
            Expr::Error(e) => e.as_str().to_string(),
            Expr::Cell(c) => c.to_formula_string(),
            Expr::Range(r) => r.to_formula_string(),
            Expr::Unary { op, expr } => {
                let p = match op {
                    UnaryOp::Plus => "+",
                    UnaryOp::Minus => "-",
                };
                format!("{}{}", p, expr.to_inner_string())
            }
            Expr::Percent(inner) => format!("{}%", inner.to_inner_string()),
            Expr::Binary { op, left, right } => {
                let sym = match op {
                    BinOp::Add => "+",
                    BinOp::Sub => "-",
                    BinOp::Mul => "*",
                    BinOp::Div => "/",
                    BinOp::Pow => "^",
                    BinOp::Concat => "&",
                    BinOp::Eq => "=",
                    BinOp::Ne => "<>",
                    BinOp::Lt => "<",
                    BinOp::Le => "<=",
                    BinOp::Gt => ">",
                    BinOp::Ge => ">=",
                };
                format!("({}{}{})", left.to_inner_string(), sym, right.to_inner_string())
            }
            Expr::Call { name, args } => {
                let joined = args
                    .iter()
                    .map(|a| a.to_inner_string())
                    .collect::<Vec<_>>()
                    .join(",");
                format!("{}({})", name, joined)
            }
        }
    }
}
