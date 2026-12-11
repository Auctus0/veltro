//! PDF exporter for `Presentation` (`veltro-ooxml` IR).

use std::path::Path;
use veltro_ooxml::{
    Presentation, ShapeKind, SlideData, SlideElement, SlideElementKind, SlideTextStyle, TextAlign,
};

use crate::canvas::{PdfPage, Rgb, assemble_pdf, wrap_plain_text};
use crate::error::Result;
use crate::fonts::{FontBank, FontStyle};

/// Exports `pres` (one PDF page per slide at 16:9 or 4:3) to `output_path`.
pub fn export_presentation_pdf(pres: &Presentation, output_path: &Path) -> Result<()> {
    let bytes = render_presentation_pdf_bytes(pres)?;
    veltro_core::AtomicWriter::write_bytes(output_path, &bytes)?;
    Ok(())
}

/// Renders `pres` to an in-memory `%PDF-1.7` byte buffer.
pub fn render_presentation_pdf_bytes(pres: &Presentation) -> Result<Vec<u8>> {
    let mut fonts = FontBank::load_system()?;
    let (slide_w, slide_h) = pres.aspect_ratio.dimensions_pt();
    let mut pages = Vec::new();

    if pres.slides.is_empty() {
        let mut page = PdfPage::new(slide_w, slide_h);
        page.fill_rect(0.0, 0.0, slide_w, slide_h, Rgb::WHITE);
        pages.push(page);
        return assemble_pdf("Veltro Deck Sunumu", pages, &fonts);
    }

    for slide in &pres.slides {
        let mut page = PdfPage::new(slide_w, slide_h);
        render_slide(&mut page, &mut fonts, slide, slide_w, slide_h);
        pages.push(page);
    }

    assemble_pdf("Veltro Deck Sunumu", pages, &fonts)
}

