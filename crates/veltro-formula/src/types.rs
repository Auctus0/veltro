//! Core value, address, range, and error types for `veltro-formula`.

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fmt;
use thiserror::Error;

/// Maximum Excel-compatible column index (XFD = 16383, 0-based).
pub const MAX_COL: u32 = 16_383;
/// Maximum Excel-compatible row index (1,048,576 rows -> 1048575, 0-based).
pub const MAX_ROW: u32 = 1_048_575;

/// Zero-based cell address within a workbook.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash, Ord, PartialOrd, Serialize, Deserialize)]
pub struct CellAddr {
    pub sheet: usize,
    pub row: u32,
    pub col: u32,
}

impl CellAddr {
    /// Creates a new zero-based cell address.
    pub const fn new(sheet: usize, row: u32, col: u32) -> Self {
        Self { sheet, row, col }
    }

    /// Formats the `(row, col)` portion in A1 notation (e.g., `(0, 0)` -> `"A1"`).
    pub fn to_a1(&self) -> String {
        format!("{}{}", col_to_letters(self.col), self.row + 1)
    }

    /// Parses an A1 reference string (ignoring `$` anchors) into `(row, col)` (0-based).
    pub fn parse_a1(s: &str) -> Option<(u32, u32)> {
        let s = s.trim();
        let bytes = s.as_bytes();
        let mut idx = 0;

        if bytes.get(idx) == Some(&b'$') {
            idx += 1;
        }
        let col_start = idx;
        while idx < bytes.len() && bytes[idx].is_ascii_alphabetic() {
            idx += 1;
        }
        if idx == col_start {
            return None;
        }
        let col_str = &s[col_start..idx];

        if bytes.get(idx) == Some(&b'$') {
            idx += 1;
        }
        let row_start = idx;
        while idx < bytes.len() && bytes[idx].is_ascii_digit() {
            idx += 1;
        }
        if idx == row_start || idx != bytes.len() {
            return None;
        }
        let row_1based: u32 = s[row_start..idx].parse().ok()?;
        if row_1based == 0 {
            return None;
        }
        let col = letters_to_col(col_str)?;
        let row = row_1based - 1;
        if row > MAX_ROW || col > MAX_COL {
            return None;
        }
        Some((row, col))
    }
}

/// Converts a 0-based column index to Excel column letters (`0 -> "A"`, `25 -> "Z"`, `26 -> "AA"`).
pub fn col_to_letters(mut col: u32) -> String {
    let mut buf = Vec::new();
    loop {
        let rem = (col % 26) as u8;
        buf.push(b'A' + rem);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    buf.reverse();
    String::from_utf8(buf).unwrap_or_default()
}

/// Converts Excel column letters (case-insensitive) to a 0-based column index.
pub fn letters_to_col(letters: &str) -> Option<u32> {
    if letters.is_empty() || letters.len() > 3 {
        return None;
    }
    let mut col: u32 = 0;
    for b in letters.bytes() {
        if !b.is_ascii_alphabetic() {
            return None;
        }
        let digit = (b.to_ascii_uppercase() - b'A') as u32 + 1;
        col = col.checked_mul(26)?.checked_add(digit)?;
    }
    let zero_based = col.checked_sub(1)?;
    if zero_based > MAX_COL {
        return None;
    }
    Some(zero_based)
}

/// Zero-based inclusive rectangular cell range on a single sheet.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct CellRange {
    pub sheet: usize,
    pub start_row: u32,
    pub start_col: u32,
    pub end_row: u32,
    pub end_col: u32,
}

impl CellRange {
    /// Creates a normalized range where `start_* <= end_*`.
    pub fn new(sheet: usize, r0: u32, c0: u32, r1: u32, c1: u32) -> Self {
        Self {
            sheet,
            start_row: r0.min(r1),
            start_col: c0.min(c1),
            end_row: r0.max(r1),
            end_col: c0.max(c1),
        }
    }

    /// Returns true if the given address lies inside this range.
    pub fn contains(&self, addr: CellAddr) -> bool {
        addr.sheet == self.sheet
            && addr.row >= self.start_row
            && addr.row <= self.end_row
            && addr.col >= self.start_col
            && addr.col <= self.end_col
    }

    /// Number of rows in the range.
    pub fn rows(&self) -> u32 {
        self.end_row - self.start_row + 1
    }

