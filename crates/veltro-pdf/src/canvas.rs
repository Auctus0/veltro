//! Shared PDF canvas, color utilities, shape/text drawing, Unicode word wrapping,
//! and multi-page PDF assembly with compressed streams.

use pdf_writer::{Content, Filter, Finish, Pdf, Rect, Ref, Str, TextStr};
use std::path::Path;
use veltro_core::AtomicWriter;

use crate::error::Result;
use crate::fonts::{FontBank, FontStyle, deflate_bytes};

/// Millimeters to PDF points conversion factor (`72 / 25.4`).
pub const PT_PER_MM: f64 = 72.0 / 25.4;

/// Standard RGB color in `[0.0, 1.0]`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgb {
    pub r: f32,
    pub g: f32,
    pub b: f32,
}

impl Rgb {
    pub const BLACK: Self = Self { r: 0.0, g: 0.0, b: 0.0 };
    pub const WHITE: Self = Self { r: 1.0, g: 1.0, b: 1.0 };

    pub const fn new(r: f32, g: f32, b: f32) -> Self {
        Self { r, g, b }
    }

    /// Parses `#RRGGBB`, `RRGGBB`, or `#RGB` hex strings (case-insensitive).
    pub fn parse_hex(raw: &str) -> Option<Self> {
        let hex = raw.trim().strip_prefix('#').unwrap_or(raw.trim());
        match hex.len() {
            6 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                Some(Self::new(
                    f32::from(r) / 255.0,
                    f32::from(g) / 255.0,
                    f32::from(b) / 255.0,
                ))
            }
            3 => {
                let r = u8::from_str_radix(&hex[0..1], 16).ok()?;
                let g = u8::from_str_radix(&hex[1..2], 16).ok()?;
                let b = u8::from_str_radix(&hex[2..3], 16).ok()?;
                Some(Self::new(
                    f32::from(r * 17) / 255.0,
                    f32::from(g * 17) / 255.0,
                    f32::from(b * 17) / 255.0,
                ))
            }
            _ => None,
        }
    }

    /// Parses an optional hex string, falling back to `default`.
    pub fn from_opt_hex(opt: Option<&str>, default: Self) -> Self {
        opt.and_then(Self::parse_hex).unwrap_or(default)
    }
}

/// Normalizes text for single-line PDF rendering (strips `\r`, expands `\t` to 4 spaces).
pub fn sanitize_line_text(text: &str) -> String {
    text.replace('\r', "").replace('\t', "    ")
}

/// Wraps a plain text string (preserving explicit `\n` breaks) to fit within `max_width_pt`.
pub fn wrap_plain_text(
    fonts: &mut FontBank,
    style: FontStyle,
    font_size_pt: f64,
    text: &str,
    max_width_pt: f64,
) -> Vec<String> {
    let max_w = max_width_pt.max(10.0);
    let cleaned = sanitize_line_text(text);
    let mut lines = Vec::new();

    for raw_line in cleaned.split('\n') {
        if raw_line.is_empty() {
            lines.push(String::new());
            continue;
        }

        let mut current = String::new();
        for token in split_preserving_spaces(raw_line) {
            let candidate = if current.is_empty() {
                token.trim_start().to_string()
            } else {
                format!("{current}{token}")
            };

            if fonts.measure_width(style, &candidate, font_size_pt) <= max_w {
                current = candidate;
            } else if current.is_empty() {
                // Single word wider than max_w: break by character.
                for piece in break_word_by_chars(fonts, style, font_size_pt, token.trim_start(), max_w) {
                    if !current.is_empty() {
                        lines.push(std::mem::take(&mut current));
                    }
                    current = piece;
                }
            } else {
                lines.push(current.trim_end().to_string());
                let next_word = token.trim_start();
                if fonts.measure_width(style, next_word, font_size_pt) <= max_w {
                    current = next_word.to_string();
                } else {
                    current.clear();
                    for piece in break_word_by_chars(fonts, style, font_size_pt, next_word, max_w) {
                        if !current.is_empty() {
                            lines.push(std::mem::take(&mut current));
                        }
                        current = piece;
                    }
                }
            }
        }
        if !current.is_empty() || lines.is_empty() {
            lines.push(current.trim_end().to_string());
        }
    }

    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

/// Breaks a single word into character chunks that fit within `max_w`.
pub fn break_word_by_chars(
    fonts: &mut FontBank,
    style: FontStyle,
    font_size_pt: f64,
    word: &str,
    max_w: f64,
) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = String::new();
    for ch in word.chars() {
        let mut next = buf.clone();
        next.push(ch);
        if !buf.is_empty() && fonts.measure_width(style, &next, font_size_pt) > max_w {
            out.push(std::mem::take(&mut buf));
        }
        buf.push(ch);
    }
    if !buf.is_empty() {
        out.push(buf);
    }
    if out.is_empty() {
        out.push(String::new());
    }
    out
}

