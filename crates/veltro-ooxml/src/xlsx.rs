//! Pure Rust `.xlsx` (SpreadsheetML) reader and writer.

use crate::error::{OoxmlError, Result};
use crate::model::{
    CellBorders, CellHAlign, CellRange, CellRecord, CellStyle, CellVAlign, ChartSpec, ChartType,
    SheetData, Workbook,
};
use crate::xml_util::{
    attr_val, cell_ref, finish_xml_writer, new_compact_xml_writer, new_xml_writer,
    normalize_hex_color, ooxml_argb_hex, parse_cell_ref, parse_rels, read_zip_text,
    resolve_rel_target, write_empty, write_end, write_start, write_text_elem, write_zip_str,
};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use zip::{ZipArchive, ZipWriter};

fn is_xlsx_numeric(s: &str) -> bool {
    if s.is_empty() || s.trim() != s || s.starts_with('+') {
        return false;
    }
    let unsigned = s.strip_prefix('-').unwrap_or(s);
    if unsigned.len() > 1 && unsigned.starts_with('0') && !unsigned.starts_with("0.") {
        return false;
    }
    s.parse::<f64>().is_ok_and(|v| v.is_finite())
}

/// Read an `.xlsx` file from disk into a `Workbook`.
pub fn read_xlsx(path: &Path) -> Result<Workbook> {
    let bytes = fs::read(path)?;
    read_xlsx_bytes(&bytes)
}

/// Read an `.xlsx` byte slice into a `Workbook`.
pub fn read_xlsx_bytes(bytes: &[u8]) -> Result<Workbook> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;

    let wb_xml = read_zip_text(&mut archive, "xl/workbook.xml")?
        .ok_or_else(|| OoxmlError::InvalidFormat("missing xl/workbook.xml".into()))?;

    let rels = match read_zip_text(&mut archive, "xl/_rels/workbook.xml.rels")? {
        Some(xml) => parse_rels(&xml)?,
        None => HashMap::new(),
    };

    let shared_strings = match read_zip_text(&mut archive, "xl/sharedStrings.xml")? {
        Some(xml) => parse_shared_strings(&xml)?,
        None => Vec::new(),
    };

    let styles = match read_zip_text(&mut archive, "xl/styles.xml")? {
        Some(xml) => parse_styles_xml(&xml)?,
        None => vec![CellStyle::default()],
    };

    let (sheet_entries, active_sheet) = parse_workbook_xml(&wb_xml)?;

    let mut charts_by_sheet = match read_zip_text(&mut archive, "xl/veltro/charts.xml")? {
        Some(xml) => parse_veltro_charts(&xml)?,
        None => HashMap::new(),
    };

    let mut sheets = Vec::with_capacity(sheet_entries.len());
    for (idx, (name, rid)) in sheet_entries.into_iter().enumerate() {
        let sheet_path = rels
            .get(&rid)
            .map(|r| resolve_rel_target("xl/", &r.target))
            .unwrap_or_else(|| format!("xl/worksheets/sheet{}.xml", idx + 1));

        let sheet_xml = read_zip_text(&mut archive, &sheet_path)?
            .ok_or_else(|| OoxmlError::InvalidFormat(format!("missing {sheet_path}")))?;

        let mut sheet = parse_worksheet_xml(&sheet_xml, &name, &shared_strings, &styles)?;
        if let Some(charts) = charts_by_sheet.remove(&idx) {
            sheet.charts = charts;
        }
        sheets.push(sheet);
    }

    let clamped_active = if sheets.is_empty() {
        0
    } else {
        active_sheet.min(sheets.len() - 1)
    };

    Ok(Workbook {
        sheets,
        active_sheet: clamped_active,
    })
}

/// Write a `Workbook` to an `.xlsx` file on disk.
pub fn write_xlsx(wb: &Workbook, path: &Path) -> Result<()> {
    let bytes = write_xlsx_bytes(wb)?;
    fs::write(path, bytes)?;
    Ok(())
}

/// Serialize a `Workbook` into `.xlsx` ZIP bytes.
pub fn write_xlsx_bytes(wb: &Workbook) -> Result<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));

    let sheets: Vec<SheetData> = if wb.sheets.is_empty() {
        vec![SheetData {
            name: "Sayfa1".to_string(),
            ..Default::default()
        }]
    } else {
        wb.sheets.clone()
    };

    // Build shared string table & deduplicated style table
    let mut sst = SharedStringBuilder::default();
    let mut style_table = StyleTableBuilder::new();
    let has_charts = sheets.iter().any(|s| !s.charts.is_empty());

    // Pre-register styles and strings in deterministic order
    let mut sheet_cell_xfs: Vec<Vec<(u32, u32, usize)>> = Vec::with_capacity(sheets.len());
    for sheet in &sheets {
        let mut cell_xfs = Vec::with_capacity(sheet.cells.len());
        for cell in &sheet.cells {
            let xf_idx = style_table.intern(&cell.style);
            if !cell.raw.is_empty()
                && !cell.raw.starts_with('=')
                && !is_xlsx_numeric(&cell.raw)
                && !cell.raw.eq_ignore_ascii_case("TRUE")
                && !cell.raw.eq_ignore_ascii_case("FALSE")
            {
                sst.intern(&cell.raw);
            }
            cell_xfs.push((cell.row, cell.col, xf_idx));
        }
        sheet_cell_xfs.push(cell_xfs);
    }

    write_zip_str(
        &mut zip,
        "[Content_Types].xml",
        &build_xlsx_content_types(sheets.len(), has_charts)?,
    )?;
    write_zip_str(&mut zip, "_rels/.rels", &build_xlsx_root_rels()?)?;
    write_zip_str(
        &mut zip,
        "xl/_rels/workbook.xml.rels",
        &build_workbook_rels(sheets.len(), has_charts)?,
    )?;
    write_zip_str(
        &mut zip,
        "xl/workbook.xml",
        &build_workbook_xml(&sheets, wb.active_sheet)?,
    )?;
    write_zip_str(&mut zip, "xl/styles.xml", &style_table.build_xml()?)?;
    write_zip_str(&mut zip, "xl/sharedStrings.xml", &sst.build_xml()?)?;

    if has_charts {
        write_zip_str(
            &mut zip,
            "xl/veltro/charts.xml",
            &build_veltro_charts_xml(&sheets)?,
        )?;
    }

    for (idx, sheet) in sheets.iter().enumerate() {
        let path = format!("xl/worksheets/sheet{}.xml", idx + 1);
        let xml = build_worksheet_xml(sheet, idx == wb.active_sheet, &sst, &style_table)?;
        write_zip_str(&mut zip, &path, &xml)?;
    }

    let cursor = zip.finish()?;
    Ok(cursor.into_inner())
}