    /// Number of columns in the range.
    pub fn cols(&self) -> u32 {
        self.end_col - self.start_col + 1
    }

    /// Total cell count in the range.
    pub fn len(&self) -> u64 {
        (self.rows() as u64) * (self.cols() as u64)
    }

    /// Always false for valid ranges (ranges are inclusive).
    pub fn is_empty(&self) -> bool {
        false
    }

    /// Iterates cells in row-major order.
    pub fn iter_cells(&self) -> impl Iterator<Item = CellAddr> + '_ {
        (self.start_row..=self.end_row).flat_map(move |r| {
            (self.start_col..=self.end_col).map(move |c| CellAddr::new(self.sheet, r, c))
        })
    }
}

/// Standard Excel formula evaluation errors.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum FormulaError {
    Div0,
    Value,
    Ref,
    Name,
    Na,
    Num,
    Cycle,
}

impl FormulaError {
    /// Canonical Excel error string.
    pub const fn as_str(&self) -> &'static str {
        match self {
            FormulaError::Div0 => "#DIV/0!",
            FormulaError::Value => "#VALUE!",
            FormulaError::Ref => "#REF!",
            FormulaError::Name => "#NAME?",
            FormulaError::Na => "#N/A",
            FormulaError::Num => "#NUM!",
            FormulaError::Cycle => "#CYCLE!",
        }
    }

    /// Parses a canonical error literal (case-insensitive).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_uppercase().as_str() {
            "#DIV/0!" => Some(FormulaError::Div0),
            "#VALUE!" => Some(FormulaError::Value),
            "#REF!" => Some(FormulaError::Ref),
            "#NAME?" => Some(FormulaError::Name),
            "#N/A" => Some(FormulaError::Na),
            "#NUM!" => Some(FormulaError::Num),
            "#CYCLE!" => Some(FormulaError::Cycle),
            _ => None,
        }
    }
}

impl fmt::Display for FormulaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Discriminant type tag for evaluated cell values.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum ValueType {
    Empty,
    Number,
    Text,
    Bool,
    Error,
}

/// Evaluated cell value.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Value {
    #[default]
    Empty,
    Number(f64),
    Text(String),
    Bool(bool),
    Error(FormulaError),
}

impl Value {
    /// Returns the discriminant `ValueType`.
    pub fn value_type(&self) -> ValueType {
        match self {
            Value::Empty => ValueType::Empty,
            Value::Number(_) => ValueType::Number,
            Value::Text(_) => ValueType::Text,
            Value::Bool(_) => ValueType::Bool,
            Value::Error(_) => ValueType::Error,
        }
    }

    pub fn is_empty(&self) -> bool {
        matches!(self, Value::Empty)
    }

    pub fn is_error(&self) -> bool {
        matches!(self, Value::Error(_))
    }

    pub fn as_error(&self) -> Option<FormulaError> {
        match self {
            Value::Error(e) => Some(*e),
            _ => None,
        }
    }

