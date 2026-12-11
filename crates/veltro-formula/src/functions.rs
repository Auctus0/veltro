//! Built-in English Excel formula functions (77+ functions across 5 categories).

use chrono::{Datelike, Local, NaiveDate, Timelike};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::ast::Expr;
use crate::eval::{eval_expr_inner, resolve_cell_ref, resolve_range_ref, EvalContext};
use crate::format::{
    datetime_to_excel_serial, excel_serial_to_datetime, format_with_pattern, ymd_to_excel_serial,
};
use crate::types::{CellAddr, CellRange, FormulaError, Value};

static RAND_SEED: AtomicU64 = AtomicU64::new(0x5EED_CAFE_BABE_1337);

/// Dispatches a built-in English Excel function by uppercase name.
pub fn call_function(
    ctx: &dyn EvalContext,
    name: &str,
    args: &[Expr],
) -> Result<Value, FormulaError> {
    match name {
        // ---- Math / Stats (27) ----
        "SUM" => fn_sum(ctx, args),
        "AVERAGE" => fn_average(ctx, args),
        "MIN" => fn_min(ctx, args),
        "MAX" => fn_max(ctx, args),
        "COUNT" => fn_count(ctx, args),
        "COUNTA" => fn_counta(ctx, args),
        "COUNTBLANK" => fn_countblank(ctx, args),
        "ROUND" => fn_round(ctx, args),
        "ROUNDUP" => fn_roundup(ctx, args),
        "ROUNDDOWN" => fn_rounddown(ctx, args),
        "INT" => fn_int(ctx, args),
        "ABS" => fn_abs(ctx, args),
        "MOD" => fn_mod(ctx, args),
        "POWER" => fn_power(ctx, args),
        "SQRT" => fn_sqrt(ctx, args),
        "PRODUCT" => fn_product(ctx, args),
        "SUMIF" => fn_sumif(ctx, args),
        "COUNTIF" => fn_countif(ctx, args),
        "AVERAGEIF" => fn_averageif(ctx, args),
        "SUMPRODUCT" => fn_sumproduct(ctx, args),
        "MEDIAN" => fn_median(ctx, args),
        "PI" => fn_pi(args),
        "RAND" => fn_rand(args),
        "SIGN" => fn_sign(ctx, args),
        "TRUNC" => fn_trunc(ctx, args),
        "CEILING" => fn_ceiling(ctx, args),
        "FLOOR" => fn_floor(ctx, args),

        // ---- Logic (14) ----
        "IF" => fn_if(ctx, args),
        "IFS" => fn_ifs(ctx, args),
        "AND" => fn_and(ctx, args),
        "OR" => fn_or(ctx, args),
        "NOT" => fn_not(ctx, args),
        "XOR" => fn_xor(ctx, args),
        "IFERROR" => fn_iferror(ctx, args),
        "IFNA" => fn_ifna(ctx, args),
        "ISBLANK" => fn_isblank(ctx, args),
        "ISNUMBER" => fn_isnumber(ctx, args),
        "ISTEXT" => fn_istext(ctx, args),
        "ISERROR" => fn_iserror(ctx, args),
        "TRUE" => fn_true(args),
        "FALSE" => fn_false(args),

        // ---- Lookup / Ref (9) ----
        "VLOOKUP" => fn_vlookup(ctx, args),
        "HLOOKUP" => fn_hlookup(ctx, args),
        "INDEX" => fn_index(ctx, args),
        "MATCH" => fn_match(ctx, args),
        "CHOOSE" => fn_choose(ctx, args),
        "ROW" => fn_row(ctx, args),
        "COLUMN" => fn_column(ctx, args),
        "ROWS" => fn_rows(ctx, args),
        "COLUMNS" => fn_columns(ctx, args),

        // ---- Text (18) ----
        "CONCAT" => fn_concat(ctx, args),
        "CONCATENATE" => fn_concat(ctx, args),
        "LEFT" => fn_left(ctx, args),
        "RIGHT" => fn_right(ctx, args),
        "MID" => fn_mid(ctx, args),
        "LEN" => fn_len(ctx, args),
        "TRIM" => fn_trim(ctx, args),
        "UPPER" => fn_upper(ctx, args),
        "LOWER" => fn_lower(ctx, args),
        "PROPER" => fn_proper(ctx, args),
        "FIND" => fn_find(ctx, args, true),
        "SEARCH" => fn_find(ctx, args, false),
        "SUBSTITUTE" => fn_substitute(ctx, args),
        "REPLACE" => fn_replace(ctx, args),
        "TEXT" => fn_text(ctx, args),
        "VALUE" => fn_value(ctx, args),
        "REPT" => fn_rept(ctx, args),
        "EXACT" => fn_exact(ctx, args),

        // ---- Date / Time (9) ----
        "TODAY" => fn_today(args),
        "NOW" => fn_now(args),
        "DATE" => fn_date(ctx, args),
        "YEAR" => fn_year(ctx, args),
        "MONTH" => fn_month(ctx, args),
        "DAY" => fn_day(ctx, args),
        "DATEDIF" => fn_datedif(ctx, args),
        "WEEKDAY" => fn_weekday(ctx, args),
        "EDATE" => fn_edate(ctx, args),

        _ => Err(FormulaError::Name),
    }
}

fn check_arity(args: &[Expr], min: usize, max: usize) -> Result<(), FormulaError> {
    if args.len() < min || args.len() > max {
        Err(FormulaError::Value)
    } else {
        Ok(())
    }
}

fn eval_scalar(ctx: &dyn EvalContext, expr: &Expr) -> Result<Value, FormulaError> {
    eval_expr_inner(ctx, expr)
}

fn eval_number(ctx: &dyn EvalContext, expr: &Expr) -> Result<f64, FormulaError> {
    eval_scalar(ctx, expr)?.coerce_number()
}

fn eval_text(ctx: &dyn EvalContext, expr: &Expr) -> Result<String, FormulaError> {
    eval_scalar(ctx, expr)?.coerce_text()
}

fn eval_int(ctx: &dyn EvalContext, expr: &Expr) -> Result<i64, FormulaError> {
    let n = eval_number(ctx, expr)?;
    Ok(n.trunc() as i64)
}