// ============================================================================
// Shared Strings & Styles Builders
// ============================================================================

#[derive(Default)]
struct SharedStringBuilder {
    strings: Vec<String>,
    index_by_str: HashMap<String, usize>,
}

impl SharedStringBuilder {
    fn intern(&mut self, s: &str) -> usize {
        if let Some(&idx) = self.index_by_str.get(s) {
            return idx;
        }
        let idx = self.strings.len();
        self.strings.push(s.to_string());
        self.index_by_str.insert(s.to_string(), idx);
        idx
    }

    fn get(&self, s: &str) -> Option<usize> {
        self.index_by_str.get(s).copied()
    }

    fn build_xml(&self) -> Result<String> {
        let mut w = new_compact_xml_writer()?;
        let count_s = self.strings.len().to_string();
        write_start(
            &mut w,
            "sst",
            &[
                (
                    "xmlns",
                    "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
                ),
                ("count", &count_s),
                ("uniqueCount", &count_s),
            ],
        )?;
        for s in &self.strings {
            write_start(&mut w, "si", &[])?;
            write_text_elem(&mut w, "t", &[("xml:space", "preserve")], s)?;
            write_end(&mut w, "si")?;
        }
        write_end(&mut w, "sst")?;
        finish_xml_writer(w)
    }
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct FontKey {
    family: String,
    size_half_pt_or_100: i64, // pt * 100
    bold: bool,
    italic: bool,
    underline: bool,
    color: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct BorderKey {
    top: bool,
    bottom: bool,
    left: bool,
    right: bool,
    color: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct XfKey {
    num_fmt_id: u32,
    font_id: usize,
    fill_id: usize,
    border_id: usize,
    h_align: u8,
    v_align: u8,
}

struct StyleTableBuilder {
    custom_num_fmts: Vec<(u32, String)>,
    num_fmt_map: HashMap<String, u32>,
    next_num_fmt_id: u32,

    fonts: Vec<FontKey>,
    font_map: HashMap<FontKey, usize>,

    fills: Vec<Option<String>>, // None = none, Some("__gray125__") = gray125, Some("#RRGGBB") = solid
    fill_map: HashMap<String, usize>,

    borders: Vec<BorderKey>,
    border_map: HashMap<BorderKey, usize>,

    xfs: Vec<XfKey>,
    xf_map: HashMap<XfKey, usize>,
}

impl StyleTableBuilder {
    fn new() -> Self {
        let default_font = FontKey {
            family: "Segoe UI".to_string(),
            size_half_pt_or_100: 1100,
            bold: false,
            italic: false,
            underline: false,
            color: None,
        };
        let mut font_map = HashMap::new();
        font_map.insert(default_font.clone(), 0);

        let default_border = BorderKey {
            top: false,
            bottom: false,
            left: false,
            right: false,
            color: None,
        };
        let mut border_map = HashMap::new();
        border_map.insert(default_border.clone(), 0);

        let default_xf = XfKey {
            num_fmt_id: 0,
            font_id: 0,
            fill_id: 0,
            border_id: 0,
            h_align: 0,
            v_align: 1,
        };
        let mut xf_map = HashMap::new();
        xf_map.insert(default_xf.clone(), 0);

        Self {
            custom_num_fmts: Vec::new(),
            num_fmt_map: HashMap::new(),
            next_num_fmt_id: 164,
            fonts: vec![default_font],
            font_map,
            fills: vec![None, Some("__gray125__".to_string())],
            fill_map: HashMap::new(),
            borders: vec![default_border],
            border_map,
            xfs: vec![default_xf],
            xf_map,
        }
    }

    fn intern(&mut self, style: &CellStyle) -> usize {
        let num_fmt_id = match style.number_format.as_deref() {
            None | Some("") | Some("General") => 0,
            Some(fmt) => {
                if let Some(&id) = self.num_fmt_map.get(fmt) {
                    id
                } else {
                    let id = self.next_num_fmt_id;
                    self.next_num_fmt_id += 1;
                    self.num_fmt_map.insert(fmt.to_string(), id);
                    self.custom_num_fmts.push((id, fmt.to_string()));
                    id
                }
            }
        };

        let fkey = FontKey {
            family: style
                .font_family
                .clone()
                .unwrap_or_else(|| "Segoe UI".to_string()),
            size_half_pt_or_100: (style.font_size_pt.unwrap_or(11.0) * 100.0).round() as i64,
            bold: style.bold,
            italic: style.italic,
            underline: style.underline,
            color: style.text_color.as_deref().and_then(normalize_hex_color),
        };
        let font_id = if let Some(&id) = self.font_map.get(&fkey) {
            id
        } else {
            let id = self.fonts.len();
            self.font_map.insert(fkey.clone(), id);
            self.fonts.push(fkey);
            id
        };

        let fill_id = match style.fill_color.as_deref().and_then(normalize_hex_color) {
            None => 0,
            Some(hex) => {
                if let Some(&id) = self.fill_map.get(&hex) {
                    id
                } else {
                    let id = self.fills.len();
                    self.fill_map.insert(hex.clone(), id);
                    self.fills.push(Some(hex));
                    id
                }
            }
        };

        let bkey = BorderKey {
            top: style.borders.top,
            bottom: style.borders.bottom,
            left: style.borders.left,
            right: style.borders.right,
            color: style.borders.color.as_deref().and_then(normalize_hex_color),
        };
        let border_id = if let Some(&id) = self.border_map.get(&bkey) {
            id
        } else {
            let id = self.borders.len();
            self.border_map.insert(bkey.clone(), id);
            self.borders.push(bkey);
            id
        };

        let h_align = match style.h_align {
            CellHAlign::General => 0,
            CellHAlign::Left => 1,
            CellHAlign::Center => 2,
            CellHAlign::Right => 3,
        };
        let v_align = match style.v_align {
            CellVAlign::Top => 0,
            CellVAlign::Middle => 1,
            CellVAlign::Bottom => 2,
        };

        let xkey = XfKey {
            num_fmt_id,
            font_id,
            fill_id,
            border_id,
            h_align,
            v_align,
        };
        if let Some(&id) = self.xf_map.get(&xkey) {
            id
        } else {
            let id = self.xfs.len();
            self.xf_map.insert(xkey.clone(), id);
            self.xfs.push(xkey);
            id
        }
    }

    fn xf_for(&self, style: &CellStyle) -> usize {
        let num_fmt_id = match style.number_format.as_deref() {
            None | Some("") | Some("General") => 0,
            Some(fmt) => self.num_fmt_map.get(fmt).copied().unwrap_or(0),
        };
        let fkey = FontKey {
            family: style
                .font_family
                .clone()
                .unwrap_or_else(|| "Segoe UI".to_string()),
            size_half_pt_or_100: (style.font_size_pt.unwrap_or(11.0) * 100.0).round() as i64,
            bold: style.bold,
            italic: style.italic,
            underline: style.underline,
            color: style.text_color.as_deref().and_then(normalize_hex_color),
        };
        let font_id = self.font_map.get(&fkey).copied().unwrap_or(0);
        let fill_id = style
            .fill_color
            .as_deref()
            .and_then(normalize_hex_color)
            .and_then(|h| self.fill_map.get(&h).copied())
            .unwrap_or(0);
        let bkey = BorderKey {
            top: style.borders.top,
            bottom: style.borders.bottom,
            left: style.borders.left,
            right: style.borders.right,
            color: style.borders.color.as_deref().and_then(normalize_hex_color),
        };
        let border_id = self.border_map.get(&bkey).copied().unwrap_or(0);
        let h_align = match style.h_align {
            CellHAlign::General => 0,
            CellHAlign::Left => 1,
            CellHAlign::Center => 2,
            CellHAlign::Right => 3,
        };
        let v_align = match style.v_align {
            CellVAlign::Top => 0,
            CellVAlign::Middle => 1,
            CellVAlign::Bottom => 2,
        };
        let xkey = XfKey {
            num_fmt_id,
            font_id,
            fill_id,
            border_id,
            h_align,
            v_align,
        };
        self.xf_map.get(&xkey).copied().unwrap_or(0)
    }

    fn build_xml(&self) -> Result<String> {
        let mut w = new_xml_writer()?;
        write_start(
            &mut w,
            "styleSheet",
            &[(
                "xmlns",
                "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
            )],
        )?;

        if !self.custom_num_fmts.is_empty() {
            let cnt = self.custom_num_fmts.len().to_string();
            write_start(&mut w, "numFmts", &[("count", &cnt)])?;
            for (id, code) in &self.custom_num_fmts {
                let id_s = id.to_string();
                write_empty(
                    &mut w,
                    "numFmt",
                    &[("numFmtId", &id_s), ("formatCode", code)],
                )?;
            }
            write_end(&mut w, "numFmts")?;
        }

        let font_cnt = self.fonts.len().to_string();
        write_start(&mut w, "fonts", &[("count", &font_cnt)])?;
        for f in &self.fonts {
            write_start(&mut w, "font", &[])?;
            if f.bold {
                write_empty(&mut w, "b", &[])?;
            }
            if f.italic {
                write_empty(&mut w, "i", &[])?;
            }
            if f.underline {
                write_empty(&mut w, "u", &[])?;
            }
            let sz_s = format!("{}", (f.size_half_pt_or_100 as f64) / 100.0);
            write_empty(&mut w, "sz", &[("val", &sz_s)])?;
            if let Some(ref c) = f.color {
                let argb = ooxml_argb_hex(c);
                write_empty(&mut w, "color", &[("rgb", &argb)])?;
            }
            write_empty(&mut w, "name", &[("val", &f.family)])?;
            write_end(&mut w, "font")?;
        }
        write_end(&mut w, "fonts")?;

        let fill_cnt = self.fills.len().to_string();
        write_start(&mut w, "fills", &[("count", &fill_cnt)])?;
        for fill in &self.fills {
            write_start(&mut w, "fill", &[])?;
            match fill.as_deref() {
                None => {
                    write_empty(&mut w, "patternFill", &[("patternType", "none")])?;
                }
                Some("__gray125__") => {
                    write_empty(&mut w, "patternFill", &[("patternType", "gray125")])?;
                }
                Some(hex) => {
                    write_start(&mut w, "patternFill", &[("patternType", "solid")])?;
                    let argb = ooxml_argb_hex(hex);
                    write_empty(&mut w, "fgColor", &[("rgb", &argb)])?;
                    write_empty(&mut w, "bgColor", &[("indexed", "64")])?;
                    write_end(&mut w, "patternFill")?;
                }
            }
            write_end(&mut w, "fill")?;
        }
        write_end(&mut w, "fills")?;

        let border_cnt = self.borders.len().to_string();
        write_start(&mut w, "borders", &[("count", &border_cnt)])?;
        for b in &self.borders {
            write_start(&mut w, "border", &[])?;
            let argb = b.color.as_deref().map(ooxml_argb_hex);
            for (tag, enabled) in [
                ("left", b.left),
                ("right", b.right),
                ("top", b.top),
                ("bottom", b.bottom),
            ] {
                if enabled {
                    write_start(&mut w, tag, &[("style", "thin")])?;
                    if let Some(ref c) = argb {
                        write_empty(&mut w, "color", &[("rgb", c)])?;
                    } else {
                        write_empty(&mut w, "color", &[("auto", "1")])?;
                    }
                    write_end(&mut w, tag)?;
                } else {
                    write_empty(&mut w, tag, &[])?;
                }
            }
            write_empty(&mut w, "diagonal", &[])?;
            write_end(&mut w, "border")?;
        }
        write_end(&mut w, "borders")?;

        write_start(&mut w, "cellStyleXfs", &[("count", "1")])?;
        write_empty(
            &mut w,
            "xf",
            &[
                ("numFmtId", "0"),
                ("fontId", "0"),
                ("fillId", "0"),
                ("borderId", "0"),
            ],
        )?;
        write_end(&mut w, "cellStyleXfs")?;

        let xf_cnt = self.xfs.len().to_string();
        write_start(&mut w, "cellXfs", &[("count", &xf_cnt)])?;
        for xf in &self.xfs {
            let nf = xf.num_fmt_id.to_string();
            let fi = xf.font_id.to_string();
            let fl = xf.fill_id.to_string();
            let bi = xf.border_id.to_string();
            let has_align = xf.h_align != 0 || xf.v_align != 1;
            let mut attrs = vec![
                ("numFmtId", nf.as_str()),
                ("fontId", fi.as_str()),
                ("fillId", fl.as_str()),
                ("borderId", bi.as_str()),
                ("xfId", "0"),
            ];
            if xf.num_fmt_id != 0 {
                attrs.push(("applyNumberFormat", "1"));
            }
            if xf.font_id != 0 {
                attrs.push(("applyFont", "1"));
            }
            if xf.fill_id != 0 {
                attrs.push(("applyFill", "1"));
            }
            if xf.border_id != 0 {
                attrs.push(("applyBorder", "1"));
            }
            if has_align {
                attrs.push(("applyAlignment", "1"));
            }

            if has_align {
                write_start(&mut w, "xf", &attrs)?;
                let mut al_attrs = Vec::new();
                if xf.h_align != 0 {
                    let h = match xf.h_align {
                        1 => "left",
                        2 => "center",
                        3 => "right",
                        _ => "general",
                    };
                    al_attrs.push(("horizontal", h));
                }
                let v = match xf.v_align {
                    0 => "top",
                    2 => "bottom",
                    _ => "center",
                };
                al_attrs.push(("vertical", v));
                write_empty(&mut w, "alignment", &al_attrs)?;
                write_end(&mut w, "xf")?;
            } else {
                write_empty(&mut w, "xf", &attrs)?;
            }
        }
        write_end(&mut w, "cellXfs")?;

        write_end(&mut w, "styleSheet")?;
        finish_xml_writer(w)
    }
}

// ============================================================================
// XML Builders
// ============================================================================

fn build_xlsx_content_types(sheet_count: usize, has_charts: bool) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "Types",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/content-types",
        )],
    )?;
    write_empty(
        &mut w,
        "Default",
        &[
            ("Extension", "rels"),
            (
                "ContentType",
                "application/vnd.openxmlformats-package.relationships+xml",
            ),
        ],
    )?;
    write_empty(
        &mut w,
        "Default",
        &[("Extension", "xml"), ("ContentType", "application/xml")],
    )?;
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/xl/workbook.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
            ),
        ],
    )?;
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/xl/styles.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
            ),
        ],
    )?;
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/xl/sharedStrings.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
            ),
        ],
    )?;
    for i in 1..=sheet_count {
        let part = format!("/xl/worksheets/sheet{i}.xml");
        write_empty(
            &mut w,
            "Override",
            &[
                ("PartName", &part),
                (
                    "ContentType",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
                ),
            ],
        )?;
    }
    if has_charts {
        write_empty(
            &mut w,
            "Override",
            &[
                ("PartName", "/xl/veltro/charts.xml"),
                ("ContentType", "application/xml"),
            ],
        )?;
    }
    write_end(&mut w, "Types")?;
    finish_xml_writer(w)
}

