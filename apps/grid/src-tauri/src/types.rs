use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashMap;
use thiserror::Error;
use veltro_core::CoreError;
use veltro_formula::{
    CellStyle, CurrencySymbol, DateFormat, EngineError, HorizontalAlign, NumberFormat, Value,
    ValueType, VerticalAlign,
};
use veltro_ooxml::{
    CellBorders, CellHAlign, CellStyle as OoxmlCellStyle, CellVAlign, ChartSpec, OoxmlError,
};
use veltro_pdf::PdfError;

#[derive(Debug, Error)]
pub enum GridBackendError {
    #[error("Çekirdek hatası: {0}")]
    Core(#[from] CoreError),
    #[error("Tablo motoru hatası: {0}")]
    Engine(#[from] EngineError),
    #[error("Dosya biçimi hatası: {0}")]
    Ooxml(#[from] OoxmlError),
    #[error("PDF dışa aktarma hatası: {0}")]
    Pdf(#[from] PdfError),
    #[error("Serileştirme hatası: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("İşlem hatası: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Message(String),
}

impl From<GridBackendError> for String {
    fn from(err: GridBackendError) -> Self {
        err.to_string()
    }
}

pub fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CellStyleDto {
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
    pub borders: CellBorders,
}

impl Default for CellStyleDto {
    fn default() -> Self {
        Self::from_parts(&CellStyle::default(), &CellBorders::default())
    }
}

impl CellStyleDto {
    pub fn from_parts(style: &CellStyle, borders: &CellBorders) -> Self {
        Self {
            font_family: style.font_family.clone(),
            font_size: style.font_size,
            bold: style.bold,
            italic: style.italic,
            underline: style.underline,
            text_color: style.text_color.clone(),
            fill_color: style.fill_color.clone(),
            h_align: style.h_align,
            v_align: style.v_align,
            wrap_text: style.wrap_text,
            number_format: style.number_format.clone(),
            borders: borders.clone(),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct StylePatch {
    pub font_family: Option<String>,
    pub font_size: Option<f32>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub text_color: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub fill_color: Option<Option<String>>,
    pub h_align: Option<HorizontalAlign>,
    pub v_align: Option<VerticalAlign>,
    pub wrap_text: Option<bool>,
    pub number_format: Option<NumberFormat>,
    pub borders: Option<CellBorders>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GridCellDto {
    pub row: u32,
    pub col: u32,
    pub raw: String,
    pub display: String,
    pub value: Value,
    pub value_type: ValueType,
    pub is_error: bool,
    pub style: CellStyleDto,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CellRangeDto {
    pub start_row: u32,
    pub start_col: u32,
    pub end_row: u32,
    pub end_col: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ActiveFilterState {
    pub header_row: u32,
    pub start_col: u32,
    pub end_col: u32,
    pub end_row: u32,
    pub col_filters: HashMap<u32, Vec<String>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SheetMeta {
    pub name: String,
    pub freeze_rows: u32,
    pub freeze_cols: u32,
    pub col_widths: HashMap<u32, f64>,
    pub row_heights: HashMap<u32, f64>,
    pub merges: Vec<CellRangeDto>,
    pub charts: Vec<ChartSpec>,
    pub hidden_rows: Vec<u32>,
    pub active_filter: Option<ActiveFilterState>,
    pub used_max_row: u32,
    pub used_max_col: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WorkbookMeta {
    pub sheets: Vec<SheetMeta>,
    pub active_sheet: usize,
    pub dirty: bool,
    pub file_path: Option<String>,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CellMutationResult {
    pub meta: WorkbookMeta,
    pub cells: Vec<GridCellDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CellEdit {
    pub row: u32,
    pub col: u32,
    pub raw: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SelectionStats {
    pub count: usize,
    pub numeric_count: usize,
    pub sum: f64,
    pub average: Option<f64>,
    pub min: Option<f64>,
    pub max: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChartSeries {
    pub name: String,
    pub values: Vec<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChartDataPayload {
    pub range: String,
    pub categories: Vec<String>,
    pub series: Vec<ChartSeries>,
}

pub fn number_format_to_ooxml(fmt: &NumberFormat) -> Option<String> {
    match fmt {
        NumberFormat::General => None,
        NumberFormat::Number {
            decimals,
            thousands_sep,
        } => {
            let dec = if *decimals > 0 {
                format!(".{}", "0".repeat(*decimals as usize))
            } else {
                String::new()
            };
            if *thousands_sep {
                Some(format!("#,##0{dec}"))
            } else {
                Some(format!("0{dec}"))
            }
        }
        NumberFormat::Currency { symbol, decimals } => {
            let dec = if *decimals > 0 {
                format!(".{}", "0".repeat(*decimals as usize))
            } else {
                String::new()
            };
            Some(format!("{}#,##0{}", symbol.symbol(), dec))
        }
        NumberFormat::Percentage { decimals } => {
            let dec = if *decimals > 0 {
                format!(".{}", "0".repeat(*decimals as usize))
            } else {
                String::new()
            };
            Some(format!("0{dec}%"))
        }
        NumberFormat::Date { format } => Some(match format {
            DateFormat::DdMmYyyyDot => "dd.mm.yyyy".to_string(),
            DateFormat::YyyyMmDd => "yyyy-mm-dd".to_string(),
            DateFormat::MmDdYyyy => "mm/dd/yyyy".to_string(),
            DateFormat::DdMmYyyySlash => "dd/mm/yyyy".to_string(),
            DateFormat::DateTimeDot => "dd.mm.yyyy hh:mm".to_string(),
        }),
        NumberFormat::Scientific { decimals } => {
            let dec = if *decimals > 0 {
                format!(".{}", "0".repeat(*decimals as usize))
            } else {
                String::new()
            };
            Some(format!("0{dec}E+00"))
        }
    }
}

pub fn ooxml_to_number_format(raw: Option<&str>) -> NumberFormat {
    let Some(fmt) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return NumberFormat::General;
    };
    if fmt.eq_ignore_ascii_case("General") || fmt == "@" {
        return NumberFormat::General;
    }

    let lower = fmt.to_ascii_lowercase();
    if lower.contains("dd") || lower.contains("yyyy") || lower.contains("mm") && !fmt.contains('#') {
        if lower.contains("hh:mm") {
            return NumberFormat::Date {
                format: DateFormat::DateTimeDot,
            };
        }
        if lower.starts_with("yyyy") {
            return NumberFormat::Date {
                format: DateFormat::YyyyMmDd,
            };
        }
        if lower.starts_with("mm/") {
            return NumberFormat::Date {
                format: DateFormat::MmDdYyyy,
            };
        }
        if lower.contains('/') {
            return NumberFormat::Date {
                format: DateFormat::DdMmYyyySlash,
            };
        }
        return NumberFormat::Date {
            format: DateFormat::DdMmYyyyDot,
        };
    }

    if fmt.ends_with('%') {
        let decimals = count_decimals(fmt.trim_end_matches('%'));
        return NumberFormat::Percentage { decimals };
    }

    for (prefix, symbol) in [
        ("₺", CurrencySymbol::Try),
        ("$", CurrencySymbol::Usd),
        ("€", CurrencySymbol::Eur),
    ] {
        if fmt.contains(prefix) {
            let decimals = count_decimals(fmt);
            return NumberFormat::Currency { symbol, decimals };
        }
    }

    if lower.contains("e+") || lower.contains("e-") {
        let before_e = fmt.split(['e', 'E']).next().unwrap_or("0");
        return NumberFormat::Scientific {
            decimals: count_decimals(before_e),
        };
    }

    if fmt.contains('0') || fmt.contains('#') {
        return NumberFormat::Number {
            decimals: count_decimals(fmt),
            thousands_sep: fmt.contains(','),
        };
    }

    NumberFormat::General
}

fn count_decimals(pat: &str) -> u8 {
    let clean = pat.split(';').next().unwrap_or(pat);
    if let Some((_, frac)) = clean.split_once('.') {
        frac.chars().filter(|&c| c == '0' || c == '#').count().min(15) as u8
    } else {
        0
    }
}

pub fn formula_style_to_ooxml(style: &CellStyle, borders: &CellBorders) -> OoxmlCellStyle {
    OoxmlCellStyle {
        font_family: Some(style.font_family.clone()),
        font_size_pt: Some(f64::from(style.font_size)),
        bold: style.bold,
        italic: style.italic,
        underline: style.underline,
        text_color: style.text_color.clone(),
        fill_color: style.fill_color.clone(),
        h_align: match style.h_align {
            HorizontalAlign::General => CellHAlign::General,
            HorizontalAlign::Left => CellHAlign::Left,
            HorizontalAlign::Center => CellHAlign::Center,
            HorizontalAlign::Right => CellHAlign::Right,
        },
        v_align: match style.v_align {
            VerticalAlign::Top => CellVAlign::Top,
            VerticalAlign::Middle => CellVAlign::Middle,
            VerticalAlign::Bottom => CellVAlign::Bottom,
        },
        number_format: number_format_to_ooxml(&style.number_format),
        borders: borders.clone(),
    }
}

pub fn ooxml_style_to_formula(style: &OoxmlCellStyle) -> (CellStyle, CellBorders) {
    let f_style = CellStyle {
        font_family: style
            .font_family
            .clone()
            .unwrap_or_else(|| "Calibri".to_string()),
        font_size: style.font_size_pt.unwrap_or(11.0) as f32,
        bold: style.bold,
        italic: style.italic,
        underline: style.underline,
        text_color: style.text_color.clone(),
        fill_color: style.fill_color.clone(),
        h_align: match style.h_align {
            CellHAlign::General => HorizontalAlign::General,
            CellHAlign::Left => HorizontalAlign::Left,
            CellHAlign::Center => HorizontalAlign::Center,
            CellHAlign::Right => HorizontalAlign::Right,
        },
        v_align: match style.v_align {
            CellVAlign::Top => VerticalAlign::Top,
            CellVAlign::Middle => VerticalAlign::Middle,
            CellVAlign::Bottom => VerticalAlign::Bottom,
        },
        wrap_text: false,
        number_format: ooxml_to_number_format(style.number_format.as_deref()),
    };
    (f_style, style.borders.clone())
}