/// Collects numeric values from scalar and range arguments (for SUM, AVERAGE, MIN, MAX, PRODUCT, MEDIAN).
fn collect_numbers(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Vec<f64>, FormulaError> {
    let mut out = Vec::new();
    for arg in args {
        match arg {
            Expr::Range(rref) => {
                let range = resolve_range_ref(ctx, rref)?;
                for (_, _, val) in ctx.sparse_range_values(range) {
                    match val {
                        Value::Number(n) => out.push(n),
                        Value::Error(e) => return Err(e),
                        _ => {}
                    }
                }
            }
            Expr::Cell(cref) => {
                let addr = resolve_cell_ref(ctx, cref)?;
                match ctx.get_cell(addr) {
                    Value::Number(n) => out.push(n),
                    Value::Error(e) => return Err(e),
                    _ => {}
                }
            }
            Expr::Empty => {}
            other => {
                let val = eval_scalar(ctx, other)?;
                match val {
                    Value::Error(e) => return Err(e),
                    Value::Empty => {}
                    v => out.push(v.coerce_number()?),
                }
            }
        }
    }
    Ok(out)
}

/// Evaluates an argument as a 2D dense matrix `(rows, cols, row-major Vec<Value>)`.
fn eval_as_matrix(
    ctx: &dyn EvalContext,
    expr: &Expr,
) -> Result<(usize, usize, Vec<Value>), FormulaError> {
    match expr {
        Expr::Range(rref) => {
            let range = resolve_range_ref(ctx, rref)?;
            let rows = range.rows() as usize;
            let cols = range.cols() as usize;
            let total = rows
                .checked_mul(cols)
                .filter(|&n| n <= 2_000_000)
                .ok_or(FormulaError::Num)?;
            let mut grid = vec![Value::Empty; total];
            for (r, c, v) in ctx.sparse_range_values(range) {
                let lr = (r - range.start_row) as usize;
                let lc = (c - range.start_col) as usize;
                grid[lr * cols + lc] = v;
            }
            Ok((rows, cols, grid))
        }
        Expr::Cell(cref) => {
            let addr = resolve_cell_ref(ctx, cref)?;
            Ok((1, 1, vec![ctx.get_cell(addr)]))
        }
        other => Ok((1, 1, vec![eval_scalar(ctx, other)?])),
    }
}

// ============================================================================
// Math & Statistical Functions
// ============================================================================

fn fn_sum(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let nums = collect_numbers(ctx, args)?;
    Ok(Value::Number(nums.into_iter().sum()))
}

fn fn_average(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let nums = collect_numbers(ctx, args)?;
    if nums.is_empty() {
        return Err(FormulaError::Div0);
    }
    let sum: f64 = nums.iter().sum();
    Ok(Value::Number(sum / nums.len() as f64))
}

fn fn_min(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let nums = collect_numbers(ctx, args)?;
    let min = nums.into_iter().reduce(f64::min).unwrap_or(0.0);
    Ok(Value::Number(min))
}

fn fn_max(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let nums = collect_numbers(ctx, args)?;
    let max = nums.into_iter().reduce(f64::max).unwrap_or(0.0);
    Ok(Value::Number(max))
}

fn fn_count(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let mut count: u64 = 0;
    for arg in args {
        match arg {
            Expr::Range(rref) => {
                let range = resolve_range_ref(ctx, rref)?;
                for (_, _, val) in ctx.sparse_range_values(range) {
                    if matches!(val, Value::Number(_)) {
                        count += 1;
                    }
                }
            }
            Expr::Cell(cref) => {
                let addr = resolve_cell_ref(ctx, cref)?;
                if matches!(ctx.get_cell(addr), Value::Number(_)) {
                    count += 1;
                }
            }
            Expr::Empty => {}
            other => {
                if let Ok(v) = eval_scalar(ctx, other) {
                    if v.coerce_number().is_ok() {
                        count += 1;
                    }
                }
            }
        }
    }
    Ok(Value::Number(count as f64))
}

fn fn_counta(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let mut count: u64 = 0;
    for arg in args {
        match arg {
            Expr::Range(rref) => {
                let range = resolve_range_ref(ctx, rref)?;
                count += ctx.sparse_range_values(range).len() as u64;
            }
            Expr::Cell(cref) => {
                let addr = resolve_cell_ref(ctx, cref)?;
                if !ctx.get_cell(addr).is_empty() {
                    count += 1;
                }
            }
            Expr::Empty => {}
            other => {
                let _ = eval_scalar(ctx, other);
                count += 1;
            }
        }
    }
    Ok(Value::Number(count as f64))
}

fn fn_countblank(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    match &args[0] {
        Expr::Range(rref) => {
            let range = resolve_range_ref(ctx, rref)?;
            let total = range.len();
            let non_blank = ctx
                .sparse_range_values(range)
                .into_iter()
                .filter(|(_, _, v)| !matches!(v, Value::Empty) && !matches!(v, Value::Text(s) if s.is_empty()))
                .count() as u64;
            Ok(Value::Number((total - non_blank) as f64))
        }
        Expr::Cell(cref) => {
            let addr = resolve_cell_ref(ctx, cref)?;
            let v = ctx.get_cell(addr);
            let blank = matches!(v, Value::Empty) || matches!(v, Value::Text(s) if s.is_empty());
            Ok(Value::Number(if blank { 1.0 } else { 0.0 }))
        }
        _ => Err(FormulaError::Value),
    }
}

fn round_with_digits<F: Fn(f64) -> f64>(n: f64, digits: i64, op: F) -> Result<f64, FormulaError> {
    let d = digits.clamp(-30, 30) as i32;
    let factor = 10f64.powi(d);
    let res = if d >= 0 {
        op(n * factor) / factor
    } else {
        let div = 10f64.powi(-d);
        op(n / div) * div
    };
    if res.is_finite() {
        Ok(if res == 0.0 { 0.0 } else { res })
    } else {
        Err(FormulaError::Num)
    }
}

fn fn_round(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let digits = eval_int(ctx, &args[1])?;
    Ok(Value::Number(round_with_digits(n, digits, f64::round)?))
}

fn fn_roundup(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let digits = eval_int(ctx, &args[1])?;
    let res = round_with_digits(n, digits, |x| if x >= 0.0 { x.ceil() } else { x.floor() })?;
    Ok(Value::Number(res))
}

fn fn_rounddown(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let digits = eval_int(ctx, &args[1])?;
    let res = round_with_digits(n, digits, f64::trunc)?;
    Ok(Value::Number(res))
}

fn fn_int(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let n = eval_number(ctx, &args[0])?;
    Ok(Value::Number(n.floor()))
}

fn fn_abs(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let n = eval_number(ctx, &args[0])?;
    Ok(Value::Number(n.abs()))
}

fn fn_mod(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let d = eval_number(ctx, &args[1])?;
    if d == 0.0 {
        return Err(FormulaError::Div0);
    }
    let res = n - d * (n / d).floor();
    Ok(Value::Number(if res == 0.0 { 0.0 } else { res }))
}

fn fn_power(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let base = eval_number(ctx, &args[0])?;
    let exp = eval_number(ctx, &args[1])?;
    let res = base.powf(exp);
    if res.is_finite() {
        Ok(Value::Number(res))
    } else {
        Err(FormulaError::Num)
    }
}

fn fn_sqrt(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let n = eval_number(ctx, &args[0])?;
    if n < 0.0 {
        return Err(FormulaError::Num);
    }
    Ok(Value::Number(n.sqrt()))
}

fn fn_product(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let nums = collect_numbers(ctx, args)?;
    if nums.is_empty() {
        return Ok(Value::Number(0.0));
    }
    let prod = nums.into_iter().fold(1.0, |acc, x| acc * x);
    if prod.is_finite() {
        Ok(Value::Number(prod))
    } else {
        Err(FormulaError::Num)
    }
}

fn fn_sumif(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 3)?;
    let crit_range = match &args[0] {
        Expr::Range(rref) => resolve_range_ref(ctx, rref)?,
        Expr::Cell(cref) => {
            let a = resolve_cell_ref(ctx, cref)?;
            CellRange::new(a.sheet, a.row, a.col, a.row, a.col)
        }
        _ => return Err(FormulaError::Value),
    };
    let criteria = eval_scalar(ctx, &args[1])?;
    let sum_range = if args.len() == 3 {
        match &args[2] {
            Expr::Range(rref) => {
                let r = resolve_range_ref(ctx, rref)?;
                CellRange::new(
                    r.sheet,
                    r.start_row,
                    r.start_col,
                    r.start_row + crit_range.rows() - 1,
                    r.start_col + crit_range.cols() - 1,
                )
            }
            Expr::Cell(cref) => {
                let a = resolve_cell_ref(ctx, cref)?;
                CellRange::new(
                    a.sheet,
                    a.row,
                    a.col,
                    a.row + crit_range.rows() - 1,
                    a.col + crit_range.cols() - 1,
                )
            }
            _ => return Err(FormulaError::Value),
        }
    } else {
        crit_range
    };

    let crit_map: HashMap<(u32, u32), Value> = ctx
        .sparse_range_values(crit_range)
        .into_iter()
        .map(|(r, c, v)| ((r - crit_range.start_row, c - crit_range.start_col), v))
        .collect();
    let sum_map: HashMap<(u32, u32), Value> = ctx
        .sparse_range_values(sum_range)
        .into_iter()
        .map(|(r, c, v)| ((r - sum_range.start_row, c - sum_range.start_col), v))
        .collect();

    let mut total = 0.0;
    let predicate = parse_criteria(&criteria);
    // Iterate sparse keys if criteria doesn't match Empty, else iterate full range
    if matches_criteria(&Value::Empty, &predicate) {
        for r in 0..crit_range.rows() {
            for c in 0..crit_range.cols() {
                let cv = crit_map.get(&(r, c)).unwrap_or(&Value::Empty);
                if matches_criteria(cv, &predicate) {
                    if let Some(Value::Number(n)) = sum_map.get(&(r, c)) {
                        total += n;
                    }
                }
            }
        }
    } else {
        for ((r, c), cv) in &crit_map {
            if matches_criteria(cv, &predicate) {
                if let Some(Value::Number(n)) = sum_map.get(&(*r, *c)) {
                    total += n;
                }
            }
        }
    }
    Ok(Value::Number(total))
}