fn build_xlsx_root_rels() -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "Relationships",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/relationships",
        )],
    )?;
    write_empty(
        &mut w,
        "Relationship",
        &[
            ("Id", "rId1"),
            (
                "Type",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
            ),
            ("Target", "xl/workbook.xml"),
        ],
    )?;
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_workbook_rels(sheet_count: usize, has_charts: bool) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "Relationships",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/relationships",
        )],
    )?;
    for i in 1..=sheet_count {
        let rid = format!("rId{i}");
        let target = format!("worksheets/sheet{i}.xml");
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", &rid),
                (
                    "Type",
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
                ),
                ("Target", &target),
            ],
        )?;
    }
    let styles_rid = format!("rId{}", sheet_count + 1);
    write_empty(
        &mut w,
        "Relationship",
        &[
            ("Id", &styles_rid),
            (
                "Type",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
            ),
            ("Target", "styles.xml"),
        ],
    )?;
    let sst_rid = format!("rId{}", sheet_count + 2);
    write_empty(
        &mut w,
        "Relationship",
        &[
            ("Id", &sst_rid),
            (
                "Type",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings",
            ),
            ("Target", "sharedStrings.xml"),
        ],
    )?;
    if has_charts {
        let chart_rid = format!("rId{}", sheet_count + 3);
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", &chart_rid),
                (
                    "Type",
                    "http://schemas.veltro.office/relationships/charts",
                ),
                ("Target", "veltro/charts.xml"),
            ],
        )?;
    }
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_workbook_xml(sheets: &[SheetData], active_sheet: usize) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "workbook",
        &[
            (
                "xmlns",
                "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
            ),
            (
                "xmlns:r",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            ),
        ],
    )?;
    let active_tab = active_sheet.min(sheets.len().saturating_sub(1)).to_string();
    write_start(&mut w, "bookViews", &[])?;
    write_empty(&mut w, "workbookView", &[("activeTab", &active_tab)])?;
    write_end(&mut w, "bookViews")?;

    write_start(&mut w, "sheets", &[])?;
    for (idx, sheet) in sheets.iter().enumerate() {
        let sid = (idx + 1).to_string();
        let rid = format!("rId{}", idx + 1);
        write_empty(
            &mut w,
            "sheet",
            &[
                ("name", &sheet.name),
                ("sheetId", &sid),
                ("r:id", &rid),
            ],
        )?;
    }
    write_end(&mut w, "sheets")?;
    write_end(&mut w, "workbook")?;
    finish_xml_writer(w)
}

