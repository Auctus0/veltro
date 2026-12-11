//! Unicode TrueType font loading, glyph encoding, metrics, and Type0/CIDFontType2 embedding.

use flate2::Compression;
use flate2::write::ZlibEncoder;
use pdf_writer::types::{CidFontType, FontFlags, SystemInfo, UnicodeCmap};
use pdf_writer::{Filter, Name, Pdf, Rect, Ref, Str};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use ttf_parser::{Face, GlyphId};

use crate::error::{PdfError, Result};

/// Logical font variant resolved to a Windows/system TrueType font face.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum FontStyle {
    Regular,
    Bold,
    Italic,
    BoldItalic,
}

impl FontStyle {
    /// Selects a `FontStyle` from bold/italic flags.
    pub const fn from_flags(bold: bool, italic: bool) -> Self {
        match (bold, italic) {
            (false, false) => Self::Regular,
            (true, false) => Self::Bold,
            (false, true) => Self::Italic,
            (true, true) => Self::BoldItalic,
        }
    }

    /// PDF resource name (`F1`..`F4`) for this style.
    pub const fn resource_name(self) -> Name<'static> {
        match self {
            Self::Regular => Name(b"F1"),
            Self::Bold => Name(b"F2"),
            Self::Italic => Name(b"F3"),
            Self::BoldItalic => Name(b"F4"),
        }
    }

    const fn postscript_name(self) -> &'static str {
        match self {
            Self::Regular => "VeltroSegoeUI",
            Self::Bold => "VeltroSegoeUI-Bold",
            Self::Italic => "VeltroSegoeUI-Italic",
            Self::BoldItalic => "VeltroSegoeUI-BoldItalic",
        }
    }

    const fn candidate_paths(self) -> &'static [&'static str] {
        match self {
            Self::Regular => &[
                r"C:\Windows\Fonts\segoeui.ttf",
                r"C:\Windows\Fonts\arial.ttf",
                r"C:\Windows\Fonts\calibri.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            ],
            Self::Bold => &[
                r"C:\Windows\Fonts\segoeuib.ttf",
                r"C:\Windows\Fonts\arialbd.ttf",
                r"C:\Windows\Fonts\calibrib.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            ],
            Self::Italic => &[
                r"C:\Windows\Fonts\segoeuii.ttf",
                r"C:\Windows\Fonts\ariali.ttf",
                r"C:\Windows\Fonts\calibrii.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf",
            ],
            Self::BoldItalic => &[
                r"C:\Windows\Fonts\segoeuiz.ttf",
                r"C:\Windows\Fonts\arialbi.ttf",
                r"C:\Windows\Fonts\calibriz.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-BoldOblique.ttf",
            ],
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct FontMetrics {
    pub units_per_em: u16,
    pub ascender_1000: f32,
    pub descender_1000: f32,
    pub cap_height_1000: f32,
    pub italic_angle: f32,
    pub bbox_1000: [f32; 4],
    pub default_width_1000: f32,
}

#[derive(Debug, Clone)]
struct FontSlot {
    bytes: Arc<Vec<u8>>,
    metrics: FontMetrics,
    /// Cached `char -> (gid, width_in_1000_em)` lookup.
    glyph_cache: HashMap<char, (u16, f32)>,
    /// Used glyphs tracked for `/W` widths and `/ToUnicode` CMap (`gid -> (char, width_1000)`).
    used_glyphs: BTreeMap<u16, (char, f32)>,
}

impl FontSlot {
    fn from_bytes(_style: FontStyle, bytes: Arc<Vec<u8>>, source_path: &Path) -> Result<Self> {
        let face = Face::parse(&bytes, 0).map_err(|err| PdfError::FontParse {
            path: source_path.to_path_buf(),
            reason: err.to_string(),
        })?;

        let upem = face.units_per_em().max(1);
        let scale = 1000.0 / f32::from(upem);
        let bbox = face.global_bounding_box();
        let ascender_1000 = f32::from(face.ascender()) * scale;
        let descender_1000 = f32::from(face.descender()) * scale;
        let cap_height_1000 = face
            .capital_height()
            .map(|h| f32::from(h) * scale)
            .unwrap_or(ascender_1000 * 0.72);
        let default_width_1000 = face
            .glyph_hor_advance(GlyphId(0))
            .map(|w| f32::from(w) * scale)
            .unwrap_or(500.0);

        let metrics = FontMetrics {
            units_per_em: upem,
            ascender_1000,
            descender_1000,
            cap_height_1000,
            italic_angle: face.italic_angle(),
            bbox_1000: [
                f32::from(bbox.x_min) * scale,
                f32::from(bbox.y_min) * scale,
                f32::from(bbox.x_max) * scale,
                f32::from(bbox.y_max) * scale,
            ],
            default_width_1000,
        };

        Ok(Self {
            bytes,
            metrics,
            glyph_cache: HashMap::new(),
            used_glyphs: BTreeMap::new(),
        })
    }

    fn resolve_char(&mut self, ch: char) -> (u16, f32) {
        if let Some(&cached) = self.glyph_cache.get(&ch) {
            return cached;
        }

        let face = Face::parse(&self.bytes, 0).expect("font bytes already validated");
        let scale = 1000.0 / f32::from(self.metrics.units_per_em);
        let gid = face
            .glyph_index(ch)
            .or_else(|| face.glyph_index('?'))
            .map(|g| g.0)
            .unwrap_or(0);
        let width_1000 = face
            .glyph_hor_advance(GlyphId(gid))
            .map(|w| f32::from(w) * scale)
            .unwrap_or(self.metrics.default_width_1000);

        self.glyph_cache.insert(ch, (gid, width_1000));
        (gid, width_1000)
    }

    fn measure_str(&mut self, text: &str, font_size_pt: f64) -> f64 {
        let mut total_1000 = 0.0_f64;
        for ch in text.chars() {
            let (_, w) = self.resolve_char(ch);
            total_1000 += f64::from(w);
        }
        total_1000 * font_size_pt / 1000.0
    }

    fn encode_and_track(&mut self, text: &str) -> Vec<u8> {
        let mut out = Vec::with_capacity(text.len() * 2);
        for ch in text.chars() {
            let (gid, w) = self.resolve_char(ch);
            self.used_glyphs.entry(gid).or_insert((ch, w));
            out.extend_from_slice(&gid.to_be_bytes());
        }
        out
    }
}

/// Manages loaded TrueType fonts (Regular, Bold, Italic, BoldItalic) and embeds them as
/// PDF Type0 / CIDFontType2 fonts with Identity-H, ToUnicode CMap, and CIDToGIDMap.
pub struct FontBank {
    slots: BTreeMap<FontStyle, FontSlot>,
}

impl FontBank {
    /// Loads Windows system fonts (`segoeui.ttf` family with `arial.ttf` fallback).
    pub fn load_system() -> Result<Self> {
        let regular_slot = load_first_available(FontStyle::Regular, FontStyle::Regular.candidate_paths())?
            .ok_or_else(|| {
                PdfError::FontNotFound(FontStyle::Regular.candidate_paths().join(", "))
            })?;

        let mut slots = BTreeMap::new();
        let regular_bytes = Arc::clone(&regular_slot.bytes);
        slots.insert(FontStyle::Regular, regular_slot);

        let bold_slot = load_first_available(FontStyle::Bold, FontStyle::Bold.candidate_paths())?
            .unwrap_or_else(|| {
                FontSlot::from_bytes(FontStyle::Bold, Arc::clone(&regular_bytes), Path::new("fallback"))
                    .expect("regular bytes already validated")
            });
        let bold_bytes = Arc::clone(&bold_slot.bytes);
        slots.insert(FontStyle::Bold, bold_slot);

        let italic_slot = load_first_available(FontStyle::Italic, FontStyle::Italic.candidate_paths())?
            .unwrap_or_else(|| {
                FontSlot::from_bytes(FontStyle::Italic, Arc::clone(&regular_bytes), Path::new("fallback"))
                    .expect("regular bytes already validated")
            });
        slots.insert(FontStyle::Italic, italic_slot);

        let bold_italic_slot =
            load_first_available(FontStyle::BoldItalic, FontStyle::BoldItalic.candidate_paths())?
                .unwrap_or_else(|| {
                    FontSlot::from_bytes(
                        FontStyle::BoldItalic,
                        Arc::clone(&bold_bytes),
                        Path::new("fallback"),
                    )
                    .expect("bold bytes already validated")
                });
        slots.insert(FontStyle::BoldItalic, bold_italic_slot);

        Ok(Self { slots })
    }

    /// Measures text width in PDF points for a given style and font size.
    pub fn measure_width(&mut self, style: FontStyle, text: &str, font_size_pt: f64) -> f64 {
        self.slot_mut(style).measure_str(text, font_size_pt)
    }

    /// Returns `(ascender_pt, descender_pt)` for `style` at `font_size_pt` (`descender_pt` is <= 0).
    pub fn vertical_metrics(&self, style: FontStyle, font_size_pt: f64) -> (f64, f64) {
        let slot = &self.slots[&style];
        (
            f64::from(slot.metrics.ascender_1000) * font_size_pt / 1000.0,
            f64::from(slot.metrics.descender_1000) * font_size_pt / 1000.0,
        )
    }

    /// Encodes `text` as 2-byte big-endian GIDs (`Identity-H`) and records used glyphs for
    /// `/W` widths and `/ToUnicode` CMap generation.
    pub fn encode_text(&mut self, style: FontStyle, text: &str) -> Vec<u8> {
        self.slot_mut(style).encode_and_track(text)
    }

    /// Returns all font styles whose glyphs were actually used, falling back to `Regular`
    /// only if no text was drawn at all.
    pub fn active_styles(&self) -> Vec<FontStyle> {
        let mut active: Vec<FontStyle> = self
            .slots
            .iter()
            .filter_map(|(&style, slot)| {
                if !slot.used_glyphs.is_empty() {
                    Some(style)
                } else {
                    None
                }
            })
            .collect();
        if active.is_empty() {
            active.push(FontStyle::Regular);
        }
        active
    }

    /// Embeds all active Type0/CIDFontType2 font dictionaries and streams into `pdf`, returning
    /// `(FontStyle, Type0Font Ref)` pairs for page `/Resources`.
    pub fn embed_into_pdf(
        &self,
        pdf: &mut Pdf,
        alloc_ref: &mut impl FnMut() -> Ref,
    ) -> Result<Vec<(FontStyle, Ref)>> {
        let mut refs = Vec::new();

        for style in self.active_styles() {
            let slot = &self.slots[&style];
            let type0_ref = alloc_ref();
            let cid_font_ref = alloc_ref();
            let descriptor_ref = alloc_ref();
            let font_file2_ref = alloc_ref();
            let to_unicode_ref = alloc_ref();

            let ps_name = style.postscript_name();

            // 1. Type0 composite font dictionary with Identity-H encoding.
            pdf.type0_font(type0_ref)
                .base_font(Name(ps_name.as_bytes()))
                .encoding_predefined(Name(b"Identity-H"))
                .descendant_font(cid_font_ref)
                .to_unicode(to_unicode_ref);

            // 2. Descendant CIDFontType2 dictionary with Identity CIDToGIDMap and glyph widths.
            {
                let mut cid = pdf.cid_font(cid_font_ref);
                cid.subtype(CidFontType::Type2)
                    .base_font(Name(ps_name.as_bytes()))
                    .system_info(SystemInfo {
                        registry: Str(b"Adobe"),
                        ordering: Str(b"Identity"),
                        supplement: 0,
                    })
                    .font_descriptor(descriptor_ref)
                    .default_width(slot.metrics.default_width_1000)
                    .cid_to_gid_map_predefined(Name(b"Identity"));

                if !slot.used_glyphs.is_empty() {
                    let mut widths = cid.widths();
                    let entries: Vec<(u16, f32)> = slot
                        .used_glyphs
                        .iter()
                        .map(|(&gid, &(_, w))| (gid, w))
                        .collect();
                    let mut idx = 0;
                    while idx < entries.len() {
                        let start_gid = entries[idx].0;
                        let mut run = vec![entries[idx].1];
                        while idx + 1 < entries.len() && entries[idx + 1].0 == entries[idx].0 + 1 {
                            idx += 1;
                            run.push(entries[idx].1);
                        }
                        widths.consecutive(start_gid, run);
                        idx += 1;
                    }
                }
            }

            // 3. FontDescriptor pointing to FlateDecode-compressed FontFile2 TrueType stream.
            let mut flags = FontFlags::NON_SYMBOLIC;
            if matches!(style, FontStyle::Italic | FontStyle::BoldItalic) {
                flags |= FontFlags::ITALIC;
            }
            if matches!(style, FontStyle::Bold | FontStyle::BoldItalic) {
                flags |= FontFlags::FORCE_BOLD;
            }

            pdf.font_descriptor(descriptor_ref)
                .name(Name(ps_name.as_bytes()))
                .flags(flags)
                .bbox(Rect::new(
                    slot.metrics.bbox_1000[0],
                    slot.metrics.bbox_1000[1],
                    slot.metrics.bbox_1000[2],
                    slot.metrics.bbox_1000[3],
                ))
                .italic_angle(slot.metrics.italic_angle)
                .ascent(slot.metrics.ascender_1000)
                .descent(slot.metrics.descender_1000)
                .cap_height(slot.metrics.cap_height_1000)
                .stem_v(if matches!(style, FontStyle::Bold | FontStyle::BoldItalic) {
                    120.0
                } else {
                    80.0
                })
                .font_file2(font_file2_ref);

            // 4. Compressed TrueType font stream (/FontFile2).
            let compressed_ttf = deflate_bytes(&slot.bytes)?;
            pdf.stream(font_file2_ref, &compressed_ttf)
                .filter(Filter::FlateDecode)
                .pair(Name(b"Length1"), slot.bytes.len() as i32);

            // 5. Compressed ToUnicode CMap stream mapping GIDs back to Unicode codepoints.
            let mut cmap = UnicodeCmap::<u16>::new(
                Name(b"VeltroToUnicode"),
                SystemInfo {
                    registry: Str(b"Adobe"),
                    ordering: Str(b"UCS"),
                    supplement: 0,
                },
            );
            for (&gid, &(ch, _)) in &slot.used_glyphs {
                if gid != 0 {
                    cmap.pair(gid, ch);
                }
            }
            let compressed_cmap = deflate_bytes(&cmap.finish())?;
            pdf.stream(to_unicode_ref, &compressed_cmap)
                .filter(Filter::FlateDecode);

            refs.push((style, type0_ref));
        }

        Ok(refs)
    }

    fn slot_mut(&mut self, style: FontStyle) -> &mut FontSlot {
        self.slots
            .get_mut(&style)
            .expect("all FontStyle variants initialized in FontBank")
    }
}

fn load_first_available(style: FontStyle, candidates: &[&str]) -> Result<Option<FontSlot>> {
    for raw_path in candidates {
        let path = Path::new(raw_path);
        match fs::read(path) {
            Ok(bytes) => {
                let slot = FontSlot::from_bytes(style, Arc::new(bytes), path)?;
                return Ok(Some(slot));
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => {
                return Err(PdfError::Io {
                    path: PathBuf::from(path),
                    source: err,
                });
            }
        }
    }
    Ok(None)
}

/// Compresses `data` with zlib/deflate for PDF `/FlateDecode` streams.
pub(crate) fn deflate_bytes(data: &[u8]) -> Result<Vec<u8>> {
    let mut encoder = ZlibEncoder::new(Vec::with_capacity(data.len() / 2), Compression::default());
    encoder.write_all(data).map_err(|e| PdfError::Io {
        path: PathBuf::from("<memory-deflate>"),
        source: e,
    })?;
    encoder.finish().map_err(|e| PdfError::Io {
        path: PathBuf::from("<memory-deflate>"),
        source: e,
    })
}