fn fn_countif(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let crit_range = match &args[0] {
        Expr::Range(rref) => resolve_range_ref(ctx, rref)?,
        Expr::Cell(cref) => {
            let a = resolve_cell_ref(ctx, cref)?;
            CellRange::new(a.sheet, a.row, a.col, a.row, a.col)
        }
        _ => return Err(FormulaError::Value),
    };
    let criteria = eval_scalar(ctx, &args[1])?;
    let predicate = parse_criteria(&criteria);

    let sparse = ctx.sparse_range_values(crit_range);
    let mut count = 0u64;
    for (_, _, v) in &sparse {
        if matches_criteria(v, &predicate) {
            count += 1;
        }
    }
    if matches_criteria(&Value::Empty, &predicate) {
        let empties = crit_range.len().saturating_sub(sparse.len() as u64);
        count += empties;
    }
    Ok(Value::Number(count as f64))
}

fn fn_averageif(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 3)?;
    let crit_range = match &args[0] {
        Expr::Range(rref) => resolve_range_ref(ctx, rref)?,
        Expr::Cell(cref) => {
            let a = resolve_cell_ref(ctx, cref)?;
            CellRange::new(a.sheet, a.row, a.col, a.row, a.col)
        }
        _ => return Err(FormulaError::Value),
    };
    let criteria = eval_scalar(ctx, &args[1])?;
    let avg_range = if args.len() == 3 {
        match &args[2] {
            Expr::Range(rref) => {
                let r = resolve_range_ref(ctx, rref)?;
                CellRange::new(
                    r.sheet,
                    r.start_row,
                    r.start_col,
                    r.start_row + crit_range.rows() - 1,
                    r.start_col + crit_range.cols() - 1,
                )
            }
            Expr::Cell(cref) => {
                let a = resolve_cell_ref(ctx, cref)?;
                CellRange::new(
                    a.sheet,
                    a.row,
                    a.col,
                    a.row + crit_range.rows() - 1,
                    a.col + crit_range.cols() - 1,
                )
            }
            _ => return Err(FormulaError::Value),
        }
    } else {
        crit_range
    };

    let crit_map: HashMap<(u32, u32), Value> = ctx
        .sparse_range_values(crit_range)
        .into_iter()
        .map(|(r, c, v)| ((r - crit_range.start_row, c - crit_range.start_col), v))
        .collect();
    let avg_map: HashMap<(u32, u32), Value> = ctx
        .sparse_range_values(avg_range)
        .into_iter()
        .map(|(r, c, v)| ((r - avg_range.start_row, c - avg_range.start_col), v))
        .collect();

    let predicate = parse_criteria(&criteria);
    let mut sum = 0.0;
    let mut count = 0u64;
    if matches_criteria(&Value::Empty, &predicate) {
        for r in 0..crit_range.rows() {
            for c in 0..crit_range.cols() {
                let cv = crit_map.get(&(r, c)).unwrap_or(&Value::Empty);
                if matches_criteria(cv, &predicate) {
                    if let Some(Value::Number(n)) = avg_map.get(&(r, c)) {
                        sum += n;
                        count += 1;
                    }
                }
            }
        }
    } else {
        for ((r, c), cv) in &crit_map {
            if matches_criteria(cv, &predicate) {
                if let Some(Value::Number(n)) = avg_map.get(&(*r, *c)) {
                    sum += n;
                    count += 1;
                }
            }
        }
    }
    if count == 0 {
        return Err(FormulaError::Div0);
    }
    Ok(Value::Number(sum / count as f64))
}

fn fn_sumproduct(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 30)?;
    let mut matrices = Vec::with_capacity(args.len());
    for arg in args {
        matrices.push(eval_as_matrix(ctx, arg)?);
    }
    let (rows, cols, _) = matrices[0];
    for (r, c, _) in &matrices[1..] {
        if *r != rows || *c != cols {
            return Err(FormulaError::Value);
        }
    }
    let len = rows * cols;
    let mut total = 0.0;
    for idx in 0..len {
        let mut prod = 1.0;
        for (_, _, data) in &matrices {
            let n = match &data[idx] {
                Value::Number(n) => *n,
                Value::Error(e) => return Err(*e),
                _ => 0.0,
            };
            prod *= n;
        }
        total += prod;
    }
    Ok(Value::Number(total))
}