fn render_slide(
    page: &mut PdfPage,
    fonts: &mut FontBank,
    slide: &SlideData,
    slide_w: f64,
    slide_h: f64,
) {
    let bg = Rgb::parse_hex(&slide.background_color).unwrap_or(Rgb::WHITE);
    page.fill_rect(0.0, 0.0, slide_w, slide_h, bg);

    let mut ordered: Vec<&SlideElement> = slide.elements.iter().collect();
    ordered.sort_by_key(|el| el.z_index);

    for el in ordered {
        let w = el.width.max(1.0);
        let h = el.height.max(1.0);
        let pdf_x = el.x;
        let pdf_y = slide_h - el.y - h;

        match &el.kind {
            SlideElementKind::TextBox {
                text,
                text_style,
                fill,
                stroke,
            } => {
                if let Some(fill_rgb) = fill.as_deref().and_then(Rgb::parse_hex) {
                    page.fill_rect(pdf_x, pdf_y, w, h, fill_rgb);
                }
                if let Some(stroke_rgb) = stroke.as_deref().and_then(Rgb::parse_hex) {
                    page.stroke_rect(pdf_x, pdf_y, w, h, stroke_rgb, 1.0);
                }
                draw_slide_text_box(page, fonts, pdf_x, pdf_y, w, h, text, text_style, false);
            }
            SlideElementKind::Shape {
                shape_kind,
                fill,
                stroke,
                stroke_width,
                text,
                text_style,
            } => {
                let fill_rgb = fill.as_deref().and_then(Rgb::parse_hex);
                let stroke_opt = stroke
                    .as_deref()
                    .and_then(Rgb::parse_hex)
                    .map(|rgb| (rgb, stroke_width.max(0.5)));
                draw_shape(page, *shape_kind, pdf_x, pdf_y, w, h, fill_rgb, stroke_opt);

                if !text.trim().is_empty() {
                    draw_slide_text_box(page, fonts, pdf_x, pdf_y, w, h, text, text_style, true);
                }
            }
            SlideElementKind::Image { mime, .. } => {
                page.fill_rect(pdf_x, pdf_y, w, h, Rgb::new(0.95, 0.96, 0.98));
                page.stroke_rect(pdf_x, pdf_y, w, h, Rgb::new(0.75, 0.78, 0.84), 1.0);
                let label = format!("[Görsel: {}]", mime);
                let lw = fonts.measure_width(FontStyle::Italic, &label, 11.0);
                page.draw_text(
                    fonts,
                    pdf_x + ((w - lw) * 0.5).max(6.0),
                    pdf_y + h * 0.5 - 4.0,
                    FontStyle::Italic,
                    11.0,
                    Rgb::new(0.40, 0.44, 0.50),
                    false,
                    false,
                    &label,
                );
            }
            SlideElementKind::Table {
                rows,
                header_fill,
                cell_fill,
                text_color,
            } => {
                draw_slide_table(
                    page,
                    fonts,
                    pdf_x,
                    pdf_y,
                    w,
                    h,
                    rows,
                    header_fill.as_deref(),
                    cell_fill.as_deref(),
                    text_color.as_deref(),
                );
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_shape(
    page: &mut PdfPage,
    kind: ShapeKind,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    fill: Option<Rgb>,
    stroke: Option<(Rgb, f64)>,
) {
    match kind {
        ShapeKind::Rect => {
            if let Some(f) = fill {
                page.fill_rect(x, y, w, h, f);
            }
            if let Some((s, lw)) = stroke {
                page.stroke_rect(x, y, w, h, s, lw);
            }
        }
        ShapeKind::RoundedRect => {
            let r = (w.min(h) * 0.14).clamp(4.0, 22.0);
            page.draw_rounded_rect(x, y, w, h, r, fill, stroke);
        }
        ShapeKind::Ellipse => {
            page.draw_ellipse(x, y, w, h, fill, stroke);
        }
        ShapeKind::Triangle => {
            let pts = [(x, y), (x + w, y), (x + w * 0.5, y + h)];
            page.draw_polygon(&pts, fill, stroke);
        }
        ShapeKind::Arrow => {
            let shaft_top = y + h * 0.70;
            let shaft_bot = y + h * 0.30;
            let head_x = x + w * 0.62;
            let pts = [
                (x, shaft_bot),
                (head_x, shaft_bot),
                (head_x, y),
                (x + w, y + h * 0.5),
                (head_x, y + h),
                (head_x, shaft_top),
                (x, shaft_top),
            ];
            page.draw_polygon(&pts, fill, stroke);
        }
        ShapeKind::Line => {
            let (color, lw) = stroke
                .or_else(|| fill.map(|c| (c, 1.5)))
                .unwrap_or((Rgb::BLACK, 1.5));
            page.draw_line(x, y + h * 0.5, x + w, y + h * 0.5, color, lw);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_slide_text_box(
    page: &mut PdfPage,
    fonts: &mut FontBank,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    text: &str,
    style: &SlideTextStyle,
    vertically_centered: bool,
) {
    let font_style = FontStyle::from_flags(style.bold, style.italic);
    let font_size = style.font_size_pt.unwrap_or(18.0).clamp(6.0, 96.0);
    let color = Rgb::from_opt_hex(style.color.as_deref(), Rgb::new(0.08, 0.10, 0.14));
    let pad_x = 8.0;
    let pad_y = 6.0;
    let inner_w = (w - pad_x * 2.0).max(12.0);
    let line_h = font_size * 1.25;

    let lines = wrap_plain_text(fonts, font_style, font_size, text, inner_w);
    let total_text_h = lines.len() as f64 * line_h;

    let mut baseline_y = if vertically_centered {
        let block_top = y + h * 0.5 + total_text_h * 0.5;
        block_top - font_size * 0.9
    } else {
        y + h - pad_y - font_size * 0.9
    };

    page.push_clip(x, y, w, h);
    for line in &lines {
        if baseline_y < y - font_size {
            break;
        }
        let line_w = fonts.measure_width(font_style, line, font_size);
        let draw_x = match style.align {
            TextAlign::Left | TextAlign::Justify => x + pad_x,
            TextAlign::Center => x + ((w - line_w) * 0.5).max(pad_x),
            TextAlign::Right => (x + w - pad_x - line_w).max(x + pad_x),
        };
        page.draw_text(
            fonts,
            draw_x,
            baseline_y,
            font_style,
            font_size,
            color,
            style.underline,
            false,
            line,
        );
        baseline_y -= line_h;
    }
    page.pop_clip();
}

#[allow(clippy::too_many_arguments)]
fn draw_slide_table(
    page: &mut PdfPage,
    fonts: &mut FontBank,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rows: &[Vec<String>],
    header_fill: Option<&str>,
    cell_fill: Option<&str>,
    text_color: Option<&str>,
) {
    if rows.is_empty() {
        return;
    }
    let col_count = rows.iter().map(Vec::len).max().unwrap_or(0);
    if col_count == 0 {
        return;
    }

    let row_count = rows.len();
    let col_w = w / col_count as f64;
    let row_h = h / row_count as f64;
    let hdr_bg = Rgb::from_opt_hex(header_fill, Rgb::new(0.92, 0.35, 0.05));
    let body_bg = Rgb::from_opt_hex(cell_fill, Rgb::new(0.98, 0.98, 0.99));
    let default_text = Rgb::from_opt_hex(text_color, Rgb::new(0.08, 0.10, 0.14));
    let border = Rgb::new(0.78, 0.81, 0.86);

    for (ri, row) in rows.iter().enumerate() {
        let row_y = y + h - (ri + 1) as f64 * row_h;
        let is_header = ri == 0;
        let bg = if is_header { hdr_bg } else { body_bg };
        let fg = if is_header && text_color.is_none() {
            Rgb::WHITE
        } else {
            default_text
        };
        let style = if is_header {
            FontStyle::Bold
        } else {
            FontStyle::Regular
        };
        let font_size = (row_h * 0.42).clamp(8.0, 14.0);

        for ci in 0..col_count {
            let cell_x = x + ci as f64 * col_w;
            page.fill_rect(cell_x, row_y, col_w, row_h, bg);
            page.stroke_rect(cell_x, row_y, col_w, row_h, border, 0.7);

            if let Some(cell_text) = row.get(ci) {
                if !cell_text.trim().is_empty() {
                    let pad = 6.0;
                    let inner_w = (col_w - pad * 2.0).max(10.0);
                    let wrapped = wrap_plain_text(fonts, style, font_size, cell_text, inner_w);
                    let mut ly = row_y + row_h - pad - font_size * 0.85;
                    page.push_clip(cell_x + 1.0, row_y + 1.0, (col_w - 2.0).max(0.0), (row_h - 2.0).max(0.0));
                    for line in wrapped {
                        if ly < row_y + 2.0 {
                            break;
                        }
                        page.draw_text(
                            fonts,
                            cell_x + pad,
                            ly,
                            style,
                            font_size,
                            fg,
                            false,
                            false,
                            &line,
                        );
                        ly -= font_size * 1.2;
                    }
                    page.pop_clip();
                }
            }
        }
    }
}