/// Splits a line into alternating word / whitespace tokens preserving order.
pub fn split_preserving_spaces(line: &str) -> Vec<&str> {
    let mut tokens = Vec::new();
    let mut start = 0usize;
    let mut in_space = None;

    for (idx, ch) in line.char_indices() {
        let is_sp = ch == ' ';
        match in_space {
            None => {
                in_space = Some(is_sp);
                start = idx;
            }
            Some(prev_sp) if prev_sp != is_sp => {
                tokens.push(&line[start..idx]);
                start = idx;
                in_space = Some(is_sp);
            }
            _ => {}
        }
    }
    if start < line.len() {
        tokens.push(&line[start..]);
    }
    tokens
}

/// A single rendered PDF page holding its dimensions and content stream.
pub struct PdfPage {
    pub width_pt: f64,
    pub height_pt: f64,
    pub content: Content,
}

impl PdfPage {
    pub fn new(width_pt: f64, height_pt: f64) -> Self {
        Self {
            width_pt,
            height_pt,
            content: Content::new(),
        }
    }

    /// Fills a rectangle at PDF bottom-left coordinates `(x, y, w, h)`.
    pub fn fill_rect(&mut self, x: f64, y: f64, w: f64, h: f64, color: Rgb) {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        self.content
            .save_state()
            .set_fill_rgb(color.r, color.g, color.b)
            .rect(x as f32, y as f32, w as f32, h as f32)
            .fill_nonzero()
            .restore_state();
    }

    /// Strokes a rectangle outline at PDF bottom-left coordinates `(x, y, w, h)`.
    pub fn stroke_rect(&mut self, x: f64, y: f64, w: f64, h: f64, color: Rgb, line_width: f64) {
        if w <= 0.0 || h <= 0.0 || line_width <= 0.0 {
            return;
        }
        self.content
            .save_state()
            .set_stroke_rgb(color.r, color.g, color.b)
            .set_line_width(line_width as f32)
            .rect(x as f32, y as f32, w as f32, h as f32)
            .stroke()
            .restore_state();
    }

    /// Draws a straight line segment from `(x1, y1)` to `(x2, y2)`.
    pub fn draw_line(&mut self, x1: f64, y1: f64, x2: f64, y2: f64, color: Rgb, line_width: f64) {
        if line_width <= 0.0 {
            return;
        }
        self.content
            .save_state()
            .set_stroke_rgb(color.r, color.g, color.b)
            .set_line_width(line_width as f32)
            .move_to(x1 as f32, y1 as f32)
            .line_to(x2 as f32, y2 as f32)
            .stroke()
            .restore_state();
    }

