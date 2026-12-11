//! Cell styling, Excel serial date conversion, and number formatting (including Turkish `₺`).

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use serde::{Deserialize, Serialize};

use crate::types::{format_general_number, Value};

/// Currency symbols supported by `NumberFormat::Currency`.
#[derive(Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum CurrencySymbol {
    Try,
    Usd,
    Eur,
    Custom(String),
}

impl CurrencySymbol {
    /// Returns the currency symbol string (`₺`, `$`, `€`, or custom).
    pub fn symbol(&self) -> &str {
        match self {
            CurrencySymbol::Try => "₺",
            CurrencySymbol::Usd => "$",
            CurrencySymbol::Eur => "€",
            CurrencySymbol::Custom(s) => s.as_str(),
        }
    }

    /// Returns `(thousands_sep, decimal_sep)` tailored for the currency.
    fn separators(&self) -> (char, char) {
        match self {
            CurrencySymbol::Try | CurrencySymbol::Eur => ('.', ','),
            CurrencySymbol::Usd | CurrencySymbol::Custom(_) => (',', '.'),
        }
    }
}

/// Supported date/time display formats.
#[derive(Copy, Clone, Debug, Default, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum DateFormat {
    /// Turkish standard `dd.mm.yyyy`
    #[default]
    DdMmYyyyDot,
    /// ISO `yyyy-mm-dd`
    YyyyMmDd,
    /// US `mm/dd/yyyy`
    MmDdYyyy,
    /// Slash `dd/mm/yyyy`
    DdMmYyyySlash,
    /// Turkish date + time `dd.mm.yyyy hh:mm`
    DateTimeDot,
}

/// Cell number format specification.
#[derive(Clone, Debug, Default, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum NumberFormat {
    #[default]
    General,
    Number {
        decimals: u8,
        thousands_sep: bool,
    },
    Currency {
        symbol: CurrencySymbol,
        decimals: u8,
    },
    Percentage {
        decimals: u8,
    },
    Date {
        format: DateFormat,
    },
    Scientific {
        decimals: u8,
    },
}

impl NumberFormat {
    pub fn try_currency(decimals: u8) -> Self {
        Self::Currency {
            symbol: CurrencySymbol::Try,
            decimals,
        }
    }

    pub fn usd_currency(decimals: u8) -> Self {
        Self::Currency {
            symbol: CurrencySymbol::Usd,
            decimals,
        }
    }

    pub fn eur_currency(decimals: u8) -> Self {
        Self::Currency {
            symbol: CurrencySymbol::Eur,
            decimals,
        }
    }
}

/// Horizontal alignment for a cell.
#[derive(Copy, Clone, Debug, Default, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum HorizontalAlign {
    #[default]
    General,
    Left,
    Center,
    Right,
}

/// Vertical alignment for a cell.
#[derive(Copy, Clone, Debug, Default, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum VerticalAlign {
    Top,
    Middle,
    #[default]
    Bottom,
}

/// Visual formatting properties of a spreadsheet cell.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CellStyle {
    pub font_family: String,
    pub font_size: f32,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub text_color: Option<String>,
    pub fill_color: Option<String>,
    pub h_align: HorizontalAlign,
    pub v_align: VerticalAlign,
    pub wrap_text: bool,
    pub number_format: NumberFormat,
}

impl Default for CellStyle {
    fn default() -> Self {
        Self {
            font_family: "Calibri".to_string(),
            font_size: 11.0,
            bold: false,
            italic: false,
            underline: false,
            text_color: None,
            fill_color: None,
            h_align: HorizontalAlign::General,
            v_align: VerticalAlign::Bottom,
            wrap_text: false,
            number_format: NumberFormat::General,
        }
    }
}

/// Converts a calendar `(year, month, day)` to an Excel 1900-based serial number.
/// Preserves Excel's 1900 leap-year bug (serial 60 = 1900-02-29, serial 61 = 1900-03-01).
pub fn ymd_to_excel_serial(year: i32, month: u32, day: u32) -> Option<f64> {
    if year == 1900 && month == 2 && day == 29 {
        return Some(60.0);
    }
    let date = NaiveDate::from_ymd_opt(year, month, day)?;
    let epoch = NaiveDate::from_ymd_opt(1899, 12, 30)?;
    let mut days = date.signed_duration_since(epoch).num_days();
    // Dates between 1900-01-01 and 1900-02-28 sit one day earlier in Excel because serial 60 is fake 1900-02-29.
    let feb_28_1900 = NaiveDate::from_ymd_opt(1900, 2, 28)?;
    let jan_1_1900 = NaiveDate::from_ymd_opt(1900, 1, 1)?;
    if date >= jan_1_1900 && date <= feb_28_1900 {
        days -= 1;
    }
    if days < 0 {
        return None;
    }
    Some(days as f64)
}