    /// Coerces a scalar value to `f64` following Excel arithmetic rules.
    pub fn coerce_number(&self) -> Result<f64, FormulaError> {
        match self {
            Value::Empty => Ok(0.0),
            Value::Number(n) => {
                if n.is_finite() {
                    Ok(*n)
                } else {
                    Err(FormulaError::Num)
                }
            }
            Value::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
            Value::Text(s) => {
                let trimmed = s.trim();
                if trimmed.is_empty() {
                    return Err(FormulaError::Value);
                }
                trimmed
                    .parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite())
                    .ok_or(FormulaError::Value)
            }
            Value::Error(e) => Err(*e),
        }
    }

    /// Coerces a scalar value to `bool` following Excel logical rules.
    pub fn coerce_bool(&self) -> Result<bool, FormulaError> {
        match self {
            Value::Empty => Ok(false),
            Value::Number(n) => Ok(*n != 0.0),
            Value::Bool(b) => Ok(*b),
            Value::Text(s) => match s.trim().to_ascii_uppercase().as_str() {
                "TRUE" => Ok(true),
                "FALSE" => Ok(false),
                _ => Err(FormulaError::Value),
            },
            Value::Error(e) => Err(*e),
        }
    }

    /// Coerces a scalar value to a plain string for text concatenation (`&`, `CONCAT`).
    pub fn coerce_text(&self) -> Result<String, FormulaError> {
        match self {
            Value::Empty => Ok(String::new()),
            Value::Number(n) => Ok(format_general_number(*n)),
            Value::Text(s) => Ok(s.clone()),
            Value::Bool(true) => Ok("TRUE".to_string()),
            Value::Bool(false) => Ok("FALSE".to_string()),
            Value::Error(e) => Err(*e),
        }
    }

    /// Excel comparison ordering across types:
    /// Number < Text < Bool < Error < Empty (Empty sorts last in ascending range sort).
    pub fn excel_cmp(&self, other: &Value) -> Ordering {
        match (self, other) {
            (Value::Empty, Value::Empty) => Ordering::Equal,
            (Value::Empty, _) => Ordering::Greater,
            (_, Value::Empty) => Ordering::Less,

            (Value::Number(a), Value::Number(b)) => a.partial_cmp(b).unwrap_or(Ordering::Equal),
            (Value::Number(_), _) => Ordering::Less,
            (_, Value::Number(_)) => Ordering::Greater,

            (Value::Text(a), Value::Text(b)) => {
                let la = a.to_lowercase();
                let lb = b.to_lowercase();
                la.cmp(&lb).then_with(|| a.cmp(b))
            }
            (Value::Text(_), _) => Ordering::Less,
            (_, Value::Text(_)) => Ordering::Greater,

            (Value::Bool(a), Value::Bool(b)) => a.cmp(b),
            (Value::Bool(_), _) => Ordering::Less,
            (_, Value::Bool(_)) => Ordering::Greater,

            (Value::Error(a), Value::Error(b)) => a.as_str().cmp(b.as_str()),
        }
    }

    /// Equality used by `=` / `<>` / `MATCH` / `VLOOKUP` (case-insensitive text).
    pub fn excel_eq(&self, other: &Value) -> bool {
        match (self, other) {
            (Value::Empty, Value::Empty) => true,
            (Value::Empty, Value::Number(n)) | (Value::Number(n), Value::Empty) => *n == 0.0,
            (Value::Empty, Value::Text(s)) | (Value::Text(s), Value::Empty) => s.is_empty(),
            (Value::Empty, Value::Bool(b)) | (Value::Bool(b), Value::Empty) => !*b,
            (Value::Number(a), Value::Number(b)) => (a - b).abs() <= 1e-12 || a == b,
            (Value::Text(a), Value::Text(b)) => a.to_lowercase() == b.to_lowercase(),
            (Value::Bool(a), Value::Bool(b)) => a == b,
            (Value::Error(a), Value::Error(b)) => a == b,
            _ => false,
        }
    }
}

/// Formats a finite `f64` using Excel General rules (trimming trailing zeros and `-0`).
pub fn format_general_number(n: f64) -> String {
    if !n.is_finite() {
        return FormulaError::Num.as_str().to_string();
    }
    let clean = if n == 0.0 { 0.0 } else { n };
    if clean.fract() == 0.0 && clean.abs() < 1e15 {
        return format!("{}", clean as i64);
    }
    // Format up to 11 significant digits, stripping trailing zeros.
    let abs = clean.abs();
    if abs != 0.0 && !(1e-5..1e11).contains(&abs) {
        let s = format!("{:.5E}", clean);
        return s;
    }
    let s = format!("{:.10}", clean);
    if let Some(dot) = s.find('.') {
        let trimmed = s.trim_end_matches('0');
        if trimmed.len() == dot + 1 {
            trimmed[..dot].to_string()
        } else {
            trimmed.to_string()
        }
    } else {
        s
    }
}

/// Errors returned by `SpreadsheetEngine` operations and CSV parsing.
#[derive(Error, Debug)]
pub enum EngineError {
    #[error("Sheet index {0} out of bounds")]
    SheetNotFound(usize),
    #[error("Sheet named '{0}' not found")]
    SheetNameNotFound(String),
    #[error("Sheet named '{0}' already exists")]
    DuplicateSheetName(String),
    #[error("Cannot delete the last remaining sheet")]
    CannotDeleteLastSheet,
    #[error("Invalid cell reference: {0}")]
    InvalidCellRef(String),
    #[error("Invalid sort column {col} outside range {start}..={end}")]
    InvalidSortColumn { col: u32, start: u32, end: u32 },
    #[error("CSV parse error: {0}")]
    CsvError(String),
}