fn fn_median(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let mut nums = collect_numbers(ctx, args)?;
    if nums.is_empty() {
        return Err(FormulaError::Num);
    }
    nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = nums.len() / 2;
    let res = if nums.len() % 2 == 1 {
        nums[mid]
    } else {
        (nums[mid - 1] + nums[mid]) / 2.0
    };
    Ok(Value::Number(res))
}

fn fn_pi(args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 0)?;
    Ok(Value::Number(std::f64::consts::PI))
}

fn fn_rand(args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 0)?;
    let mut prev = RAND_SEED.load(Ordering::Relaxed);
    loop {
        let mut x = prev;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        let next = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
        match RAND_SEED.compare_exchange_weak(prev, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => {
                // Map upper 53 bits into [0.0, 1.0)
                let val = ((next >> 11) as f64) / ((1u64 << 53) as f64);
                return Ok(Value::Number(val));
            }
            Err(actual) => prev = actual,
        }
    }
}

fn fn_sign(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let n = eval_number(ctx, &args[0])?;
    let s = if n > 0.0 {
        1.0
    } else if n < 0.0 {
        -1.0
    } else {
        0.0
    };
    Ok(Value::Number(s))
}

fn fn_trunc(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let digits = if args.len() == 2 {
        eval_int(ctx, &args[1])?
    } else {
        0
    };
    Ok(Value::Number(round_with_digits(n, digits, f64::trunc)?))
}

fn fn_ceiling(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let sig = eval_number(ctx, &args[1])?;
    if n == 0.0 || sig == 0.0 {
        return Ok(Value::Number(0.0));
    }
    if n > 0.0 && sig < 0.0 {
        return Err(FormulaError::Num);
    }
    let res = (n / sig).ceil() * sig;
    Ok(Value::Number(if res == 0.0 { 0.0 } else { res }))
}

fn fn_floor(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let n = eval_number(ctx, &args[0])?;
    let sig = eval_number(ctx, &args[1])?;
    if sig == 0.0 {
        return Err(FormulaError::Div0);
    }
    if n == 0.0 {
        return Ok(Value::Number(0.0));
    }
    if n > 0.0 && sig < 0.0 {
        return Err(FormulaError::Num);
    }
    let res = (n / sig).floor() * sig;
    Ok(Value::Number(if res == 0.0 { 0.0 } else { res }))
}

// ============================================================================
// Logic Functions
// ============================================================================

fn fn_if(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 3)?;
    let cond = eval_scalar(ctx, &args[0])?.coerce_bool()?;
    if cond {
        eval_scalar(ctx, &args[1])
    } else if args.len() == 3 {
        eval_scalar(ctx, &args[2])
    } else {
        Ok(Value::Bool(false))
    }
}

fn fn_ifs(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    if args.is_empty() || !args.len().is_multiple_of(2) {
        return Err(FormulaError::Value);
    }
    for [cond, val] in args.as_chunks::<2>().0 {
        if eval_scalar(ctx, cond)?.coerce_bool()? {
            return eval_scalar(ctx, val);
        }
    }
    Err(FormulaError::Na)
}

fn collect_bools(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Vec<bool>, FormulaError> {
    let mut out = Vec::new();
    for arg in args {
        match arg {
            Expr::Range(rref) => {
                let range = resolve_range_ref(ctx, rref)?;
                for (_, _, val) in ctx.sparse_range_values(range) {
                    match val {
                        Value::Bool(b) => out.push(b),
                        Value::Number(n) => out.push(n != 0.0),
                        Value::Error(e) => return Err(e),
                        _ => {}
                    }
                }
            }
            Expr::Cell(cref) => {
                let addr = resolve_cell_ref(ctx, cref)?;
                match ctx.get_cell(addr) {
                    Value::Bool(b) => out.push(b),
                    Value::Number(n) => out.push(n != 0.0),
                    Value::Error(e) => return Err(e),
                    _ => {}
                }
            }
            other => {
                let v = eval_scalar(ctx, other)?;
                out.push(v.coerce_bool()?);
            }
        }
    }
    if out.is_empty() {
        return Err(FormulaError::Value);
    }
    Ok(out)
}

fn fn_and(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let bools = collect_bools(ctx, args)?;
    Ok(Value::Bool(bools.into_iter().all(|b| b)))
}

fn fn_or(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let bools = collect_bools(ctx, args)?;
    Ok(Value::Bool(bools.into_iter().any(|b| b)))
}

fn fn_not(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let b = eval_scalar(ctx, &args[0])?.coerce_bool()?;
    Ok(Value::Bool(!b))
}

fn fn_xor(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let bools = collect_bools(ctx, args)?;
    let true_count = bools.into_iter().filter(|b| *b).count();
    Ok(Value::Bool(true_count % 2 == 1))
}

fn fn_iferror(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    match eval_expr_inner(ctx, &args[0]) {
        Ok(Value::Error(_)) | Err(_) => eval_scalar(ctx, &args[1]),
        Ok(v) => Ok(v),
    }
}

fn fn_ifna(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    match eval_expr_inner(ctx, &args[0]) {
        Ok(Value::Error(FormulaError::Na)) | Err(FormulaError::Na) => eval_scalar(ctx, &args[1]),
        Ok(v) => Ok(v),
        Err(e) => Err(e),
    }
}

fn fn_isblank(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    match &args[0] {
        Expr::Cell(cref) => {
            let addr = resolve_cell_ref(ctx, cref)?;
            Ok(Value::Bool(matches!(ctx.get_cell(addr), Value::Empty)))
        }
        other => match eval_expr_inner(ctx, other) {
            Ok(Value::Empty) => Ok(Value::Bool(true)),
            _ => Ok(Value::Bool(false)),
        },
    }
}

fn fn_isnumber(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let is_num = matches!(eval_expr_inner(ctx, &args[0]), Ok(Value::Number(_)));
    Ok(Value::Bool(is_num))
}

fn fn_istext(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let is_txt = matches!(eval_expr_inner(ctx, &args[0]), Ok(Value::Text(_)));
    Ok(Value::Bool(is_txt))
}

fn fn_iserror(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let is_err = matches!(
        eval_expr_inner(ctx, &args[0]),
        Ok(Value::Error(_)) | Err(_)
    );
    Ok(Value::Bool(is_err))
}

fn fn_true(args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 0)?;
    Ok(Value::Bool(true))
}

fn fn_false(args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 0)?;
    Ok(Value::Bool(false))
}

// ============================================================================
// Lookup & Reference Functions
// ============================================================================

