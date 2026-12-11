//! PDF exporter for `WordDocument` (`veltro-ooxml` IR).

use std::path::Path;
use veltro_ooxml::{DocBlock, DocTableRow, TextAlign, TextRun, WordDocument};

use crate::canvas::{
    PT_PER_MM, PdfPage, Rgb, assemble_pdf, sanitize_line_text, split_preserving_spaces,
    write_pdf_to_path,
};
use crate::error::Result;
use crate::fonts::{FontBank, FontStyle};

const DEFAULT_FONT_SIZE_PT: f64 = 11.0;

#[derive(Debug, Clone)]
struct SpanFragment {
    text: String,
    style: FontStyle,
    font_size_pt: f64,
    color: Rgb,
    highlight: Option<Rgb>,
    underline: bool,
    strike: bool,
    width_pt: f64,
    is_space: bool,
}

#[derive(Debug, Clone)]
struct WrappedRichLine {
    fragments: Vec<SpanFragment>,
    total_width_pt: f64,
    max_font_size_pt: f64,
    ended_with_newline: bool,
}

/// Exports `doc` to a multi-page Unicode PDF file at `output_path`.
pub fn export_document_pdf(doc: &WordDocument, output_path: &Path) -> Result<()> {
    let bytes = render_document_pdf_bytes(doc)?;
    veltro_core::AtomicWriter::write_bytes(output_path, &bytes)?;
    Ok(())
}

/// Renders `doc` to an in-memory `%PDF-1.7` byte buffer.
pub fn render_document_pdf_bytes(doc: &WordDocument) -> Result<Vec<u8>> {
    let mut fonts = FontBank::load_system()?;
    let (w_mm, h_mm) = doc.page_setup.effective_dimensions_mm();
    let page_w = (w_mm * PT_PER_MM).max(144.0);
    let page_h = (h_mm * PT_PER_MM).max(144.0);

    let margin_left = (doc.page_setup.margin_left_mm * PT_PER_MM).clamp(18.0, page_w * 0.4);
    let margin_right = (doc.page_setup.margin_right_mm * PT_PER_MM).clamp(18.0, page_w * 0.4);
    let margin_top = (doc.page_setup.margin_top_mm * PT_PER_MM).clamp(24.0, page_h * 0.4);
    let margin_bottom = (doc.page_setup.margin_bottom_mm * PT_PER_MM).clamp(24.0, page_h * 0.4);

    let content_x = margin_left;
    let content_w = (page_w - margin_left - margin_right).max(72.0);
    let top_y = page_h - margin_top;
    let bottom_y = margin_bottom;

    let mut layout = DocLayout {
        page_w,
        page_h,
        content_x,
        content_w,
        top_y,
        bottom_y,
        cursor_y: top_y,
        pages: vec![PdfPage::new(page_w, page_h)],
    };

    for block in &doc.blocks {
        match block {
            DocBlock::Paragraph {
                heading_level,
                align,
                line_spacing,
                runs,
            } => {
                let default_size = heading_level.map(heading_size_pt).unwrap_or(DEFAULT_FONT_SIZE_PT);
                let default_bold = heading_level.is_some();
                let spacing_mult = if *line_spacing > 0.5 { *line_spacing } else { 1.2 };
                let space_before = if heading_level.is_some() { 6.0 } else { 0.0 };
                let space_after = if heading_level.is_some() { 6.0 } else { 5.0 };

                layout.cursor_y -= space_before;
                if layout.cursor_y < layout.bottom_y + default_size {
                    layout.new_page();
                }

                layout.draw_rich_paragraph(
                    &mut fonts,
                    runs,
                    layout.content_x,
                    layout.content_w,
                    *align,
                    spacing_mult,
                    default_size,
                    default_bold,
                );
                layout.cursor_y -= space_after;
            }
            DocBlock::BulletList { items } => {
                for item_runs in items {
                    layout.draw_list_item(&mut fonts, "•", item_runs);
                }
                layout.cursor_y -= 4.0;
            }
            DocBlock::OrderedList { items } => {
                for (idx, item_runs) in items.iter().enumerate() {
                    let marker = format!("{}.", idx + 1);
                    layout.draw_list_item(&mut fonts, &marker, item_runs);
                }
                layout.cursor_y -= 4.0;
            }
            DocBlock::Table { rows } => {
                layout.draw_table(&mut fonts, rows);
                layout.cursor_y -= 6.0;
            }
            DocBlock::Image {
                width_px,
                height_px,
                alt,
                ..
            } => {
                layout.draw_image_placeholder(&mut fonts, *width_px, *height_px, alt);
                layout.cursor_y -= 6.0;
            }
            DocBlock::PageBreak => {
                layout.new_page();
            }
        }
    }

    // Stamp headers, footers, and page numbers across every page now that total count is known.
    let total_pages = layout.pages.len();
    for (idx, page) in layout.pages.iter_mut().enumerate() {
        let header_y = page_h - (margin_top * 0.55).max(16.0);
        if !doc.header_text.trim().is_empty() {
            page.draw_text(
                &mut fonts,
                margin_left,
                header_y,
                FontStyle::Regular,
                9.0,
                Rgb::new(0.42, 0.45, 0.50),
                false,
                false,
                &doc.header_text,
            );
        }

        let footer_y = (margin_bottom * 0.45).max(14.0);
        if !doc.footer_text.trim().is_empty() {
            page.draw_text(
                &mut fonts,
                margin_left,
                footer_y,
                FontStyle::Regular,
                9.0,
                Rgb::new(0.42, 0.45, 0.50),
                false,
                false,
                &doc.footer_text,
            );
        }
        if doc.show_page_numbers {
            let page_label = format!("Sayfa {} / {}", idx + 1, total_pages);
            let label_w = fonts.measure_width(FontStyle::Regular, &page_label, 9.0);
            page.draw_text(
                &mut fonts,
                (page_w - margin_right - label_w).max(margin_left),
                footer_y,
                FontStyle::Regular,
                9.0,
                Rgb::new(0.42, 0.45, 0.50),
                false,
                false,
                &page_label,
            );
        }
    }

    assemble_pdf("Veltro Write Belgesi", layout.pages, &fonts)
}