fn build_worksheet_xml(
    sheet: &SheetData,
    is_active: bool,
    sst: &SharedStringBuilder,
    style_table: &StyleTableBuilder,
) -> Result<String> {
    let mut w = new_compact_xml_writer()?;
    write_start(
        &mut w,
        "worksheet",
        &[
            (
                "xmlns",
                "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
            ),
            (
                "xmlns:r",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            ),
        ],
    )?;

    // Sheet views + freeze panes
    write_start(&mut w, "sheetViews", &[])?;
    let mut sv_attrs = vec![("workbookViewId", "0")];
    if is_active {
        sv_attrs.push(("tabSelected", "1"));
    }
    if sheet.freeze_rows > 0 || sheet.freeze_cols > 0 {
        write_start(&mut w, "sheetView", &sv_attrs)?;
        let x_split = sheet.freeze_cols.to_string();
        let y_split = sheet.freeze_rows.to_string();
        let top_left = cell_ref(sheet.freeze_rows, sheet.freeze_cols);
        let active_pane = match (sheet.freeze_cols > 0, sheet.freeze_rows > 0) {
            (true, true) => "bottomRight",
            (false, true) => "bottomLeft",
            (true, false) => "topRight",
            (false, false) => "topLeft",
        };
        let mut pane_attrs = Vec::new();
        if sheet.freeze_cols > 0 {
            pane_attrs.push(("xSplit", x_split.as_str()));
        }
        if sheet.freeze_rows > 0 {
            pane_attrs.push(("ySplit", y_split.as_str()));
        }
        pane_attrs.push(("topLeftCell", &top_left));
        pane_attrs.push(("activePane", active_pane));
        pane_attrs.push(("state", "frozen"));
        write_empty(&mut w, "pane", &pane_attrs)?;
        write_end(&mut w, "sheetView")?;
    } else {
        write_empty(&mut w, "sheetView", &sv_attrs)?;
    }
    write_end(&mut w, "sheetViews")?;

    // Column widths
    if !sheet.col_widths.is_empty() {
        let mut sorted_cols: BTreeMap<u32, f64> = BTreeMap::new();
        for (&col, &width) in &sheet.col_widths {
            sorted_cols.insert(col, width);
        }
        write_start(&mut w, "cols", &[])?;
        for (col, width) in sorted_cols {
            let c1 = (col + 1).to_string();
            let w_s = format!("{width:.2}");
            write_empty(
                &mut w,
                "col",
                &[
                    ("min", &c1),
                    ("max", &c1),
                    ("width", &w_s),
                    ("customWidth", "1"),
                ],
            )?;
        }
        write_end(&mut w, "cols")?;
    }

    // Group cells by row (sorted) and include rows that only have custom row_heights
    let mut rows_map: BTreeMap<u32, Vec<&CellRecord>> = BTreeMap::new();
    for cell in &sheet.cells {
        rows_map.entry(cell.row).or_default().push(cell);
    }
    for &row_idx in sheet.row_heights.keys() {
        rows_map.entry(row_idx).or_default();
    }

    write_start(&mut w, "sheetData", &[])?;
    for (row_idx, mut cells) in rows_map {
        cells.sort_by_key(|c| c.col);
        let r_s = (row_idx + 1).to_string();
        let mut row_attrs = vec![("r", r_s.as_str())];
        let ht_s;
        if let Some(&ht) = sheet.row_heights.get(&row_idx) {
            ht_s = format!("{ht:.2}");
            row_attrs.push(("ht", ht_s.as_str()));
            row_attrs.push(("customHeight", "1"));
        }

        if cells.is_empty() {
            write_empty(&mut w, "row", &row_attrs)?;
            continue;
        }

        write_start(&mut w, "row", &row_attrs)?;
        for cell in cells {
            let cref = cell_ref(cell.row, cell.col);
            let xf_idx = style_table.xf_for(&cell.style);
            let xf_s = xf_idx.to_string();
            let mut c_attrs = vec![("r", cref.as_str())];
            if xf_idx != 0 {
                c_attrs.push(("s", xf_s.as_str()));
            }

            if let Some(formula) = cell.raw.strip_prefix('=') {
                write_start(&mut w, "c", &c_attrs)?;
                write_text_elem(&mut w, "f", &[], formula)?;
                write_end(&mut w, "c")?;
            } else if cell.raw.is_empty() {
                write_empty(&mut w, "c", &c_attrs)?;
            } else if cell.raw.eq_ignore_ascii_case("TRUE") {
                c_attrs.push(("t", "b"));
                write_start(&mut w, "c", &c_attrs)?;
                write_text_elem(&mut w, "v", &[], "1")?;
                write_end(&mut w, "c")?;
            } else if cell.raw.eq_ignore_ascii_case("FALSE") {
                c_attrs.push(("t", "b"));
                write_start(&mut w, "c", &c_attrs)?;
                write_text_elem(&mut w, "v", &[], "0")?;
                write_end(&mut w, "c")?;
            } else if is_xlsx_numeric(&cell.raw) {
                write_start(&mut w, "c", &c_attrs)?;
                write_text_elem(&mut w, "v", &[], &cell.raw)?;
                write_end(&mut w, "c")?;
            } else if let Some(sst_idx) = sst.get(&cell.raw) {
                let idx_s = sst_idx.to_string();
                c_attrs.push(("t", "s"));
                write_start(&mut w, "c", &c_attrs)?;
                write_text_elem(&mut w, "v", &[], &idx_s)?;
                write_end(&mut w, "c")?;
            } else {
                c_attrs.push(("t", "inlineStr"));
                write_start(&mut w, "c", &c_attrs)?;
                write_start(&mut w, "is", &[])?;
                write_text_elem(&mut w, "t", &[("xml:space", "preserve")], &cell.raw)?;
                write_end(&mut w, "is")?;
                write_end(&mut w, "c")?;
            }
        }
        write_end(&mut w, "row")?;
    }
    write_end(&mut w, "sheetData")?;

    // Merges
    if !sheet.merges.is_empty() {
        let cnt = sheet.merges.len().to_string();
        write_start(&mut w, "mergeCells", &[("count", &cnt)])?;
        for m in &sheet.merges {
            let r = format!(
                "{}:{}",
                cell_ref(m.start_row, m.start_col),
                cell_ref(m.end_row, m.end_col)
            );
            write_empty(&mut w, "mergeCell", &[("ref", &r)])?;
        }
        write_end(&mut w, "mergeCells")?;
    }

    write_end(&mut w, "worksheet")?;
    finish_xml_writer(w)
}