/// Converts an Excel 1900-based serial number into a `NaiveDateTime` (rounded to nearest second).
pub fn excel_serial_to_datetime(serial: f64) -> Option<NaiveDateTime> {
    if !serial.is_finite() || serial < 0.0 {
        return None;
    }
    let whole_days = serial.floor() as i64;
    let frac = serial - (whole_days as f64);
    let secs = (frac * 86_400.0).round() as u32;
    let (extra_day, secs_in_day) = if secs >= 86_400 { (1, 0) } else { (0, secs) };
    let total_days = whole_days + extra_day;

    let date = if total_days <= 59 {
        let base = NaiveDate::from_ymd_opt(1899, 12, 31)?;
        base.checked_add_signed(chrono::Duration::days(total_days))?
    } else if total_days == 60 {
        // Excel's fictitious 1900-02-29 maps safely to 1900-02-28 for NaiveDate.
        NaiveDate::from_ymd_opt(1900, 2, 28)?
    } else {
        let base = NaiveDate::from_ymd_opt(1899, 12, 30)?;
        base.checked_add_signed(chrono::Duration::days(total_days))?
    };

    let h = secs_in_day / 3600;
    let m = (secs_in_day % 3600) / 60;
    let s = secs_in_day % 60;
    let time = NaiveTime::from_hms_opt(h, m, s)?;
    Some(NaiveDateTime::new(date, time))
}

/// Converts a `NaiveDateTime` to an Excel serial number (including fractional day).
pub fn datetime_to_excel_serial(dt: NaiveDateTime) -> Option<f64> {
    let day_serial = ymd_to_excel_serial(dt.year(), dt.month(), dt.day())?;
    let secs = dt.time().num_seconds_from_midnight() as f64;
    Some(day_serial + secs / 86_400.0)
}

/// Formats a decimal number with configurable grouping and decimal separators.
pub fn format_decimal(
    value: f64,
    decimals: u8,
    thousands_sep: Option<char>,
    decimal_char: char,
) -> String {
    if !value.is_finite() {
        return "#NUM!".to_string();
    }
    let clean = if value == 0.0 { 0.0 } else { value };
    let negative = clean < 0.0;
    let abs_val = clean.abs();
    let d = decimals.min(15) as usize;
    let factor = 10f64.powi(d as i32);
    let rounded = (abs_val * factor).round() / factor;
    let raw = format!("{:.*}", d, rounded);

    let (int_part, frac_part) = match raw.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (raw.as_str(), None),
    };

    let grouped_int = if let Some(sep) = thousands_sep {
        insert_thousands_sep(int_part, sep)
    } else {
        int_part.to_string()
    };

    let mut out = String::new();
    if negative && rounded != 0.0 {
        out.push('-');
    }
    out.push_str(&grouped_int);
    if let Some(frac) = frac_part {
        if !frac.is_empty() {
            out.push(decimal_char);
            out.push_str(frac);
        }
    }
    out
}

fn insert_thousands_sep(digits: &str, sep: char) -> String {
    if digits.len() <= 3 {
        return digits.to_string();
    }
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    let len = digits.len();
    for (idx, ch) in digits.chars().enumerate() {
        if idx > 0 && (len - idx).is_multiple_of(3) {
            out.push(sep);
        }
        out.push(ch);
    }
    out
}

/// Formats an evaluated `Value` according to a `NumberFormat`.
pub fn format_value(value: &Value, fmt: &NumberFormat) -> String {
    match value {
        Value::Empty => String::new(),
        Value::Text(s) => s.clone(),
        Value::Bool(true) => "TRUE".to_string(),
        Value::Bool(false) => "FALSE".to_string(),
        Value::Error(e) => e.as_str().to_string(),
        Value::Number(n) => format_number(*n, fmt),
    }
}