fn fn_vlookup(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 3, 4)?;
    let lookup_val = eval_scalar(ctx, &args[0])?;
    let (rows, cols, grid) = eval_as_matrix(ctx, &args[1])?;
    let col_idx = eval_int(ctx, &args[2])?;
    let approx = if args.len() == 4 {
        eval_scalar(ctx, &args[3])?.coerce_bool()?
    } else {
        true
    };
    if col_idx < 1 {
        return Err(FormulaError::Value);
    }
    let col_idx0 = (col_idx - 1) as usize;
    if col_idx0 >= cols {
        return Err(FormulaError::Ref);
    }

    if !approx {
        for r in 0..rows {
            if lookup_matches(&grid[r * cols], &lookup_val) {
                return Ok(grid[r * cols + col_idx0].clone());
            }
        }
        Err(FormulaError::Na)
    } else {
        let mut best_row: Option<usize> = None;
        for r in 0..rows {
            let candidate = &grid[r * cols];
            if same_lookup_type(candidate, &lookup_val) && candidate.excel_cmp(&lookup_val).is_le()
            {
                best_row = Some(r);
            }
        }
        match best_row {
            Some(r) => Ok(grid[r * cols + col_idx0].clone()),
            None => Err(FormulaError::Na),
        }
    }
}

fn fn_hlookup(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 3, 4)?;
    let lookup_val = eval_scalar(ctx, &args[0])?;
    let (rows, cols, grid) = eval_as_matrix(ctx, &args[1])?;
    let row_idx = eval_int(ctx, &args[2])?;
    let approx = if args.len() == 4 {
        eval_scalar(ctx, &args[3])?.coerce_bool()?
    } else {
        true
    };
    if row_idx < 1 {
        return Err(FormulaError::Value);
    }
    let row_idx0 = (row_idx - 1) as usize;
    if row_idx0 >= rows {
        return Err(FormulaError::Ref);
    }

    if !approx {
        for c in 0..cols {
            if lookup_matches(&grid[c], &lookup_val) {
                return Ok(grid[row_idx0 * cols + c].clone());
            }
        }
        Err(FormulaError::Na)
    } else {
        let mut best_col: Option<usize> = None;
        for (c, candidate) in grid.iter().enumerate().take(cols) {
            if same_lookup_type(candidate, &lookup_val) && candidate.excel_cmp(&lookup_val).is_le()
            {
                best_col = Some(c);
            }
        }
        match best_col {
            Some(c) => Ok(grid[row_idx0 * cols + c].clone()),
            None => Err(FormulaError::Na),
        }
    }
}

fn fn_index(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 3)?;
    let (rows, cols, grid) = eval_as_matrix(ctx, &args[0])?;
    let idx1 = eval_int(ctx, &args[1])?;
    let idx2 = if args.len() == 3 {
        Some(eval_int(ctx, &args[2])?)
    } else {
        None
    };

    if idx1 < 1 {
        return Err(FormulaError::Value);
    }

    let (r0, c0) = match idx2 {
        Some(col_num) => {
            if col_num < 1 {
                return Err(FormulaError::Value);
            }
            ((idx1 - 1) as usize, (col_num - 1) as usize)
        }
        None => {
            // 1D horizontal range support: INDEX(A1:E1, 3)
            if rows == 1 && cols > 1 {
                (0, (idx1 - 1) as usize)
            } else {
                ((idx1 - 1) as usize, 0)
            }
        }
    };

    if r0 >= rows || c0 >= cols {
        return Err(FormulaError::Ref);
    }
    Ok(grid[r0 * cols + c0].clone())
}

fn fn_match(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 3)?;
    let lookup_val = eval_scalar(ctx, &args[0])?;
    let (rows, cols, grid) = eval_as_matrix(ctx, &args[1])?;
    if rows > 1 && cols > 1 {
        return Err(FormulaError::Na);
    }
    let match_type = if args.len() == 3 {
        eval_int(ctx, &args[2])?
    } else {
        1
    };

    match match_type {
        0 => {
            for (i, item) in grid.iter().enumerate() {
                if lookup_matches(item, &lookup_val) {
                    return Ok(Value::Number((i + 1) as f64));
                }
            }
            Err(FormulaError::Na)
        }
        1 => {
            let mut best: Option<usize> = None;
            for (i, item) in grid.iter().enumerate() {
                if same_lookup_type(item, &lookup_val) && item.excel_cmp(&lookup_val).is_le() {
                    best = Some(i);
                }
            }
            best.map(|i| Value::Number((i + 1) as f64))
                .ok_or(FormulaError::Na)
        }
        -1 => {
            let mut best: Option<usize> = None;
            for (i, item) in grid.iter().enumerate() {
                if same_lookup_type(item, &lookup_val) && item.excel_cmp(&lookup_val).is_ge() {
                    best = Some(i);
                }
            }
            best.map(|i| Value::Number((i + 1) as f64))
                .ok_or(FormulaError::Na)
        }
        _ => Err(FormulaError::Value),
    }
}

fn fn_choose(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 255)?;
    let idx = eval_int(ctx, &args[0])?;
    if idx < 1 || (idx as usize) >= args.len() {
        return Err(FormulaError::Value);
    }
    eval_scalar(ctx, &args[idx as usize])
}

fn resolve_ref_bounds(
    ctx: &dyn EvalContext,
    arg: Option<&Expr>,
) -> Result<(CellAddr, CellAddr), FormulaError> {
    match arg {
        None | Some(Expr::Empty) => {
            let cur = ctx.current_cell();
            Ok((cur, cur))
        }
        Some(Expr::Cell(cref)) => {
            let a = resolve_cell_ref(ctx, cref)?;
            Ok((a, a))
        }
        Some(Expr::Range(rref)) => {
            let r = resolve_range_ref(ctx, rref)?;
            Ok((
                CellAddr::new(r.sheet, r.start_row, r.start_col),
                CellAddr::new(r.sheet, r.end_row, r.end_col),
            ))
        }
        Some(_) => Err(FormulaError::Value),
    }
}

fn fn_row(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 1)?;
    let (start, _) = resolve_ref_bounds(ctx, args.first())?;
    Ok(Value::Number((start.row + 1) as f64))
}

fn fn_column(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 1)?;
    let (start, _) = resolve_ref_bounds(ctx, args.first())?;
    Ok(Value::Number((start.col + 1) as f64))
}

fn fn_rows(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let (start, end) = resolve_ref_bounds(ctx, Some(&args[0]))?;
    Ok(Value::Number((end.row - start.row + 1) as f64))
}

fn fn_columns(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let (start, end) = resolve_ref_bounds(ctx, Some(&args[0]))?;
    Ok(Value::Number((end.col - start.col + 1) as f64))
}

// ============================================================================
// Text Functions
// ============================================================================

