//! Shared Intermediate Representation (IR) models for Veltro Office
//! (`WordDocument`, `Workbook`, and `Presentation`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ============================================================================
// Common / Word Document Types
// ============================================================================

/// Standard paper sizes supported by Veltro Write and PDF export.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum PageSize {
    #[default]
    A4,
    Letter,
}

impl PageSize {
    /// Returns `(width_mm, height_mm)` in portrait orientation.
    pub fn dimensions_mm(self) -> (f64, f64) {
        match self {
            PageSize::A4 => (210.0, 297.0),
            PageSize::Letter => (215.9, 279.4),
        }
    }
}

/// Page orientation.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Orientation {
    #[default]
    Portrait,
    Landscape,
}

/// Page geometry and margin setup (millimeters).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct PageSetup {
    pub size: PageSize,
    pub orientation: Orientation,
    pub margin_top_mm: f64,
    pub margin_bottom_mm: f64,
    pub margin_left_mm: f64,
    pub margin_right_mm: f64,
}

impl Default for PageSetup {
    fn default() -> Self {
        Self {
            size: PageSize::A4,
            orientation: Orientation::Portrait,
            margin_top_mm: 25.4,
            margin_bottom_mm: 25.4,
            margin_left_mm: 25.4,
            margin_right_mm: 25.4,
        }
    }
}

impl PageSetup {
    /// Effective `(width_mm, height_mm)` taking orientation into account.
    pub fn effective_dimensions_mm(&self) -> (f64, f64) {
        let (w, h) = self.size.dimensions_mm();
        match self.orientation {
            Orientation::Portrait => (w, h),
            Orientation::Landscape => (h, w),
        }
    }
}

/// Horizontal text alignment.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
    Justify,
}

/// Styled span of text within a paragraph, list item, or table cell.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct TextRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub font_family: Option<String>,
    pub font_size_pt: Option<f64>,
    /// Hex color string such as `"#111827"` or `"111827"`.
    pub color: Option<String>,
    /// Hex highlight background color string.
    pub highlight: Option<String>,
}

impl TextRun {
    /// Convenience constructor for a plain text run.
    pub fn plain(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            ..Default::default()
        }
    }
}

/// A single cell inside a Word document table.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct DocTableCell {
    pub runs: Vec<TextRun>,
    pub align: TextAlign,
    pub background: Option<String>,
}

impl DocTableCell {
    /// Convenience constructor for a cell with plain text.
    pub fn plain(text: impl Into<String>) -> Self {
        Self {
            runs: vec![TextRun::plain(text)],
            ..Default::default()
        }
    }
}

/// A row inside a Word document table.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct DocTableRow {
    pub cells: Vec<DocTableCell>,
    pub is_header: bool,
}

/// Block-level content element of a `WordDocument`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum DocBlock {
    Paragraph {
        heading_level: Option<u8>,
        align: TextAlign,
        line_spacing: f64,
        runs: Vec<TextRun>,
    },
    BulletList {
        items: Vec<Vec<TextRun>>,
    },
    OrderedList {
        items: Vec<Vec<TextRun>>,
    },
    Table {
        rows: Vec<DocTableRow>,
    },
    Image {
        data_base64: String,
        mime: String,
        width_px: u32,
        height_px: u32,
        alt: String,
    },
    PageBreak,
}

/// Complete representation of a Veltro Write / `.docx` document.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct WordDocument {
    pub page_setup: PageSetup,
    pub header_text: String,
    pub footer_text: String,
    pub show_page_numbers: bool,
    pub blocks: Vec<DocBlock>,
}

// ============================================================================
// Spreadsheet / Workbook Types
// ============================================================================

/// Horizontal alignment for spreadsheet cells.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum CellHAlign {
    #[default]
    General,
    Left,
    Center,
    Right,
}

/// Vertical alignment for spreadsheet cells.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum CellVAlign {
    Top,
    #[default]
    Middle,
    Bottom,
}

/// Border flags and optional color for a spreadsheet cell.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[serde(default)]
pub struct CellBorders {
    pub top: bool,
    pub bottom: bool,
    pub left: bool,
    pub right: bool,
    pub color: Option<String>,
}

/// Formatting metadata for a spreadsheet cell.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct CellStyle {
    pub font_family: Option<String>,
    pub font_size_pt: Option<f64>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub text_color: Option<String>,
    pub fill_color: Option<String>,
    pub h_align: CellHAlign,
    pub v_align: CellVAlign,
    pub number_format: Option<String>,
    pub borders: CellBorders,
}