/// Formats a numeric value using the given `NumberFormat`.
pub fn format_number(n: f64, fmt: &NumberFormat) -> String {
    if !n.is_finite() {
        return "#NUM!".to_string();
    }
    match fmt {
        NumberFormat::General => format_general_number(n),
        NumberFormat::Number {
            decimals,
            thousands_sep,
        } => format_decimal(n, *decimals, if *thousands_sep { Some(',') } else { None }, '.'),
        NumberFormat::Currency { symbol, decimals } => {
            let (thousands, decimal) = symbol.separators();
            let negative = n < 0.0;
            let abs_str = format_decimal(n.abs(), *decimals, Some(thousands), decimal);
            if negative && abs_str != "0" {
                format!("-{}{}", symbol.symbol(), abs_str)
            } else {
                format!("{}{}", symbol.symbol(), abs_str)
            }
        }
        NumberFormat::Percentage { decimals } => {
            let pct = n * 100.0;
            format!("{}%", format_decimal(pct, *decimals, None, '.'))
        }
        NumberFormat::Date { format } => {
            if let Some(dt) = excel_serial_to_datetime(n) {
                match format {
                    DateFormat::DdMmYyyyDot => format!("{:02}.{:02}.{:04}", dt.day(), dt.month(), dt.year()),
                    DateFormat::YyyyMmDd => format!("{:04}-{:02}-{:02}", dt.year(), dt.month(), dt.day()),
                    DateFormat::MmDdYyyy => format!("{:02}/{:02}/{:04}", dt.month(), dt.day(), dt.year()),
                    DateFormat::DdMmYyyySlash => format!("{:02}/{:02}/{:04}", dt.day(), dt.month(), dt.year()),
                    DateFormat::DateTimeDot => format!(
                        "{:02}.{:02}.{:04} {:02}:{:02}",
                        dt.day(),
                        dt.month(),
                        dt.year(),
                        dt.hour(),
                        dt.minute()
                    ),
                }
            } else {
                "#NUM!".to_string()
            }
        }
        NumberFormat::Scientific { decimals } => {
            let d = (*decimals).min(15) as usize;
            format!("{:.*E}", d, n)
        }
    }
}

/// Formats a value using an Excel-style format string for `TEXT(value, format_text)`.
pub fn format_with_pattern(value: &Value, pattern: &str) -> Option<String> {
    match value {
        Value::Error(_) => None,
        Value::Text(s) => Some(s.clone()),
        Value::Bool(b) => Some(if *b { "TRUE" } else { "FALSE" }.to_string()),
        Value::Empty => format_with_pattern(&Value::Number(0.0), pattern),
        Value::Number(n) => {
            let n = *n;
            if !n.is_finite() {
                return None;
            }
            let pat = pattern.trim();
            let lower = pat.to_ascii_lowercase();

            // Date / time patterns
            if lower.contains('y') || lower.contains('m') || lower.contains('d') || lower.contains('h') {
                let dt = excel_serial_to_datetime(n)?;
                let mut out = pat.to_string();
                let replacements = [
                    ("yyyy", format!("{:04}", dt.year())),
                    ("YYYY", format!("{:04}", dt.year())),
                    ("yy", format!("{:02}", dt.year() % 100)),
                    ("YY", format!("{:02}", dt.year() % 100)),
                    ("dd", format!("{:02}", dt.day())),
                    ("DD", format!("{:02}", dt.day())),
                    ("mm", format!("{:02}", dt.month())),
                    ("MM", format!("{:02}", dt.month())),
                    ("hh", format!("{:02}", dt.hour())),
                    ("HH", format!("{:02}", dt.hour())),
                    ("ss", format!("{:02}", dt.second())),
                    ("SS", format!("{:02}", dt.second())),
                ];
                // Handle hh:mm(:ss) minute token before month replacement if present
                if lower.contains("hh:mm") {
                    out = out
                        .replace("hh:mm", &format!("{:02}:{:02}", dt.hour(), dt.minute()))
                        .replace("HH:MM", &format!("{:02}:{:02}", dt.hour(), dt.minute()));
                }
                for (tok, val) in replacements {
                    out = out.replace(tok, &val);
                }
                return Some(out);
            }

            // Percentage patterns
            if pat.ends_with('%') {
                let core = pat.trim_end_matches('%');
                let decimals = count_pattern_decimals(core);
                return Some(format_number(n, &NumberFormat::Percentage { decimals }));
            }

            // Currency prefixes
            for (prefix, sym) in [
                ("₺", CurrencySymbol::Try),
                ("$", CurrencySymbol::Usd),
                ("€", CurrencySymbol::Eur),
            ] {
                if let Some(rest) = pat.strip_prefix(prefix) {
                    let decimals = count_pattern_decimals(rest);
                    return Some(format_number(
                        n,
                        &NumberFormat::Currency {
                            symbol: sym,
                            decimals,
                        },
                    ));
                }
            }

            // Scientific pattern
            if lower.contains("e+") || lower.contains("e-") {
                let before_e = pat.split(['e', 'E']).next().unwrap_or("0");
                let decimals = count_pattern_decimals(before_e);
                return Some(format_number(n, &NumberFormat::Scientific { decimals }));
            }

            // Standard numeric pattern (`0`, `0.00`, `#,##0`, `#,##0.00`)
            if pat.contains('0') || pat.contains('#') {
                let thousands = pat.contains(',');
                let decimals = count_pattern_decimals(pat);
                return Some(format_number(
                    n,
                    &NumberFormat::Number {
                        decimals,
                        thousands_sep: thousands,
                    },
                ));
            }

            Some(format_general_number(n))
        }
    }
}

fn count_pattern_decimals(pat: &str) -> u8 {
    if let Some((_, frac)) = pat.split_once('.') {
        frac.chars().filter(|&c| c == '0' || c == '#').count().min(15) as u8
    } else {
        0
    }
}