fn fn_concat(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 255)?;
    let mut out = String::new();
    for arg in args {
        match arg {
            Expr::Range(rref) => {
                let range = resolve_range_ref(ctx, rref)?;
                for (_, _, val) in ctx.sparse_range_values(range) {
                    out.push_str(&val.coerce_text()?);
                }
            }
            other => {
                out.push_str(&eval_text(ctx, other)?);
            }
        }
    }
    Ok(Value::Text(out))
}

fn fn_left(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 2)?;
    let s = eval_text(ctx, &args[0])?;
    let n = if args.len() == 2 {
        eval_int(ctx, &args[1])?
    } else {
        1
    };
    if n < 0 {
        return Err(FormulaError::Value);
    }
    Ok(Value::Text(s.chars().take(n as usize).collect()))
}

fn fn_right(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 2)?;
    let s = eval_text(ctx, &args[0])?;
    let n = if args.len() == 2 {
        eval_int(ctx, &args[1])?
    } else {
        1
    };
    if n < 0 {
        return Err(FormulaError::Value);
    }
    let chars: Vec<char> = s.chars().collect();
    let start = chars.len().saturating_sub(n as usize);
    Ok(Value::Text(chars[start..].iter().collect()))
}

fn fn_mid(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 3, 3)?;
    let s = eval_text(ctx, &args[0])?;
    let start = eval_int(ctx, &args[1])?;
    let count = eval_int(ctx, &args[2])?;
    if start < 1 || count < 0 {
        return Err(FormulaError::Value);
    }
    let out: String = s
        .chars()
        .skip((start - 1) as usize)
        .take(count as usize)
        .collect();
    Ok(Value::Text(out))
}

fn fn_len(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let s = eval_text(ctx, &args[0])?;
    Ok(Value::Number(s.chars().count() as f64))
}

fn fn_trim(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let s = eval_text(ctx, &args[0])?;
    let collapsed = s.split_whitespace().collect::<Vec<_>>().join(" ");
    Ok(Value::Text(collapsed))
}

fn fn_upper(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    Ok(Value::Text(eval_text(ctx, &args[0])?.to_uppercase()))
}

fn fn_lower(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    Ok(Value::Text(eval_text(ctx, &args[0])?.to_lowercase()))
}

fn fn_proper(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let s = eval_text(ctx, &args[0])?;
    let mut out = String::with_capacity(s.len());
    let mut cap_next = true;
    for ch in s.chars() {
        if ch.is_alphabetic() {
            if cap_next {
                for up in ch.to_uppercase() {
                    out.push(up);
                }
                cap_next = false;
            } else {
                for low in ch.to_lowercase() {
                    out.push(low);
                }
            }
        } else {
            out.push(ch);
            cap_next = !ch.is_numeric();
        }
    }
    Ok(Value::Text(out))
}

fn fn_find(
    ctx: &dyn EvalContext,
    args: &[Expr],
    case_sensitive: bool,
) -> Result<Value, FormulaError> {
    check_arity(args, 2, 3)?;
    let needle = eval_text(ctx, &args[0])?;
    let haystack = eval_text(ctx, &args[1])?;
    let start_1 = if args.len() == 3 {
        eval_int(ctx, &args[2])?
    } else {
        1
    };
    let h_chars: Vec<char> = haystack.chars().collect();
    if start_1 < 1 || (start_1 as usize) > h_chars.len() + 1 {
        return Err(FormulaError::Value);
    }
    let start_0 = (start_1 - 1) as usize;
    if needle.is_empty() {
        return Ok(Value::Number(start_1 as f64));
    }

    if case_sensitive {
        let n_chars: Vec<char> = needle.chars().collect();
        for pos in start_0..=h_chars.len().saturating_sub(n_chars.len()) {
            if h_chars[pos..pos + n_chars.len()] == n_chars[..] {
                return Ok(Value::Number((pos + 1) as f64));
            }
        }
        Err(FormulaError::Value)
    } else {
        // SEARCH supports wildcards (*, ?) and case-insensitive substring match
        let lower_hay: Vec<char> = haystack.to_lowercase().chars().collect();
        let lower_pat: Vec<char> = needle.to_lowercase().chars().collect();
        let has_wildcard = lower_pat.iter().any(|&c| c == '*' || c == '?' || c == '~');
        if !has_wildcard {
            for pos in start_0..=lower_hay.len().saturating_sub(lower_pat.len()) {
                if lower_hay[pos..pos + lower_pat.len()] == lower_pat[..] {
                    return Ok(Value::Number((pos + 1) as f64));
                }
            }
            Err(FormulaError::Value)
        } else {
            for pos in start_0..=lower_hay.len() {
                if wildcard_match_prefix(&lower_pat, &lower_hay[pos..]) {
                    return Ok(Value::Number((pos + 1) as f64));
                }
            }
            Err(FormulaError::Value)
        }
    }
}

fn fn_substitute(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 3, 4)?;
    let text = eval_text(ctx, &args[0])?;
    let old_text = eval_text(ctx, &args[1])?;
    let new_text = eval_text(ctx, &args[2])?;
    if old_text.is_empty() {
        return Ok(Value::Text(text));
    }
    if args.len() == 3 {
        return Ok(Value::Text(text.replace(&old_text, &new_text)));
    }
    let instance = eval_int(ctx, &args[3])?;
    if instance < 1 {
        return Err(FormulaError::Value);
    }
    let mut out = String::new();
    let mut rest = text.as_str();
    let mut seen = 0i64;
    while let Some(idx) = rest.find(&old_text) {
        seen += 1;
        out.push_str(&rest[..idx]);
        if seen == instance {
            out.push_str(&new_text);
            out.push_str(&rest[idx + old_text.len()..]);
            return Ok(Value::Text(out));
        } else {
            out.push_str(&old_text);
        }
        rest = &rest[idx + old_text.len()..];
    }
    out.push_str(rest);
    Ok(Value::Text(out))
}

fn fn_replace(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 4, 4)?;
    let old_text = eval_text(ctx, &args[0])?;
    let start_1 = eval_int(ctx, &args[1])?;
    let num_chars = eval_int(ctx, &args[2])?;
    let new_text = eval_text(ctx, &args[3])?;
    if start_1 < 1 || num_chars < 0 {
        return Err(FormulaError::Value);
    }
    let chars: Vec<char> = old_text.chars().collect();
    let start_0 = ((start_1 - 1) as usize).min(chars.len());
    let end_0 = start_0.saturating_add(num_chars as usize).min(chars.len());

    let mut out: String = chars[..start_0].iter().collect();
    out.push_str(&new_text);
    out.extend(&chars[end_0..]);
    Ok(Value::Text(out))
}

fn fn_text(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let val = eval_scalar(ctx, &args[0])?;
    let fmt = eval_text(ctx, &args[1])?;
    let formatted = format_with_pattern(&val, &fmt).ok_or(FormulaError::Value)?;
    Ok(Value::Text(formatted))
}

