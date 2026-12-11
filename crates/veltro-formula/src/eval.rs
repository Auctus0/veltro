//! Formula AST evaluator and reference resolution context.

use crate::ast::{BinOp, CellRef, Expr, RangeRef, UnaryOp};
use crate::functions::call_function;
use crate::types::{CellAddr, CellRange, FormulaError, Value, MAX_COL, MAX_ROW};

/// Grid access interface required by the formula evaluator.
pub trait EvalContext {
    /// Address of the cell currently being evaluated.
    fn current_cell(&self) -> CellAddr;

    /// Resolves a sheet name (case-insensitive) to its sheet index.
    fn resolve_sheet(&self, name: &str) -> Option<usize>;

    /// Reads the evaluated value of a single cell.
    fn get_cell(&self, addr: CellAddr) -> Value;

    /// Returns all non-empty cells `(row, col, value)` inside a range.
    fn sparse_range_values(&self, range: CellRange) -> Vec<(u32, u32, Value)>;
}

/// Evaluates an `Expr` within the given `EvalContext`.
pub fn eval_expr(ctx: &dyn EvalContext, expr: &Expr) -> Value {
    match eval_expr_inner(ctx, expr) {
        Ok(v) => v,
        Err(e) => Value::Error(e),
    }
}

pub(crate) fn eval_expr_inner(ctx: &dyn EvalContext, expr: &Expr) -> Result<Value, FormulaError> {
    match expr {
        Expr::Empty => Ok(Value::Empty),
        Expr::Number(n) => Ok(Value::Number(*n)),
        Expr::Text(s) => Ok(Value::Text(s.clone())),
        Expr::Bool(b) => Ok(Value::Bool(*b)),
        Expr::Error(e) => Err(*e),
        Expr::Cell(cref) => {
            let addr = resolve_cell_ref(ctx, cref)?;
            match ctx.get_cell(addr) {
                Value::Error(e) => Err(e),
                other => Ok(other),
            }
        }
        Expr::Range(_) => {
            // Standalone range in scalar context cannot be coerced directly
            Err(FormulaError::Value)
        }
        Expr::Unary { op, expr } => {
            let val = eval_expr_inner(ctx, expr)?;
            let n = val.coerce_number()?;
            match op {
                UnaryOp::Plus => Ok(Value::Number(n)),
                UnaryOp::Minus => Ok(Value::Number(if n == 0.0 { 0.0 } else { -n })),
            }
        }
        Expr::Percent(inner) => {
            let val = eval_expr_inner(ctx, inner)?;
            let n = val.coerce_number()?;
            Ok(Value::Number(n / 100.0))
        }
        Expr::Binary { op, left, right } => eval_binary(ctx, *op, left, right),
        Expr::Call { name, args } => call_function(ctx, name, args),
    }
}

fn eval_binary(
    ctx: &dyn EvalContext,
    op: BinOp,
    left: &Expr,
    right: &Expr,
) -> Result<Value, FormulaError> {
    let lv = eval_expr_inner(ctx, left)?;
    let rv = eval_expr_inner(ctx, right)?;

    match op {
        BinOp::Add => Ok(Value::Number(lv.coerce_number()? + rv.coerce_number()?)),
        BinOp::Sub => Ok(Value::Number(lv.coerce_number()? - rv.coerce_number()?)),
        BinOp::Mul => Ok(Value::Number(lv.coerce_number()? * rv.coerce_number()?)),
        BinOp::Div => {
            let ln = lv.coerce_number()?;
            let rn = rv.coerce_number()?;
            if rn == 0.0 {
                Err(FormulaError::Div0)
            } else {
                Ok(Value::Number(ln / rn))
            }
        }
        BinOp::Pow => {
            let ln = lv.coerce_number()?;
            let rn = rv.coerce_number()?;
            let res = ln.powf(rn);
            if res.is_finite() {
                Ok(Value::Number(res))
            } else {
                Err(FormulaError::Num)
            }
        }
        BinOp::Concat => {
            let ls = lv.coerce_text()?;
            let rs = rv.coerce_text()?;
            Ok(Value::Text(format!("{}{}", ls, rs)))
        }
        BinOp::Eq => Ok(Value::Bool(lv.excel_eq(&rv))),
        BinOp::Ne => Ok(Value::Bool(!lv.excel_eq(&rv))),
        BinOp::Lt => Ok(Value::Bool(compare_values(&lv, &rv).is_lt())),
        BinOp::Le => Ok(Value::Bool(compare_values(&lv, &rv).is_le())),
        BinOp::Gt => Ok(Value::Bool(compare_values(&lv, &rv).is_gt())),
        BinOp::Ge => Ok(Value::Bool(compare_values(&lv, &rv).is_ge())),
    }
}