/// Single populated or styled cell at `(row, col)` (0-based).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct CellRecord {
    pub row: u32,
    pub col: u32,
    /// Raw user input: formula starting with `=` or literal text/number/bool.
    pub raw: String,
    pub style: CellStyle,
}

/// Rectangular inclusive range of cells (0-based coordinates).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(default)]
pub struct CellRange {
    pub start_row: u32,
    pub start_col: u32,
    pub end_row: u32,
    pub end_col: u32,
}

/// Supported chart types in Veltro Grid.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ChartType {
    #[default]
    Bar,
    Line,
    Pie,
}

/// Embedded chart specification on a worksheet.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct ChartSpec {
    pub id: String,
    pub chart_type: ChartType,
    pub title: String,
    pub data_range: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Single worksheet inside a `Workbook`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct SheetData {
    pub name: String,
    pub cells: Vec<CellRecord>,
    pub merges: Vec<CellRange>,
    pub col_widths: HashMap<u32, f64>,
    pub row_heights: HashMap<u32, f64>,
    pub freeze_rows: u32,
    pub freeze_cols: u32,
    pub charts: Vec<ChartSpec>,
}

/// Complete representation of a Veltro Grid / `.xlsx` workbook.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Workbook {
    pub sheets: Vec<SheetData>,
    pub active_sheet: usize,
}

// ============================================================================
// Presentation / Deck Types
// ============================================================================

/// Slide canvas aspect ratio.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum AspectRatio {
    #[default]
    Ratio16x9,
    Ratio4x3,
}

impl AspectRatio {
    /// Returns `(width_pt, height_pt)` standard slide dimensions in points.
    /// 16:9 = 960x540 pt (13.333" x 7.5"), 4:3 = 720x540 pt (10" x 7.5").
    pub fn dimensions_pt(self) -> (f64, f64) {
        match self {
            AspectRatio::Ratio16x9 => (960.0, 540.0),
            AspectRatio::Ratio4x3 => (720.0, 540.0),
        }
    }
}

/// Semantic layout hint for a slide.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum SlideLayout {
    Title,
    #[default]
    TitleAndContent,
    TwoColumn,
    SectionHeader,
    Blank,
}

/// Slide transition effect.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum SlideTransition {
    #[default]
    None,
    Fade,
    Slide,
}

/// Vector shape kinds available in Veltro Deck.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ShapeKind {
    #[default]
    Rect,
    RoundedRect,
    Ellipse,
    Triangle,
    Arrow,
    Line,
}

/// Text styling for slide text boxes and shapes.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct SlideTextStyle {
    pub font_family: Option<String>,
    pub font_size_pt: Option<f64>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub color: Option<String>,
    pub align: TextAlign,
}

/// Specific payload of a `SlideElement`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum SlideElementKind {
    TextBox {
        text: String,
        text_style: SlideTextStyle,
        fill: Option<String>,
        stroke: Option<String>,
    },
    Shape {
        shape_kind: ShapeKind,
        fill: Option<String>,
        stroke: Option<String>,
        stroke_width: f64,
        text: String,
        text_style: SlideTextStyle,
    },
    Image {
        data_base64: String,
        mime: String,
    },
    Table {
        rows: Vec<Vec<String>>,
        header_fill: Option<String>,
        cell_fill: Option<String>,
        text_color: Option<String>,
    },
}

/// Positioned visual element on a presentation slide.
/// Coordinates and dimensions are in points relative to the slide canvas.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SlideElement {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub z_index: i32,
    pub kind: SlideElementKind,
}

/// Single slide inside a `Presentation`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct SlideData {
    pub id: String,
    pub layout: SlideLayout,
    pub background_color: String,
    pub transition: SlideTransition,
    pub notes: String,
    pub elements: Vec<SlideElement>,
}

impl Default for SlideData {
    fn default() -> Self {
        Self {
            id: String::new(),
            layout: SlideLayout::TitleAndContent,
            background_color: "#FFFFFF".to_string(),
            transition: SlideTransition::None,
            notes: String::new(),
            elements: Vec::new(),
        }
    }
}

/// Complete representation of a Veltro Deck / `.pptx` presentation.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Presentation {
    pub aspect_ratio: AspectRatio,
    pub theme_id: String,
    pub slides: Vec<SlideData>,
}

impl Default for Presentation {
    fn default() -> Self {
        Self {
            aspect_ratio: AspectRatio::Ratio16x9,
            theme_id: "default".to_string(),
            slides: Vec::new(),
        }
    }
}