    /// Draws a rounded rectangle (fill and/or stroke).
    #[allow(clippy::too_many_arguments)]
    pub fn draw_rounded_rect(
        &mut self,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        radius: f64,
        fill: Option<Rgb>,
        stroke: Option<(Rgb, f64)>,
    ) {
        if w <= 0.0 || h <= 0.0 || (fill.is_none() && stroke.is_none()) {
            return;
        }
        let r = radius.min(w * 0.5).min(h * 0.5).max(0.0);
        let k = r * 0.552_284_75;
        let x0 = x as f32;
        let y0 = y as f32;
        let x1 = (x + w) as f32;
        let y1 = (y + h) as f32;
        let rf = r as f32;
        let kf = k as f32;

        self.content.save_state();
        if let Some(f) = fill {
            self.content.set_fill_rgb(f.r, f.g, f.b);
        }
        if let Some((s, lw)) = stroke {
            self.content
                .set_stroke_rgb(s.r, s.g, s.b)
                .set_line_width(lw.max(0.25) as f32);
        }

        self.content
            .move_to(x0 + rf, y0)
            .line_to(x1 - rf, y0)
            .cubic_to(x1 - rf + kf, y0, x1, y0 + rf - kf, x1, y0 + rf)
            .line_to(x1, y1 - rf)
            .cubic_to(x1, y1 - rf + kf, x1 - rf + kf, y1, x1 - rf, y1)
            .line_to(x0 + rf, y1)
            .cubic_to(x0 + rf - kf, y1, x0, y1 - rf + kf, x0, y1 - rf)
            .line_to(x0, y0 + rf)
            .cubic_to(x0, y0 + rf - kf, x0 + rf - kf, y0, x0 + rf, y0)
            .close_path();

        paint_fill_stroke(&mut self.content, fill.is_some(), stroke.is_some());
        self.content.restore_state();
    }

    /// Draws an axis-aligned ellipse inside `(x, y, w, h)`.
    pub fn draw_ellipse(
        &mut self,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        fill: Option<Rgb>,
        stroke: Option<(Rgb, f64)>,
    ) {
        if w <= 0.0 || h <= 0.0 || (fill.is_none() && stroke.is_none()) {
            return;
        }
        let cx = (x + w * 0.5) as f32;
        let cy = (y + h * 0.5) as f32;
        let rx = (w * 0.5) as f32;
        let ry = (h * 0.5) as f32;
        let kx = rx * 0.552_284_8;
        let ky = ry * 0.552_284_8;

        self.content.save_state();
        if let Some(f) = fill {
            self.content.set_fill_rgb(f.r, f.g, f.b);
        }
        if let Some((s, lw)) = stroke {
            self.content
                .set_stroke_rgb(s.r, s.g, s.b)
                .set_line_width(lw.max(0.25) as f32);
        }

        self.content
            .move_to(cx + rx, cy)
            .cubic_to(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry)
            .cubic_to(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy)
            .cubic_to(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry)
            .cubic_to(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy)
            .close_path();

        paint_fill_stroke(&mut self.content, fill.is_some(), stroke.is_some());
        self.content.restore_state();
    }

    /// Draws a closed polygon from `points`.
    pub fn draw_polygon(
        &mut self,
        points: &[(f64, f64)],
        fill: Option<Rgb>,
        stroke: Option<(Rgb, f64)>,
    ) {
        if points.len() < 3 || (fill.is_none() && stroke.is_none()) {
            return;
        }
        self.content.save_state();
        if let Some(f) = fill {
            self.content.set_fill_rgb(f.r, f.g, f.b);
        }
        if let Some((s, lw)) = stroke {
            self.content
                .set_stroke_rgb(s.r, s.g, s.b)
                .set_line_width(lw.max(0.25) as f32);
        }
        self.content.move_to(points[0].0 as f32, points[0].1 as f32);
        for &(px, py) in &points[1..] {
            self.content.line_to(px as f32, py as f32);
        }
        self.content.close_path();

        paint_fill_stroke(&mut self.content, fill.is_some(), stroke.is_some());
        self.content.restore_state();
    }

    /// Pushes a rectangular clipping region (must be paired with `pop_clip`).
    pub fn push_clip(&mut self, x: f64, y: f64, w: f64, h: f64) {
        self.content
            .save_state()
            .rect(x as f32, y as f32, w.max(0.0) as f32, h.max(0.0) as f32)
            .clip_nonzero()
            .end_path();
    }

    /// Pops a clipping region pushed by `push_clip`.
    pub fn pop_clip(&mut self) {
        self.content.restore_state();
    }