fn fn_value(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let val = eval_scalar(ctx, &args[0])?;
    match val {
        Value::Number(n) => Ok(Value::Number(n)),
        Value::Text(s) => {
            let trimmed = s.trim();
            if let Some(pct) = trimmed.strip_suffix('%') {
                let n = pct
                    .trim()
                    .parse::<f64>()
                    .map_err(|_| FormulaError::Value)?;
                return Ok(Value::Number(n / 100.0));
            }
            let cleaned = trimmed.replace(',', "");
            let n = cleaned
                .parse::<f64>()
                .map_err(|_| FormulaError::Value)?;
            if n.is_finite() {
                Ok(Value::Number(n))
            } else {
                Err(FormulaError::Num)
            }
        }
        Value::Error(e) => Err(e),
        _ => Err(FormulaError::Value),
    }
}

fn fn_rept(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let text = eval_text(ctx, &args[0])?;
    let times = eval_int(ctx, &args[1])?;
    if times < 0 {
        return Err(FormulaError::Value);
    }
    if times as usize * text.len() > 1_000_000 {
        return Err(FormulaError::Value);
    }
    Ok(Value::Text(text.repeat(times as usize)))
}

fn fn_exact(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let a = eval_text(ctx, &args[0])?;
    let b = eval_text(ctx, &args[1])?;
    Ok(Value::Bool(a == b))
}

// ============================================================================
// Date & Time Functions
// ============================================================================

fn fn_today(args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 0)?;
    let today = Local::now().date_naive();
    let serial = ymd_to_excel_serial(today.year(), today.month(), today.day())
        .ok_or(FormulaError::Num)?;
    Ok(Value::Number(serial))
}

fn fn_now(args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 0, 0)?;
    let now = Local::now().naive_local();
    let serial = datetime_to_excel_serial(now).ok_or(FormulaError::Num)?;
    Ok(Value::Number(serial))
}

fn fn_date(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 3, 3)?;
    let mut year = eval_int(ctx, &args[0])?;
    let month = eval_int(ctx, &args[1])?;
    let day = eval_int(ctx, &args[2])?;

    if !(0..10000).contains(&year) {
        return Err(FormulaError::Num);
    }
    if year < 1900 {
        year += 1900;
    }

    // Handle month overflow/underflow cleanly
    let total_months = year * 12 + (month - 1);
    let norm_year = total_months.div_euclid(12) as i32;
    let norm_month = (total_months.rem_euclid(12) + 1) as u32;

    let first_of_month = NaiveDate::from_ymd_opt(norm_year, norm_month, 1).ok_or(FormulaError::Num)?;
    let target = first_of_month
        .checked_add_signed(chrono::Duration::days(day - 1))
        .ok_or(FormulaError::Num)?;

    let serial = ymd_to_excel_serial(target.year(), target.month(), target.day())
        .ok_or(FormulaError::Num)?;
    Ok(Value::Number(serial))
}

fn fn_year(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let serial = eval_number(ctx, &args[0])?;
    let dt = excel_serial_to_datetime(serial).ok_or(FormulaError::Num)?;
    Ok(Value::Number(dt.year() as f64))
}

fn fn_month(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let serial = eval_number(ctx, &args[0])?;
    let dt = excel_serial_to_datetime(serial).ok_or(FormulaError::Num)?;
    Ok(Value::Number(dt.month() as f64))
}

fn fn_day(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 1)?;
    let serial = eval_number(ctx, &args[0])?;
    let dt = excel_serial_to_datetime(serial).ok_or(FormulaError::Num)?;
    Ok(Value::Number(dt.day() as f64))
}

fn fn_datedif(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 3, 3)?;
    let s1 = eval_number(ctx, &args[0])?.floor();
    let s2 = eval_number(ctx, &args[1])?.floor();
    let unit = eval_text(ctx, &args[2])?.trim().to_ascii_uppercase();

    if s1 > s2 {
        return Err(FormulaError::Num);
    }
    let d1 = excel_serial_to_datetime(s1).ok_or(FormulaError::Num)?.date();
    let d2 = excel_serial_to_datetime(s2).ok_or(FormulaError::Num)?.date();

    let res = match unit.as_str() {
        "D" => (s2 - s1) as i64,
        "M" => {
            let mut months = (d2.year() - d1.year()) * 12 + (d2.month() as i32 - d1.month() as i32);
            if d2.day() < d1.day() {
                months -= 1;
            }
            months as i64
        }
        "Y" => {
            let mut years = d2.year() - d1.year();
            if d2.month() < d1.month() || (d2.month() == d1.month() && d2.day() < d1.day()) {
                years -= 1;
            }
            years as i64
        }
        "YM" => {
            let mut months = (d2.year() - d1.year()) * 12 + (d2.month() as i32 - d1.month() as i32);
            if d2.day() < d1.day() {
                months -= 1;
            }
            (months % 12) as i64
        }
        "YD" => {
            let mut anchor_year = d2.year();
            let mut anchor = clamped_ymd(anchor_year, d1.month(), d1.day()).ok_or(FormulaError::Num)?;
            if anchor > d2 {
                anchor_year -= 1;
                anchor = clamped_ymd(anchor_year, d1.month(), d1.day()).ok_or(FormulaError::Num)?;
            }
            d2.signed_duration_since(anchor).num_days()
        }
        "MD" => {
            if d2.day() >= d1.day() {
                (d2.day() - d1.day()) as i64
            } else {
                let prev_month_last = NaiveDate::from_ymd_opt(d2.year(), d2.month(), 1)
                    .and_then(|d| d.pred_opt())
                    .ok_or(FormulaError::Num)?;
                let days_in_prev = prev_month_last.day();
                (days_in_prev.saturating_sub(d1.day()) + d2.day()) as i64
            }
        }
        _ => return Err(FormulaError::Num),
    };
    Ok(Value::Number(res as f64))
}

fn fn_weekday(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 1, 2)?;
    let serial = eval_number(ctx, &args[0])?;
    let dt = excel_serial_to_datetime(serial).ok_or(FormulaError::Num)?;
    let rtype = if args.len() == 2 {
        eval_int(ctx, &args[1])?
    } else {
        1
    };
    // chrono: Mon=0..Sun=6 via num_days_from_monday(), Sun=0..Sat=6 via num_days_from_sunday()
    let wd = dt.weekday();
    let res = match rtype {
        1 | 17 => wd.num_days_from_sunday() + 1,
        2 | 11 => wd.num_days_from_monday() + 1,
        3 => wd.num_days_from_monday(),
        12 => (wd.num_days_from_monday() + 6) % 7 + 1, // Tue=1
        13 => (wd.num_days_from_monday() + 5) % 7 + 1, // Wed=1
        14 => (wd.num_days_from_monday() + 4) % 7 + 1, // Thu=1
        15 => (wd.num_days_from_monday() + 3) % 7 + 1, // Fri=1
        16 => (wd.num_days_from_monday() + 2) % 7 + 1, // Sat=1
        _ => return Err(FormulaError::Num),
    };
    Ok(Value::Number(res as f64))
}

