//! AST and token types for Excel-compatible formulas.

use crate::types::{col_to_letters, FormulaError};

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