    /// Draws a single line of Unicode text at `(x, baseline_y)` and returns its advance width.
    #[allow(clippy::too_many_arguments)]
    pub fn draw_text(
        &mut self,
        fonts: &mut FontBank,
        x: f64,
        baseline_y: f64,
        style: FontStyle,
        font_size_pt: f64,
        color: Rgb,
        underline: bool,
        strike: bool,
        text: &str,
    ) -> f64 {
        let cleaned = sanitize_line_text(text);
        if cleaned.is_empty() {
            return 0.0;
        }
        let width = fonts.measure_width(style, &cleaned, font_size_pt);
        let encoded = fonts.encode_text(style, &cleaned);

        self.content.save_state();
        self.content.set_fill_rgb(color.r, color.g, color.b);
        self.content.begin_text();
        self.content.set_font(style.resource_name(), font_size_pt as f32);
        self.content
            .set_text_matrix([1.0, 0.0, 0.0, 1.0, x as f32, baseline_y as f32]);
        self.content.show(Str(&encoded));
        self.content.end_text();

        let line_w = (font_size_pt * 0.07).max(0.5);
        if underline {
            let uy = baseline_y - font_size_pt * 0.14;
            self.draw_line(x, uy, x + width, uy, color, line_w);
        }
        if strike {
            let sy = baseline_y + font_size_pt * 0.28;
            self.draw_line(x, sy, x + width, sy, color, line_w);
        }

        self.content.restore_state();
        width
    }
}

fn paint_fill_stroke(content: &mut Content, has_fill: bool, has_stroke: bool) {
    match (has_fill, has_stroke) {
        (true, true) => {
            content.fill_nonzero_and_stroke();
        }
        (true, false) => {
            content.fill_nonzero();
        }
        (false, true) => {
            content.stroke();
        }
        (false, false) => {
            content.end_path();
        }
    }
}

/// Serializes `pages` + embedded Unicode `fonts` into a compressed `%PDF-1.7` byte buffer.
pub fn assemble_pdf(title: &str, pages: Vec<PdfPage>, fonts: &FontBank) -> Result<Vec<u8>> {
    let mut next_id = 1i32;
    let mut alloc_ref = || -> Ref {
        let r = Ref::new(next_id);
        next_id += 1;
        r
    };

    let catalog_id = alloc_ref();
    let page_tree_id = alloc_ref();
    let info_id = alloc_ref();

    let mut pdf = Pdf::new();
    pdf.set_version(1, 7);

    pdf.catalog(catalog_id).pages(page_tree_id);
    pdf.document_info(info_id)
        .title(TextStr(title))
        .producer(TextStr("Veltro PDF Engine"));

    let font_refs = fonts.embed_into_pdf(&mut pdf, &mut alloc_ref)?;

    let mut page_ids = Vec::with_capacity(pages.len());
    for page_data in pages {
        let page_id = alloc_ref();
        let content_id = alloc_ref();
        page_ids.push(page_id);

        let raw_content = page_data.content.finish();
        let compressed_content = deflate_bytes(&raw_content)?;
        pdf.stream(content_id, &compressed_content)
            .filter(Filter::FlateDecode);

        let mut page = pdf.page(page_id);
        page.parent(page_tree_id);
        page.media_box(Rect::new(
            0.0,
            0.0,
            page_data.width_pt as f32,
            page_data.height_pt as f32,
        ));
        page.contents(content_id);
        {
            let mut resources = page.resources();
            let mut font_dict = resources.fonts();
            for &(style, font_ref) in &font_refs {
                font_dict.pair(style.resource_name(), font_ref);
            }
        }
        page.finish();
    }

    pdf.pages(page_tree_id)
        .kids(page_ids.iter().copied())
        .count(page_ids.len() as i32);

    Ok(pdf.finish())
}

/// Assembles `pages` + `fonts` and atomically writes the resulting PDF to `output_path`.
pub fn write_pdf_to_path(
    title: &str,
    pages: Vec<PdfPage>,
    fonts: &FontBank,
    output_path: &Path,
) -> Result<()> {
    let bytes = assemble_pdf(title, pages, fonts)?;
    AtomicWriter::write_bytes(output_path, &bytes)?;
    Ok(())
}