fn compare_values(a: &Value, b: &Value) -> std::cmp::Ordering {
    // When comparing Empty against scalar in formula expressions (e.g. A1 > 0 when A1 is Empty),
    // Excel coerces Empty to 0, "", or false matching the other side's type.
    match (a, b) {
        (Value::Empty, Value::Number(_)) => Value::Number(0.0).excel_cmp(b),
        (Value::Number(_), Value::Empty) => a.excel_cmp(&Value::Number(0.0)),
        (Value::Empty, Value::Text(_)) => Value::Text(String::new()).excel_cmp(b),
        (Value::Text(_), Value::Empty) => a.excel_cmp(&Value::Text(String::new())),
        (Value::Empty, Value::Bool(_)) => Value::Bool(false).excel_cmp(b),
        (Value::Bool(_), Value::Empty) => a.excel_cmp(&Value::Bool(false)),
        _ => a.excel_cmp(b),
    }
}

/// Resolves a `CellRef` against `ctx`.
pub fn resolve_cell_ref(ctx: &dyn EvalContext, cref: &CellRef) -> Result<CellAddr, FormulaError> {
    if cref.row > MAX_ROW || cref.col > MAX_COL {
        return Err(FormulaError::Ref);
    }
    let sheet = match &cref.sheet {
        Some(name) => ctx.resolve_sheet(name).ok_or(FormulaError::Ref)?,
        None => ctx.current_cell().sheet,
    };
    Ok(CellAddr::new(sheet, cref.row, cref.col))
}

/// Resolves a `RangeRef` against `ctx`.
pub fn resolve_range_ref(ctx: &dyn EvalContext, rref: &RangeRef) -> Result<CellRange, FormulaError> {
    if rref.start.row > MAX_ROW
        || rref.start.col > MAX_COL
        || rref.end.row > MAX_ROW
        || rref.end.col > MAX_COL
    {
        return Err(FormulaError::Ref);
    }
    let sheet = match &rref.sheet {
        Some(name) => ctx.resolve_sheet(name).ok_or(FormulaError::Ref)?,
        None => ctx.current_cell().sheet,
    };
    Ok(CellRange::new(
        sheet,
        rref.start.row,
        rref.start.col,
        rref.end.row,
        rref.end.col,
    ))
}

/// Collects all cell references and ranges referenced by an AST (used to build the dependency graph).
pub fn collect_references(
    expr: &Expr,
    current_sheet: usize,
    resolve_sheet: &dyn Fn(&str) -> Option<usize>,
    out_cells: &mut Vec<CellAddr>,
    out_ranges: &mut Vec<CellRange>,
) {
    match expr {
        Expr::Cell(cref) => {
            let sheet = match &cref.sheet {
                Some(name) => match resolve_sheet(name) {
                    Some(s) => s,
                    None => return,
                },
                None => current_sheet,
            };
            out_cells.push(CellAddr::new(sheet, cref.row, cref.col));
        }
        Expr::Range(rref) => {
            let sheet = match &rref.sheet {
                Some(name) => match resolve_sheet(name) {
                    Some(s) => s,
                    None => return,
                },
                None => current_sheet,
            };
            out_ranges.push(CellRange::new(
                sheet,
                rref.start.row,
                rref.start.col,
                rref.end.row,
                rref.end.col,
            ));
        }
        Expr::Unary { expr, .. } | Expr::Percent(expr) => {
            collect_references(expr, current_sheet, resolve_sheet, out_cells, out_ranges);
        }
        Expr::Binary { left, right, .. } => {
            collect_references(left, current_sheet, resolve_sheet, out_cells, out_ranges);
            collect_references(right, current_sheet, resolve_sheet, out_cells, out_ranges);
        }
        Expr::Call { name, args } => {
            if matches!(name.as_str(), "ROW" | "COLUMN" | "ROWS" | "COLUMNS") {
                return;
            }
            for arg in args {
                collect_references(arg, current_sheet, resolve_sheet, out_cells, out_ranges);
            }
        }
        _ => {}
    }
}
