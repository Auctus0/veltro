//! PDF exporter for `Workbook` (`veltro-ooxml` IR) + evaluated cell display map.

use std::collections::HashMap;
use std::path::Path;
use veltro_ooxml::{CellHAlign, CellRange, CellRecord, CellStyle, SheetData, Workbook};

use crate::canvas::{PT_PER_MM, PdfPage, Rgb, assemble_pdf, sanitize_line_text};
use crate::error::Result;
use crate::fonts::{FontBank, FontStyle};

const DEFAULT_COL_WIDTH_PT: f64 = 78.0;
const DEFAULT_ROW_HEIGHT_PT: f64 = 20.0;
const ROW_HEADER_WIDTH_PT: f64 = 34.0;
const COL_HEADER_HEIGHT_PT: f64 = 20.0;

/// Exports `wb` (using `evaluated_values` for formula cells) to an auto-paginated Unicode PDF.
pub fn export_workbook_pdf(
    wb: &Workbook,
    evaluated_values: &HashMap<(usize, u32, u32), String>,
    output_path: &Path,
) -> Result<()> {
    let bytes = render_workbook_pdf_bytes(wb, evaluated_values)?;
    veltro_core::AtomicWriter::write_bytes(output_path, &bytes)?;
    Ok(())
}

/// Renders `wb` to an in-memory `%PDF-1.7` byte buffer.
pub fn render_workbook_pdf_bytes(
    wb: &Workbook,
    evaluated_values: &HashMap<(usize, u32, u32), String>,
) -> Result<Vec<u8>> {
    let mut fonts = FontBank::load_system()?;

    // A4 Landscape (297mm x 210mm) provides ample horizontal room for spreadsheet columns.
    let page_w = 297.0 * PT_PER_MM;
    let page_h = 210.0 * PT_PER_MM;
    let margin = 28.0;
    let title_band_h = 26.0;
    let footer_band_h = 18.0;

    let grid_x = margin;
    let grid_top_y = page_h - margin - title_band_h;
    let grid_avail_w = page_w - margin * 2.0 - ROW_HEADER_WIDTH_PT;
    let grid_avail_h = grid_top_y - (margin + footer_band_h) - COL_HEADER_HEIGHT_PT;

    let mut pages = Vec::new();

    if wb.sheets.is_empty() {
        let mut page = PdfPage::new(page_w, page_h);
        page.draw_text(
            &mut fonts,
            margin,
            page_h - margin - 18.0,
            FontStyle::Bold,
            13.0,
            Rgb::new(0.10, 0.14, 0.20),
            false,
            false,
            "Boş Çalışma Kitabı",
        );
        pages.push(page);
        return assemble_pdf("Veltro Grid Çalışma Kitabı", pages, &fonts);
    }

    for (sheet_idx, sheet) in wb.sheets.iter().enumerate() {
        let (max_row, max_col) = compute_sheet_bounds(sheet, sheet_idx, evaluated_values);
        let col_chunks = paginate_ranges(0..=max_col, grid_avail_w, |c| resolve_col_width_pt(sheet, c));
        let row_chunks = paginate_ranges(0..=max_row, grid_avail_h, |r| resolve_row_height_pt(sheet, r));

        let cell_map: HashMap<(u32, u32), &CellRecord> = sheet
            .cells
            .iter()
            .map(|c| ((c.row, c.col), c))
            .collect();

        let total_sheet_pages = row_chunks.len() * col_chunks.len();
        let mut sheet_page_no = 0usize;

        for r_chunk in &row_chunks {
            for c_chunk in &col_chunks {
                sheet_page_no += 1;
                let mut page = PdfPage::new(page_w, page_h);

                // Sheet title bar
                let title = if total_sheet_pages > 1 {
                    format!(
                        "{} (Sayfa {}/{})",
                        sheet_display_name(sheet, sheet_idx),
                        sheet_page_no,
                        total_sheet_pages
                    )
                } else {
                    sheet_display_name(sheet, sheet_idx)
                };
                page.draw_text(
                    &mut fonts,
                    margin,
                    page_h - margin - 14.0,
                    FontStyle::Bold,
                    12.5,
                    Rgb::new(0.02, 0.45, 0.30),
                    false,
                    false,
                    &title,
                );

                // Subtle accent underline under sheet title
                page.draw_line(
                    margin,
                    grid_top_y + 6.0,
                    page_w - margin,
                    grid_top_y + 6.0,
                    Rgb::new(0.82, 0.86, 0.90),
                    0.8,
                );

                draw_grid_slice(
                    &mut page,
                    &mut fonts,
                    sheet,
                    sheet_idx,
                    &cell_map,
                    evaluated_values,
                    r_chunk,
                    c_chunk,
                    grid_x,
                    grid_top_y,
                );

                pages.push(page);
            }
        }
    }

    // Stamp global page numbers in footer
    let total_pages = pages.len();
    for (idx, page) in pages.iter_mut().enumerate() {
        let footer = format!("Sayfa {} / {}", idx + 1, total_pages);
        let fw = fonts.measure_width(FontStyle::Regular, &footer, 8.5);
        page.draw_text(
            &mut fonts,
            page_w - margin - fw,
            margin * 0.55,
            FontStyle::Regular,
            8.5,
            Rgb::new(0.45, 0.48, 0.53),
            false,
            false,
            &footer,
        );
    }

    assemble_pdf("Veltro Grid Çalışma Kitabı", pages, &fonts)
}