fn fn_edate(ctx: &dyn EvalContext, args: &[Expr]) -> Result<Value, FormulaError> {
    check_arity(args, 2, 2)?;
    let serial = eval_number(ctx, &args[0])?;
    let months = eval_int(ctx, &args[1])?;
    let dt = excel_serial_to_datetime(serial).ok_or(FormulaError::Num)?;

    let total_months = dt.year() as i64 * 12 + (dt.month() as i64 - 1) + months;
    let target_year = total_months.div_euclid(12) as i32;
    let target_month = (total_months.rem_euclid(12) + 1) as u32;
    let target_date =
        clamped_ymd(target_year, target_month, dt.day()).ok_or(FormulaError::Num)?;
    let target_dt = target_date.and_hms_opt(dt.hour(), dt.minute(), dt.second()).ok_or(FormulaError::Num)?;
    let out = datetime_to_excel_serial(target_dt).ok_or(FormulaError::Num)?;
    Ok(Value::Number(out))
}

fn clamped_ymd(year: i32, month: u32, day: u32) -> Option<NaiveDate> {
    let mut d = day;
    while d >= 28 {
        if let Some(date) = NaiveDate::from_ymd_opt(year, month, d) {
            return Some(date);
        }
        d -= 1;
    }
    NaiveDate::from_ymd_opt(year, month, d)
}

// ============================================================================
// Criteria & Wildcard Matching Helpers
// ============================================================================

enum Criteria {
    Gt(Value),
    Ge(Value),
    Lt(Value),
    Le(Value),
    Ne(Value),
    Eq(Value),
    Wildcard(Vec<char>),
}

fn parse_criteria(val: &Value) -> Criteria {
    match val {
        Value::Text(s) => {
            if let Some(rest) = s.strip_prefix(">=") {
                Criteria::Ge(parse_criteria_operand(rest))
            } else if let Some(rest) = s.strip_prefix("<=") {
                Criteria::Le(parse_criteria_operand(rest))
            } else if let Some(rest) = s.strip_prefix("<>") {
                Criteria::Ne(parse_criteria_operand(rest))
            } else if let Some(rest) = s.strip_prefix('>') {
                Criteria::Gt(parse_criteria_operand(rest))
            } else if let Some(rest) = s.strip_prefix('<') {
                Criteria::Lt(parse_criteria_operand(rest))
            } else if let Some(rest) = s.strip_prefix('=') {
                Criteria::Eq(parse_criteria_operand(rest))
            } else if s.contains('*') || s.contains('?') || s.contains('~') {
                Criteria::Wildcard(s.to_lowercase().chars().collect())
            } else {
                Criteria::Eq(val.clone())
            }
        }
        other => Criteria::Eq(other.clone()),
    }
}

fn parse_criteria_operand(raw: &str) -> Value {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Value::Empty;
    }
    if trimmed.eq_ignore_ascii_case("TRUE") {
        return Value::Bool(true);
    }
    if trimmed.eq_ignore_ascii_case("FALSE") {
        return Value::Bool(false);
    }
    if let Ok(n) = trimmed.parse::<f64>() {
        if n.is_finite() {
            return Value::Number(n);
        }
    }
    Value::Text(trimmed.to_string())
}

fn matches_criteria(cell: &Value, crit: &Criteria) -> bool {
    match crit {
        Criteria::Eq(target) => lookup_matches(cell, target),
        Criteria::Ne(target) => !lookup_matches(cell, target),
        Criteria::Gt(target) => {
            same_lookup_type(cell, target) && cell.excel_cmp(target).is_gt()
        }
        Criteria::Ge(target) => {
            same_lookup_type(cell, target) && cell.excel_cmp(target).is_ge()
        }
        Criteria::Lt(target) => {
            same_lookup_type(cell, target) && cell.excel_cmp(target).is_lt()
        }
        Criteria::Le(target) => {
            same_lookup_type(cell, target) && cell.excel_cmp(target).is_le()
        }
        Criteria::Wildcard(pat) => match cell {
            Value::Text(s) => wildcard_match_full(pat, &s.to_lowercase().chars().collect::<Vec<_>>()),
            _ => false,
        },
    }
}

fn same_lookup_type(a: &Value, b: &Value) -> bool {
    matches!(
        (a, b),
        (Value::Number(_), Value::Number(_))
            | (Value::Text(_), Value::Text(_))
            | (Value::Bool(_), Value::Bool(_))
    )
}

fn lookup_matches(cell: &Value, target: &Value) -> bool {
    match (cell, target) {
        (Value::Text(c), Value::Text(t)) => {
            if t.contains('*') || t.contains('?') || t.contains('~') {
                let pat: Vec<char> = t.to_lowercase().chars().collect();
                let txt: Vec<char> = c.to_lowercase().chars().collect();
                wildcard_match_full(&pat, &txt)
            } else {
                c.to_lowercase() == t.to_lowercase()
            }
        }
        _ => cell.excel_eq(target),
    }
}

/// Full-string Excel wildcard matching (`*`, `?`, `~*`, `~?`, `~~`).
pub(crate) fn wildcard_match_full(pat: &[char], text: &[char]) -> bool {
    let mut p = 0;
    let mut t = 0;
    let mut star_p: Option<usize> = None;
    let mut star_t: usize = 0;

    while t < text.len() {
        if p < pat.len() && pat[p] == '~' && p + 1 < pat.len() {
            if pat[p + 1] == text[t] {
                p += 2;
                t += 1;
                continue;
            }
        } else if p < pat.len() && (pat[p] == '?' || pat[p] == text[t]) {
            p += 1;
            t += 1;
            continue;
        } else if p < pat.len() && pat[p] == '*' {
            star_p = Some(p);
            star_t = t;
            p += 1;
            continue;
        }

        if let Some(sp) = star_p {
            p = sp + 1;
            star_t += 1;
            t = star_t;
        } else {
            return false;
        }
    }

    while p < pat.len() && pat[p] == '*' {
        p += 1;
    }
    p == pat.len()
}

/// Prefix wildcard matching for `SEARCH` (matches pattern against a prefix of `text`).
fn wildcard_match_prefix(pat: &[char], text: &[char]) -> bool {
    if pat.is_empty() {
        return true;
    }
    if pat[0] == '*' {
        for i in 0..=text.len() {
            if wildcard_match_prefix(&pat[1..], &text[i..]) {
                return true;
            }
        }
        return false;
    }
    if pat[0] == '~' && pat.len() >= 2 {
        return text.first() == Some(&pat[1]) && wildcard_match_prefix(&pat[2..], &text[1..]);
    }
    if pat[0] == '?' {
        return !text.is_empty() && wildcard_match_prefix(&pat[1..], &text[1..]);
    }
    text.first() == Some(&pat[0]) && wildcard_match_prefix(&pat[1..], &text[1..])
}