fn build_veltro_charts_xml(sheets: &[SheetData]) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(&mut w, "veltroCharts", &[])?;
    for (sheet_idx, sheet) in sheets.iter().enumerate() {
        let si_s = sheet_idx.to_string();
        for ch in &sheet.charts {
            let ct = match ch.chart_type {
                ChartType::Bar => "Bar",
                ChartType::Line => "Line",
                ChartType::Pie => "Pie",
            };
            let x_s = ch.x.to_string();
            let y_s = ch.y.to_string();
            let w_s = ch.width.to_string();
            let h_s = ch.height.to_string();
            write_empty(
                &mut w,
                "chart",
                &[
                    ("sheetIdx", &si_s),
                    ("id", &ch.id),
                    ("chartType", ct),
                    ("title", &ch.title),
                    ("dataRange", &ch.data_range),
                    ("x", &x_s),
                    ("y", &y_s),
                    ("width", &w_s),
                    ("height", &h_s),
                ],
            )?;
        }
    }
    write_end(&mut w, "veltroCharts")?;
    finish_xml_writer(w)
}

// ============================================================================
// XML Parsers
// ============================================================================

fn parse_workbook_xml(xml: &str) -> Result<(Vec<(String, String)>, usize)> {
    let mut reader = Reader::from_str(xml);
    let mut sheets = Vec::new();
    let mut active_tab = 0usize;

    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) => match e.local_name().as_ref() {
                b"workbookView" => {
                    if let Some(v) = attr_val(&e, &reader, b"activeTab")? {
                        if let Ok(idx) = v.parse::<usize>() {
                            active_tab = idx;
                        }
                    }
                }
                b"sheet" => {
                    let name = attr_val(&e, &reader, b"name")?.unwrap_or_else(|| "Sheet".into());
                    let rid = attr_val(&e, &reader, b"id")?.unwrap_or_default();
                    sheets.push((name, rid));
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    Ok((sheets, active_tab))
}

fn parse_shared_strings(xml: &str) -> Result<Vec<String>> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut out = Vec::new();
    let mut in_si = false;
    let mut in_t = false;
    let mut cur = String::new();

    loop {
        match reader.read_event()? {
            Event::Start(e) => match e.local_name().as_ref() {
                b"si" => {
                    in_si = true;
                    cur.clear();
                }
                b"t" if in_si => {
                    in_t = true;
                }
                _ => {}
            },
            Event::Text(e) => {
                if in_si && in_t {
                    cur.push_str(&e.unescape()?);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"t" => in_t = false,
                b"si" => {
                    in_si = false;
                    out.push(std::mem::take(&mut cur));
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(out)
}

#[derive(Default, Clone)]
struct ParsedFont {
    family: Option<String>,
    size_pt: Option<f64>,
    bold: bool,
    italic: bool,
    underline: bool,
    color: Option<String>,
}

fn builtin_num_fmt(id: u32) -> Option<&'static str> {
    match id {
        0 => None,
        1 => Some("0"),
        2 => Some("0.00"),
        3 => Some("#,##0"),
        4 => Some("#,##0.00"),
        9 => Some("0%"),
        10 => Some("0.00%"),
        11 => Some("0.00E+00"),
        14 => Some("yyyy-mm-dd"),
        _ => None,
    }
}

fn parse_styles_xml(xml: &str) -> Result<Vec<CellStyle>> {
    let mut reader = Reader::from_str(xml);

    let mut num_fmts: HashMap<u32, String> = HashMap::new();
    let mut fonts: Vec<ParsedFont> = Vec::new();
    let mut fills: Vec<Option<String>> = Vec::new();
    let mut borders: Vec<CellBorders> = Vec::new();
    let mut styles: Vec<CellStyle> = Vec::new();

    let mut section = "";
    let mut cur_font = ParsedFont::default();
    let mut cur_fill: Option<String> = None;
    let mut cur_border = CellBorders::default();
    let mut cur_border_side = "";

    let mut in_cell_xfs = false;
    let mut cur_xf_style: Option<CellStyle> = None;

    loop {
        match reader.read_event()? {
            Event::Start(e) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"fonts" => section = "fonts",
                    b"fills" => section = "fills",
                    b"borders" => section = "borders",
                    b"cellXfs" => in_cell_xfs = true,
                    b"font" if section == "fonts" => cur_font = ParsedFont::default(),
                    b"fill" if section == "fills" => cur_fill = None,
                    b"border" if section == "borders" => cur_border = CellBorders::default(),
                    b"left" | b"right" | b"top" | b"bottom" if section == "borders" => {
                        let has_style = attr_val(&e, &reader, b"style")?
                            .map(|s| !s.is_empty() && s != "none")
                            .unwrap_or(false);
                        match local.as_ref() {
                            b"left" => {
                                cur_border.left = has_style;
                                cur_border_side = "left";
                            }
                            b"right" => {
                                cur_border.right = has_style;
                                cur_border_side = "right";
                            }
                            b"top" => {
                                cur_border.top = has_style;
                                cur_border_side = "top";
                            }
                            b"bottom" => {
                                cur_border.bottom = has_style;
                                cur_border_side = "bottom";
                            }
                            _ => {}
                        }
                    }
                    b"xf" if in_cell_xfs => {
                        cur_xf_style = Some(build_style_from_xf(
                            &e,
                            &reader,
                            &num_fmts,
                            &fonts,
                            &fills,
                            &borders,
                        )?);
                    }
                    b"alignment" if in_cell_xfs => {
                        if let Some(ref mut st) = cur_xf_style {
                            apply_alignment_attrs(&e, &reader, st)?;
                        }
                    }
                    _ => handle_style_leaf(
                        &e,
                        &reader,
                        section,
                        cur_border_side,
                        &mut num_fmts,
                        &mut cur_font,
                        &mut cur_fill,
                        &mut cur_border,
                    )?,
                }
            }
            Event::Empty(e) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"left" | b"right" | b"top" | b"bottom" if section == "borders" => {
                        let has_style = attr_val(&e, &reader, b"style")?
                            .map(|s| !s.is_empty() && s != "none")
                            .unwrap_or(false);
                        match local.as_ref() {
                            b"left" => cur_border.left = has_style,
                            b"right" => cur_border.right = has_style,
                            b"top" => cur_border.top = has_style,
                            b"bottom" => cur_border.bottom = has_style,
                            _ => {}
                        }
                    }
                    b"xf" if in_cell_xfs => {
                        styles.push(build_style_from_xf(
                            &e,
                            &reader,
                            &num_fmts,
                            &fonts,
                            &fills,
                            &borders,
                        )?);
                    }
                    b"alignment" if in_cell_xfs => {
                        if let Some(ref mut st) = cur_xf_style {
                            apply_alignment_attrs(&e, &reader, st)?;
                        }
                    }
                    _ => handle_style_leaf(
                        &e,
                        &reader,
                        section,
                        cur_border_side,
                        &mut num_fmts,
                        &mut cur_font,
                        &mut cur_fill,
                        &mut cur_border,
                    )?,
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"fonts" | b"fills" | b"borders" => section = "",
                b"cellXfs" => in_cell_xfs = false,
                b"font" if section == "fonts" => fonts.push(std::mem::take(&mut cur_font)),
                b"fill" if section == "fills" => fills.push(cur_fill.take()),
                b"border" if section == "borders" => {
                    borders.push(std::mem::take(&mut cur_border));
                }
                b"left" | b"right" | b"top" | b"bottom" if section == "borders" => {
                    cur_border_side = "";
                }
                b"xf" if in_cell_xfs => {
                    if let Some(st) = cur_xf_style.take() {
                        styles.push(st);
                    }
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    if styles.is_empty() {
        styles.push(CellStyle::default());
    }
    Ok(styles)
}

#[allow(clippy::too_many_arguments)]
fn handle_style_leaf(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    section: &str,
    cur_border_side: &str,
    num_fmts: &mut HashMap<u32, String>,
    cur_font: &mut ParsedFont,
    cur_fill: &mut Option<String>,
    cur_border: &mut CellBorders,
) -> Result<()> {
    let local = e.local_name();
    let tag = local.as_ref();

    if tag == b"numFmt" {
        if let (Some(id_s), Some(code)) = (
            attr_val(e, reader, b"numFmtId")?,
            attr_val(e, reader, b"formatCode")?,
        ) {
            if let Ok(id) = id_s.parse::<u32>() {
                num_fmts.insert(id, code);
            }
        }
        return Ok(());
    }

    match section {
        "fonts" => match tag {
            b"b" => cur_font.bold = true,
            b"i" => cur_font.italic = true,
            b"u" => {
                let on = attr_val(e, reader, b"val")?
                    .map(|v| !v.eq_ignore_ascii_case("none"))
                    .unwrap_or(true);
                cur_font.underline = on;
            }
            b"sz" => {
                if let Some(v) = attr_val(e, reader, b"val")? {
                    if let Ok(pt) = v.parse::<f64>() {
                        cur_font.size_pt = Some(pt);
                    }
                }
            }
            b"name" => {
                if let Some(v) = attr_val(e, reader, b"val")? {
                    cur_font.family = Some(v);
                }
            }
            b"color" => {
                if let Some(rgb) = attr_val(e, reader, b"rgb")? {
                    cur_font.color = normalize_hex_color(&rgb);
                }
            }
            _ => {}
        },
        "fills" => {
            if tag == b"fgColor" {
                if let Some(rgb) = attr_val(e, reader, b"rgb")? {
                    *cur_fill = normalize_hex_color(&rgb);
                }
            }
        }
        "borders" if tag == b"color" && !cur_border_side.is_empty() => {
            if let Some(rgb) = attr_val(e, reader, b"rgb")? {
                if cur_border.color.is_none() {
                    cur_border.color = normalize_hex_color(&rgb);
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn build_style_from_xf(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    num_fmts: &HashMap<u32, String>,
    fonts: &[ParsedFont],
    fills: &[Option<String>],
    borders: &[CellBorders],
) -> Result<CellStyle> {
    let nf_id = attr_val(e, reader, b"numFmtId")?
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0);
    let font_id = attr_val(e, reader, b"fontId")?
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let fill_id = attr_val(e, reader, b"fillId")?
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let border_id = attr_val(e, reader, b"borderId")?
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);

    let font = if font_id == 0 {
        ParsedFont::default()
    } else {
        fonts.get(font_id).cloned().unwrap_or_default()
    };
    let fill = fills.get(fill_id).cloned().flatten();
    let border = borders.get(border_id).cloned().unwrap_or_default();
    let number_format = num_fmts
        .get(&nf_id)
        .cloned()
        .or_else(|| builtin_num_fmt(nf_id).map(|s| s.to_string()));

    Ok(CellStyle {
        font_family: font.family,
        font_size_pt: font.size_pt,
        bold: font.bold,
        italic: font.italic,
        underline: font.underline,
        text_color: font.color,
        fill_color: fill,
        h_align: CellHAlign::General,
        v_align: CellVAlign::Middle,
        number_format,
        borders: border,
    })
}

fn apply_alignment_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    st: &mut CellStyle,
) -> Result<()> {
    if let Some(h) = attr_val(e, reader, b"horizontal")? {
        st.h_align = match h.as_str() {
            "left" => CellHAlign::Left,
            "center" => CellHAlign::Center,
            "right" => CellHAlign::Right,
            _ => CellHAlign::General,
        };
    }
    if let Some(v) = attr_val(e, reader, b"vertical")? {
        st.v_align = match v.as_str() {
            "top" => CellVAlign::Top,
            "bottom" => CellVAlign::Bottom,
            _ => CellVAlign::Middle,
        };
    }
    Ok(())
}

fn parse_worksheet_xml(
    xml: &str,
    name: &str,
    shared_strings: &[String],
    styles: &[CellStyle],
) -> Result<SheetData> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut sheet = SheetData {
        name: name.to_string(),
        ..Default::default()
    };

    let mut in_cell = false;
    let mut cur_row = 0u32;
    let mut cur_col = 0u32;
    let mut cur_type = String::new();
    let mut cur_style_idx = 0usize;
    let mut cur_formula: Option<String> = None;
    let mut cur_val: Option<String> = None;
    let mut in_f = false;
    let mut in_v = false;
    let mut in_is_t = false;
    let mut text_buf = String::new();

    loop {
        match reader.read_event()? {
            Event::Start(e) => match e.local_name().as_ref() {
                b"pane" => parse_pane_attrs(&e, &reader, &mut sheet)?,
                b"col" => parse_col_attrs(&e, &reader, &mut sheet)?,
                b"row" => parse_row_attrs(&e, &reader, &mut sheet)?,
                b"mergeCell" => parse_merge_attrs(&e, &reader, &mut sheet)?,
                b"c" => {
                    in_cell = true;
                    cur_formula = None;
                    cur_val = None;
                    cur_type = attr_val(&e, &reader, b"t")?.unwrap_or_default();
                    cur_style_idx = attr_val(&e, &reader, b"s")?
                        .and_then(|s| s.parse::<usize>().ok())
                        .unwrap_or(0);
                    if let Some(r_str) = attr_val(&e, &reader, b"r")? {
                        if let Some((r, c)) = parse_cell_ref(&r_str) {
                            cur_row = r;
                            cur_col = c;
                        }
                    }
                }
                b"f" if in_cell => {
                    in_f = true;
                    text_buf.clear();
                }
                b"v" if in_cell => {
                    in_v = true;
                    text_buf.clear();
                }
                b"t" if in_cell => {
                    in_is_t = true;
                    text_buf.clear();
                }
                _ => {}
            },
            Event::Empty(e) => match e.local_name().as_ref() {
                b"pane" => parse_pane_attrs(&e, &reader, &mut sheet)?,
                b"col" => parse_col_attrs(&e, &reader, &mut sheet)?,
                b"row" => parse_row_attrs(&e, &reader, &mut sheet)?,
                b"mergeCell" => parse_merge_attrs(&e, &reader, &mut sheet)?,
                b"c" => {
                    let s_idx = attr_val(&e, &reader, b"s")?
                        .and_then(|s| s.parse::<usize>().ok())
                        .unwrap_or(0);
                    if s_idx != 0 {
                        if let Some(r_str) = attr_val(&e, &reader, b"r")? {
                            if let Some((r, c)) = parse_cell_ref(&r_str) {
                                sheet.cells.push(CellRecord {
                                    row: r,
                                    col: c,
                                    raw: String::new(),
                                    style: styles.get(s_idx).cloned().unwrap_or_default(),
                                });
                            }
                        }
                    }
                }
                _ => {}
            },
            Event::Text(e) => {
                if in_f || in_v || in_is_t {
                    text_buf.push_str(&e.unescape()?);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"f" if in_f => {
                    in_f = false;
                    cur_formula = Some(std::mem::take(&mut text_buf));
                }
                b"v" if in_v => {
                    in_v = false;
                    cur_val = Some(std::mem::take(&mut text_buf));
                }
                b"t" if in_is_t => {
                    in_is_t = false;
                    cur_val = Some(std::mem::take(&mut text_buf));
                }
                b"c" if in_cell => {
                    in_cell = false;
                    let raw = if let Some(f) = cur_formula.take() {
                        format!("={f}")
                    } else if cur_type == "s" {
                        cur_val
                            .take()
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .and_then(|idx| shared_strings.get(idx).cloned())
                            .unwrap_or_default()
                    } else if cur_type == "b" {
                        match cur_val.as_deref().map(str::trim) {
                            Some("1") | Some("true") | Some("TRUE") => "TRUE".to_string(),
                            _ => "FALSE".to_string(),
                        }
                    } else {
                        cur_val.take().unwrap_or_default()
                    };

                    if !raw.is_empty() || cur_style_idx != 0 {
                        sheet.cells.push(CellRecord {
                            row: cur_row,
                            col: cur_col,
                            raw,
                            style: styles.get(cur_style_idx).cloned().unwrap_or_default(),
                        });
                    }
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    Ok(sheet)
}

fn parse_pane_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    sheet: &mut SheetData,
) -> Result<()> {
    let state = attr_val(e, reader, b"state")?;
    if state.as_deref() == Some("frozen") || state.as_deref() == Some("frozenSplit") {
        if let Some(x) = attr_val(e, reader, b"xSplit")?.and_then(|s| s.parse::<f64>().ok()) {
            sheet.freeze_cols = x.round().max(0.0) as u32;
        }
        if let Some(y) = attr_val(e, reader, b"ySplit")?.and_then(|s| s.parse::<f64>().ok()) {
            sheet.freeze_rows = y.round().max(0.0) as u32;
        }
    }
    Ok(())
}

fn parse_col_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    sheet: &mut SheetData,
) -> Result<()> {
    let custom = attr_val(e, reader, b"customWidth")?.as_deref() == Some("1");
    if !custom {
        // Still allow explicit width if width attribute is present
        if attr_val(e, reader, b"width")?.is_none() {
            return Ok(());
        }
    }
    if let (Some(min_c), Some(max_c), Some(width)) = (
        attr_val(e, reader, b"min")?.and_then(|s| s.parse::<u32>().ok()),
        attr_val(e, reader, b"max")?.and_then(|s| s.parse::<u32>().ok()),
        attr_val(e, reader, b"width")?.and_then(|s| s.parse::<f64>().ok()),
    ) {
        for c in min_c..=max_c.min(min_c + 100) {
            if c > 0 {
                sheet.col_widths.insert(c - 1, width);
            }
        }
    }
    Ok(())
}

fn parse_row_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    sheet: &mut SheetData,
) -> Result<()> {
    if let (Some(r), Some(ht)) = (
        attr_val(e, reader, b"r")?.and_then(|s| s.parse::<u32>().ok()),
        attr_val(e, reader, b"ht")?.and_then(|s| s.parse::<f64>().ok()),
    ) {
        if r > 0 {
            sheet.row_heights.insert(r - 1, ht);
        }
    }
    Ok(())
}

fn parse_merge_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    sheet: &mut SheetData,
) -> Result<()> {
    if let Some(ref_str) = attr_val(e, reader, b"ref")? {
        if let Some((a, b)) = ref_str.split_once(':') {
            if let (Some((sr, sc)), Some((er, ec))) = (parse_cell_ref(a), parse_cell_ref(b)) {
                sheet.merges.push(CellRange {
                    start_row: sr,
                    start_col: sc,
                    end_row: er,
                    end_col: ec,
                });
            }
        }
    }
    Ok(())
}

fn parse_veltro_charts(xml: &str) -> Result<HashMap<usize, Vec<ChartSpec>>> {
    let mut reader = Reader::from_str(xml);
    let mut map: HashMap<usize, Vec<ChartSpec>> = HashMap::new();

    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) if e.local_name().as_ref() == b"chart" => {
                let sheet_idx = attr_val(&e, &reader, b"sheetIdx")?
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0);
                let id = attr_val(&e, &reader, b"id")?.unwrap_or_default();
                let chart_type = match attr_val(&e, &reader, b"chartType")?.as_deref() {
                    Some("Line") => ChartType::Line,
                    Some("Pie") => ChartType::Pie,
                    _ => ChartType::Bar,
                };
                let title = attr_val(&e, &reader, b"title")?.unwrap_or_default();
                let data_range = attr_val(&e, &reader, b"dataRange")?.unwrap_or_default();
                let x = attr_val(&e, &reader, b"x")?
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.0);
                let y = attr_val(&e, &reader, b"y")?
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.0);
                let width = attr_val(&e, &reader, b"width")?
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(400.0);
                let height = attr_val(&e, &reader, b"height")?
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(260.0);
                map.entry(sheet_idx).or_default().push(ChartSpec {
                    id,
                    chart_type,
                    title,
                    data_range,
                    x,
                    y,
                    width,
                    height,
                });
            }
            Event::Eof => break,
            _ => {}
        }
    }

    Ok(map)
}