#[allow(clippy::too_many_arguments)]
fn draw_grid_slice(
    page: &mut PdfPage,
    fonts: &mut FontBank,
    sheet: &SheetData,
    sheet_idx: usize,
    cell_map: &HashMap<(u32, u32), &CellRecord>,
    evaluated_values: &HashMap<(usize, u32, u32), String>,
    rows: &[u32],
    cols: &[u32],
    origin_x: f64,
    top_y: f64,
) {
    let header_fill = Rgb::new(0.95, 0.96, 0.98);
    let header_border = Rgb::new(0.78, 0.81, 0.85);
    let header_text = Rgb::new(0.24, 0.28, 0.34);
    let gridline = Rgb::new(0.87, 0.89, 0.92);

    // Top-left corner header box
    let col_hdr_bottom = top_y - COL_HEADER_HEIGHT_PT;
    page.fill_rect(origin_x, col_hdr_bottom, ROW_HEADER_WIDTH_PT, COL_HEADER_HEIGHT_PT, header_fill);
    page.stroke_rect(origin_x, col_hdr_bottom, ROW_HEADER_WIDTH_PT, COL_HEADER_HEIGHT_PT, header_border, 0.6);

    // Precompute x offsets for columns and y offsets for rows
    let mut col_x = Vec::with_capacity(cols.len());
    let mut col_w = Vec::with_capacity(cols.len());
    let mut cur_x = origin_x + ROW_HEADER_WIDTH_PT;
    for &c in cols {
        let w = resolve_col_width_pt(sheet, c);
        col_x.push(cur_x);
        col_w.push(w);

        // Column header cell (A, B, C...)
        page.fill_rect(cur_x, col_hdr_bottom, w, COL_HEADER_HEIGHT_PT, header_fill);
        page.stroke_rect(cur_x, col_hdr_bottom, w, COL_HEADER_HEIGHT_PT, header_border, 0.6);
        let label = col_index_to_letters(c);
        let lw = fonts.measure_width(FontStyle::Bold, &label, 9.0);
        page.draw_text(
            fonts,
            cur_x + ((w - lw) * 0.5).max(2.0),
            col_hdr_bottom + 6.5,
            FontStyle::Bold,
            9.0,
            header_text,
            false,
            false,
            &label,
        );
        cur_x += w;
    }

    let mut row_bottom_y = Vec::with_capacity(rows.len());
    let mut row_h = Vec::with_capacity(rows.len());
    let mut cur_top = col_hdr_bottom;
    for &r in rows {
        let h = resolve_row_height_pt(sheet, r);
        let bottom = cur_top - h;
        row_bottom_y.push(bottom);
        row_h.push(h);

        // Row number header cell (1, 2, 3...)
        page.fill_rect(origin_x, bottom, ROW_HEADER_WIDTH_PT, h, header_fill);
        page.stroke_rect(origin_x, bottom, ROW_HEADER_WIDTH_PT, h, header_border, 0.6);
        let r_label = (r + 1).to_string();
        let rw = fonts.measure_width(FontStyle::Bold, &r_label, 8.5);
        page.draw_text(
            fonts,
            origin_x + ((ROW_HEADER_WIDTH_PT - rw) * 0.5).max(2.0),
            bottom + ((h - 8.5) * 0.5).max(3.0),
            FontStyle::Bold,
            8.5,
            header_text,
            false,
            false,
            &r_label,
        );

        cur_top = bottom;
    }

    // Track covered cells in merges so we don't overwrite merged spans with empty cells.
    let first_r = *rows.first().unwrap_or(&0);
    let last_r = *rows.last().unwrap_or(&0);
    let first_c = *cols.first().unwrap_or(&0);
    let last_c = *cols.last().unwrap_or(&0);

    for (ri, &r) in rows.iter().enumerate() {
        for (ci, &c) in cols.iter().enumerate() {
            if let Some(merge) = find_merge(&sheet.merges, r, c) {
                if (r, c) != (merge.start_row, merge.start_col) {
                    continue;
                }
            }

            let (cell_w, cell_h) = if let Some(merge) = find_merge(&sheet.merges, r, c) {
                let end_ci = cols
                    .iter()
                    .rposition(|&col| col <= merge.end_col.min(last_c))
                    .unwrap_or(ci);
                let end_ri = rows
                    .iter()
                    .rposition(|&row| row <= merge.end_row.min(last_r))
                    .unwrap_or(ri);
                let w: f64 = col_w[ci..=end_ci].iter().sum();
                let h: f64 = row_h[ri..=end_ri].iter().sum();
                (w, h)
            } else {
                (col_w[ci], row_h[ri])
            };

            let x = col_x[ci];
            let y = if let Some(merge) = find_merge(&sheet.merges, r, c) {
                let end_ri = rows
                    .iter()
                    .rposition(|&row| row <= merge.end_row.min(last_r))
                    .unwrap_or(ri);
                row_bottom_y[end_ri]
            } else {
                row_bottom_y[ri]
            };

            let _ = (first_r, first_c);

            let record = cell_map.get(&(r, c)).copied();
            let style = record.map(|rec| &rec.style);
            let display_text = evaluated_values
                .get(&(sheet_idx, r, c))
                .map(String::as_str)
                .or_else(|| record.map(|rec| rec.raw.as_str()))
                .unwrap_or("");

            // Cell background fill
            if let Some(fill_rgb) = style
                .and_then(|s| s.fill_color.as_deref())
                .and_then(Rgb::parse_hex)
            {
                page.fill_rect(x, y, cell_w, cell_h, fill_rgb);
            }

            // Default subtle gridline
            page.stroke_rect(x, y, cell_w, cell_h, gridline, 0.4);

            // Explicit cell borders
            if let Some(s) = style {
                draw_explicit_borders(page, x, y, cell_w, cell_h, s);
            }

            if !display_text.trim().is_empty() {
                draw_cell_text(page, fonts, x, y, cell_w, cell_h, display_text, style);
            }
        }
    }
}

