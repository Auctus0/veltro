//! Pure Rust spreadsheet engine, English Excel formula parser/evaluator,
//! dependency graph, topological recalculation, sorting, filtering, and RFC-4180 CSV I/O.

pub mod ast;
pub mod csv;
pub mod engine;
pub mod eval;
pub mod format;
pub mod functions;
pub mod graph;
pub mod lexer;
pub mod parser;
pub mod types;

pub use ast::{BinOp, CellRef, Expr, RangeRef, StructuralOp, UnaryOp};
pub use csv::{detect_csv_delimiter, parse_csv, strip_utf8_bom, write_csv, CsvOptions};
pub use engine::{
    evaluate_filter_predicate, parse_literal, CellData, FilterPredicate, FreezePanes, Sheet,
    SpreadsheetEngine, ViewportCell,
};
pub use eval::{eval_expr, EvalContext};
pub use format::{
    datetime_to_excel_serial, excel_serial_to_datetime, format_number, format_value,
    format_with_pattern, ymd_to_excel_serial, CellStyle, CurrencySymbol, DateFormat,
    HorizontalAlign, NumberFormat, VerticalAlign,
};
pub use graph::{DependencyGraph, RecalcScc};
pub use lexer::{tokenize, Token};
pub use parser::parse_formula;
pub use types::{
    col_to_letters, format_general_number, letters_to_col, CellAddr, CellRange, EngineError,
    FormulaError, Value, ValueType, MAX_COL, MAX_ROW,
};

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