/// Unused directly; ensures `write_pdf_to_path` remains accessible if needed externally.
#[allow(dead_code)]
fn _ensure_write_helper(
    title: &str,
    pages: Vec<PdfPage>,
    fonts: &FontBank,
    output_path: &Path,
) -> Result<()> {
    write_pdf_to_path(title, pages, fonts, output_path)
}

struct DocLayout {
    page_w: f64,
    page_h: f64,
    content_x: f64,
    content_w: f64,
    top_y: f64,
    bottom_y: f64,
    cursor_y: f64,
    pages: Vec<PdfPage>,
}

impl DocLayout {
    fn current_page(&mut self) -> &mut PdfPage {
        self.pages.last_mut().expect("at least one page always exists")
    }

    fn new_page(&mut self) {
        self.pages.push(PdfPage::new(self.page_w, self.page_h));
        self.cursor_y = self.top_y;
    }

    fn ensure_space(&mut self, needed_h: f64) {
        if self.cursor_y - needed_h < self.bottom_y && self.cursor_y < self.top_y - 1.0 {
            self.new_page();
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_rich_paragraph(
        &mut self,
        fonts: &mut FontBank,
        runs: &[TextRun],
        x: f64,
        max_w: f64,
        align: TextAlign,
        line_spacing: f64,
        default_size_pt: f64,
        default_bold: bool,
    ) {
        let lines = wrap_rich_runs(fonts, runs, max_w, default_size_pt, default_bold);
        let line_count = lines.len();

        for (line_idx, line) in lines.into_iter().enumerate() {
            let line_h = (line.max_font_size_pt * line_spacing.max(1.15)).max(13.0);
            self.ensure_space(line_h);

            let baseline_y = self.cursor_y - line.max_font_size_pt * 0.9;
            let is_last_line = line_idx + 1 == line_count || line.ended_with_newline;
            draw_wrapped_line(
                self.current_page(),
                fonts,
                &line,
                x,
                baseline_y,
                max_w,
                align,
                is_last_line,
            );
            self.cursor_y -= line_h;
        }
    }

    fn draw_list_item(&mut self, fonts: &mut FontBank, marker: &str, runs: &[TextRun]) {
        let marker_indent = 18.0;
        let text_x = self.content_x + marker_indent;
        let text_w = (self.content_w - marker_indent).max(40.0);

        let line_h = DEFAULT_FONT_SIZE_PT * 1.25;
        self.ensure_space(line_h);
        let baseline_y = self.cursor_y - DEFAULT_FONT_SIZE_PT * 0.9;
        let marker_x = self.content_x + 4.0;
        self.current_page().draw_text(
            fonts,
            marker_x,
            baseline_y,
            FontStyle::Bold,
            DEFAULT_FONT_SIZE_PT,
            Rgb::new(0.12, 0.15, 0.22),
            false,
            false,
            marker,
        );

        self.draw_rich_paragraph(
            fonts,
            runs,
            text_x,
            text_w,
            TextAlign::Left,
            1.25,
            DEFAULT_FONT_SIZE_PT,
            false,
        );
        self.cursor_y -= 2.0;
    }

    fn draw_table(&mut self, fonts: &mut FontBank, rows: &[DocTableRow]) {
        if rows.is_empty() {
            return;
        }
        let col_count = rows.iter().map(|r| r.cells.len()).max().unwrap_or(0);
        if col_count == 0 {
            return;
        }

        let col_w = self.content_w / col_count as f64;
        let cell_pad_x = 6.0;
        let cell_pad_y = 5.0;
        let header_row = rows.first().filter(|r| r.is_header);

        for (row_idx, row) in rows.iter().enumerate() {
            let row_h = measure_table_row_height(fonts, row, col_w, cell_pad_x, cell_pad_y);
            if self.cursor_y - row_h < self.bottom_y && self.cursor_y < self.top_y - 1.0 {
                self.new_page();
                if row_idx > 0 {
                    if let Some(hdr) = header_row {
                        let hdr_h =
                            measure_table_row_height(fonts, hdr, col_w, cell_pad_x, cell_pad_y);
                        self.paint_table_row(fonts, hdr, col_count, col_w, hdr_h, cell_pad_x, cell_pad_y);
                        self.cursor_y -= hdr_h;
                    }
                }
            }

            self.paint_table_row(fonts, row, col_count, col_w, row_h, cell_pad_x, cell_pad_y);
            self.cursor_y -= row_h;
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn paint_table_row(
        &mut self,
        fonts: &mut FontBank,
        row: &DocTableRow,
        col_count: usize,
        col_w: f64,
        row_h: f64,
        pad_x: f64,
        pad_y: f64,
    ) {
        let row_bottom = self.cursor_y - row_h;
        let border_color = Rgb::new(0.80, 0.83, 0.87);

        for col_idx in 0..col_count {
            let cell_x = self.content_x + col_idx as f64 * col_w;
            let cell = row.cells.get(col_idx);

            let default_bg = if row.is_header {
                Some(Rgb::new(0.95, 0.96, 0.98))
            } else {
                None
            };
            let bg = cell
                .and_then(|c| c.background.as_deref())
                .and_then(Rgb::parse_hex)
                .or(default_bg);

            if let Some(fill) = bg {
                self.current_page().fill_rect(cell_x, row_bottom, col_w, row_h, fill);
            }
            self.current_page()
                .stroke_rect(cell_x, row_bottom, col_w, row_h, border_color, 0.6);

            if let Some(cell) = cell {
                let inner_w = (col_w - 2.0 * pad_x).max(16.0);
                let lines = wrap_rich_runs(fonts, &cell.runs, inner_w, 10.0, row.is_header);
                let mut line_y = self.cursor_y - pad_y - 9.0;
                for (i, line) in lines.iter().enumerate() {
                    let is_last = i + 1 == lines.len() || line.ended_with_newline;
                    draw_wrapped_line(
                        self.current_page(),
                        fonts,
                        line,
                        cell_x + pad_x,
                        line_y,
                        inner_w,
                        cell.align,
                        is_last,
                    );
                    line_y -= (line.max_font_size_pt * 1.25).max(12.5);
                }
            }
        }
    }

    fn draw_image_placeholder(&mut self, fonts: &mut FontBank, width_px: u32, height_px: u32, alt: &str) {
        let aspect = if width_px > 0 && height_px > 0 {
            f64::from(height_px) / f64::from(width_px)
        } else {
            0.5
        };
        let box_w = self.content_w.min((f64::from(width_px.max(120)) * 0.75).max(160.0));
        let box_h = (box_w * aspect).clamp(48.0, 220.0);
        self.ensure_space(box_h);

        let content_x = self.content_x;
        let y = self.cursor_y - box_h;
        let label = if alt.trim().is_empty() {
            format!("[Görsel {}x{}]", width_px, height_px)
        } else {
            format!("[Görsel: {} ({}x{})]", alt.trim(), width_px, height_px)
        };
        let lw = fonts.measure_width(FontStyle::Italic, &label, 9.5);
        let tx = content_x + ((box_w - lw) * 0.5).max(6.0);
        let ty = y + box_h * 0.5 - 3.0;
        let page = self.current_page();
        page.fill_rect(content_x, y, box_w, box_h, Rgb::new(0.96, 0.97, 0.98));
        page.stroke_rect(
            content_x,
            y,
            box_w,
            box_h,
            Rgb::new(0.75, 0.79, 0.84),
            0.8,
        );
        page.draw_text(
            fonts,
            tx,
            ty,
            FontStyle::Italic,
            9.5,
            Rgb::new(0.38, 0.42, 0.48),
            false,
            false,
            &label,
        );

        self.cursor_y -= box_h;
    }
}

fn measure_table_row_height(
    fonts: &mut FontBank,
    row: &DocTableRow,
    col_w: f64,
    pad_x: f64,
    pad_y: f64,
) -> f64 {
    let inner_w = (col_w - 2.0 * pad_x).max(16.0);
    let mut max_h = 20.0_f64;
    for cell in &row.cells {
        let lines = wrap_rich_runs(fonts, &cell.runs, inner_w, 10.0, row.is_header);
        let text_h: f64 = lines
            .iter()
            .map(|l| (l.max_font_size_pt * 1.25).max(12.5))
            .sum();
        max_h = max_h.max(text_h + pad_y * 2.0);
    }
    max_h
}

fn heading_size_pt(level: u8) -> f64 {
    match level {
        1 => 22.0,
        2 => 18.0,
        3 => 15.0,
        4 => 13.0,
        5 => 12.0,
        _ => 11.0,
    }
}

fn wrap_rich_runs(
    fonts: &mut FontBank,
    runs: &[TextRun],
    max_w: f64,
    default_size_pt: f64,
    default_bold: bool,
) -> Vec<WrappedRichLine> {
    let max_w = max_w.max(20.0);
    let mut lines = Vec::new();
    let mut current_frags: Vec<SpanFragment> = Vec::new();
    let mut current_w = 0.0_f64;
    let mut current_max_size = default_size_pt;

    let push_line = |lines: &mut Vec<WrappedRichLine>,
                     frags: &mut Vec<SpanFragment>,
                     max_size: &mut f64,
                     cur_w: &mut f64,
                     ended_with_newline: bool| {
        // Trim trailing space fragment for clean alignment.
        while frags.last().is_some_and(|f| f.is_space) {
            frags.pop();
        }
        let total_w: f64 = frags.iter().map(|f| f.width_pt).sum();
        lines.push(WrappedRichLine {
            fragments: std::mem::take(frags),
            total_width_pt: total_w,
            max_font_size_pt: *max_size,
            ended_with_newline,
        });
        *cur_w = 0.0;
        *max_size = default_size_pt;
    };

    if runs.is_empty() {
        push_line(
            &mut lines,
            &mut current_frags,
            &mut current_max_size,
            &mut current_w,
            true,
        );
        return lines;
    }

    for run in runs {
        let style = FontStyle::from_flags(run.bold || default_bold, run.italic);
        let size = run.font_size_pt.unwrap_or(default_size_pt).max(6.0);
        let color = Rgb::from_opt_hex(run.color.as_deref(), Rgb::new(0.08, 0.10, 0.14));
        let highlight = run.highlight.as_deref().and_then(Rgb::parse_hex);
        let cleaned = sanitize_line_text(&run.text);

        let segments: Vec<&str> = cleaned.split('\n').collect();
        for (seg_idx, segment) in segments.iter().enumerate() {
            for token in split_preserving_spaces(segment) {
                let is_space = token.chars().all(|c| c == ' ');
                let token_w = fonts.measure_width(style, token, size);

                if current_frags.is_empty() && is_space {
                    continue;
                }

                if current_w + token_w <= max_w {
                    current_frags.push(SpanFragment {
                        text: token.to_string(),
                        style,
                        font_size_pt: size,
                        color,
                        highlight,
                        underline: run.underline,
                        strike: run.strike,
                        width_pt: token_w,
                        is_space,
                    });
                    current_w += token_w;
                    current_max_size = current_max_size.max(size);
                } else if !is_space && token_w > max_w {
                    // Long unbreakable token: flush current line if any, then split by char.
                    if !current_frags.is_empty() {
                        push_line(
                            &mut lines,
                            &mut current_frags,
                            &mut current_max_size,
                            &mut current_w,
                            false,
                        );
                    }
                    for piece in crate::canvas::break_word_by_chars(fonts, style, size, token, max_w) {
                        let pw = fonts.measure_width(style, &piece, size);
                        if !current_frags.is_empty() && current_w + pw > max_w {
                            push_line(
                                &mut lines,
                                &mut current_frags,
                                &mut current_max_size,
                                &mut current_w,
                                false,
                            );
                        }
                        current_frags.push(SpanFragment {
                            text: piece,
                            style,
                            font_size_pt: size,
                            color,
                            highlight,
                            underline: run.underline,
                            strike: run.strike,
                            width_pt: pw,
                            is_space: false,
                        });
                        current_w += pw;
                        current_max_size = current_max_size.max(size);
                    }
                } else {
                    push_line(
                        &mut lines,
                        &mut current_frags,
                        &mut current_max_size,
                        &mut current_w,
                        false,
                    );
                    if !is_space {
                        current_frags.push(SpanFragment {
                            text: token.to_string(),
                            style,
                            font_size_pt: size,
                            color,
                            highlight,
                            underline: run.underline,
                            strike: run.strike,
                            width_pt: token_w,
                            is_space: false,
                        });
                        current_w += token_w;
                        current_max_size = current_max_size.max(size);
                    }
                }
            }

            if seg_idx + 1 < segments.len() {
                push_line(
                    &mut lines,
                    &mut current_frags,
                    &mut current_max_size,
                    &mut current_w,
                    true,
                );
            }
        }
    }

    if !current_frags.is_empty() || lines.is_empty() {
        push_line(
            &mut lines,
            &mut current_frags,
            &mut current_max_size,
            &mut current_w,
            true,
        );
    }

    lines
}

#[allow(clippy::too_many_arguments)]
fn draw_wrapped_line(
    page: &mut PdfPage,
    fonts: &mut FontBank,
    line: &WrappedRichLine,
    x: f64,
    baseline_y: f64,
    max_w: f64,
    align: TextAlign,
    is_last_line: bool,
) {
    if line.fragments.is_empty() {
        return;
    }

    let space_count = line.fragments.iter().filter(|f| f.is_space).count();
    let extra_per_space = if align == TextAlign::Justify && !is_last_line && space_count > 0 {
        ((max_w - line.total_width_pt).max(0.0)) / space_count as f64
    } else {
        0.0
    };

    let mut cursor_x = match align {
        TextAlign::Left | TextAlign::Justify => x,
        TextAlign::Center => x + ((max_w - line.total_width_pt) * 0.5).max(0.0),
        TextAlign::Right => x + (max_w - line.total_width_pt).max(0.0),
    };

    for frag in &line.fragments {
        let advance = frag.width_pt + if frag.is_space { extra_per_space } else { 0.0 };
        if let Some(hl) = frag.highlight {
            page.fill_rect(
                cursor_x,
                baseline_y - frag.font_size_pt * 0.2,
                advance,
                frag.font_size_pt * 1.1,
                hl,
            );
        }
        if !frag.is_space {
            page.draw_text(
                fonts,
                cursor_x,
                baseline_y,
                frag.style,
                frag.font_size_pt,
                frag.color,
                frag.underline,
                frag.strike,
                &frag.text,
            );
        }
        cursor_x += advance;
    }
}