fn draw_explicit_borders(page: &mut PdfPage, x: f64, y: f64, w: f64, h: f64, style: &CellStyle) {
    let border_rgb = Rgb::from_opt_hex(style.borders.color.as_deref(), Rgb::new(0.22, 0.25, 0.30));
    if style.borders.top {
        page.draw_line(x, y + h, x + w, y + h, border_rgb, 0.9);
    }
    if style.borders.bottom {
        page.draw_line(x, y, x + w, y, border_rgb, 0.9);
    }
    if style.borders.left {
        page.draw_line(x, y, x, y + h, border_rgb, 0.9);
    }
    if style.borders.right {
        page.draw_line(x + w, y, x + w, y + h, border_rgb, 0.9);
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_cell_text(
    page: &mut PdfPage,
    fonts: &mut FontBank,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    raw_text: &str,
    style_opt: Option<&CellStyle>,
) {
    let text = sanitize_line_text(raw_text);
    let font_size = style_opt
        .and_then(|s| s.font_size_pt)
        .unwrap_or(9.5)
        .clamp(6.0, 22.0);
    let font_style = style_opt
        .map(|s| FontStyle::from_flags(s.bold, s.italic))
        .unwrap_or(FontStyle::Regular);
    let color = style_opt
        .and_then(|s| s.text_color.as_deref())
        .and_then(Rgb::parse_hex)
        .unwrap_or_else(|| Rgb::new(0.08, 0.10, 0.14));
    let underline = style_opt.is_some_and(|s| s.underline);

    let pad = 4.0;
    let inner_w = (w - pad * 2.0).max(4.0);
    let text_w = fonts.measure_width(font_style, &text, font_size);

    let align = style_opt.map(|s| s.h_align).unwrap_or(CellHAlign::General);
    let resolved_align = match align {
        CellHAlign::General => {
            if is_numeric_like(&text) {
                CellHAlign::Right
            } else {
                CellHAlign::Left
            }
        }
        other => other,
    };

    let text_x = match resolved_align {
        CellHAlign::Left | CellHAlign::General => x + pad,
        CellHAlign::Center => x + ((w - text_w) * 0.5).max(pad),
        CellHAlign::Right => (x + w - pad - text_w).max(x + pad),
    };
    let baseline_y = y + ((h - font_size * 0.72) * 0.5).max(3.5);

    page.push_clip(x + 1.0, y + 1.0, (w - 2.0).max(0.0), (h - 2.0).max(0.0));
    page.draw_text(
        fonts,
        text_x,
        baseline_y,
        font_style,
        font_size,
        color,
        underline,
        false,
        &text,
    );
    let _ = inner_w;
    page.pop_clip();
}

fn is_numeric_like(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    let stripped = trimmed
        .trim_start_matches(['₺', '$', '€', '+', '-', ' '])
        .trim_end_matches('%')
        .replace([',', '.'], "");
    !stripped.is_empty() && stripped.chars().all(|c| c.is_ascii_digit())
}

fn find_merge(merges: &[CellRange], r: u32, c: u32) -> Option<&CellRange> {
    merges.iter().find(|m| {
        r >= m.start_row && r <= m.end_row && c >= m.start_col && c <= m.end_col
    })
}

fn sheet_display_name(sheet: &SheetData, idx: usize) -> String {
    let trimmed = sheet.name.trim();
    if trimmed.is_empty() {
        format!("Sayfa {}", idx + 1)
    } else {
        trimmed.to_string()
    }
}

fn compute_sheet_bounds(
    sheet: &SheetData,
    sheet_idx: usize,
    evaluated_values: &HashMap<(usize, u32, u32), String>,
) -> (u32, u32) {
    let mut max_r = 0u32;
    let mut max_c = 0u32;

    for cell in &sheet.cells {
        max_r = max_r.max(cell.row);
        max_c = max_c.max(cell.col);
    }
    for merge in &sheet.merges {
        max_r = max_r.max(merge.end_row);
        max_c = max_c.max(merge.end_col);
    }
    for &(s_idx, r, c) in evaluated_values.keys() {
        if s_idx == sheet_idx {
            max_r = max_r.max(r);
            max_c = max_c.max(c);
        }
    }

    (max_r, max_c)
}

fn resolve_col_width_pt(sheet: &SheetData, col: u32) -> f64 {
    match sheet.col_widths.get(&col).copied() {
        Some(w) if w > 0.0 => {
            if w <= 45.0 {
                // Excel character width units -> approximate points
                (w * 6.5).clamp(40.0, 220.0)
            } else {
                w.clamp(40.0, 240.0)
            }
        }
        _ => DEFAULT_COL_WIDTH_PT,
    }
}

fn resolve_row_height_pt(sheet: &SheetData, row: u32) -> f64 {
    sheet
        .row_heights
        .get(&row)
        .copied()
        .filter(|&h| h > 0.0)
        .map(|h| h.clamp(16.0, 140.0))
        .unwrap_or(DEFAULT_ROW_HEIGHT_PT)
}

fn paginate_ranges(
    range: std::ops::RangeInclusive<u32>,
    max_span: f64,
    mut measure: impl FnMut(u32) -> f64,
) -> Vec<Vec<u32>> {
    let mut chunks = Vec::new();
    let mut current = Vec::new();
    let mut acc = 0.0_f64;

    for idx in range {
        let size = measure(idx);
        if !current.is_empty() && acc + size > max_span {
            chunks.push(std::mem::take(&mut current));
            acc = 0.0;
        }
        current.push(idx);
        acc += size;
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    if chunks.is_empty() {
        chunks.push(vec![0]);
    }
    chunks
}

/// Converts a 0-based column index to Excel column letters (`0 -> A`, `26 -> AA`).
pub fn col_index_to_letters(mut col: u32) -> String {
    let mut chars = Vec::new();
    loop {
        let rem = (col % 26) as u8;
        chars.push((b'A' + rem) as char);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    chars.into_iter().rev().collect()
}
