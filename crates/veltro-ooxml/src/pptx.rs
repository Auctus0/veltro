//! Pure Rust `.pptx` (PresentationML) reader and writer.

use crate::error::{OoxmlError, Result};
use crate::model::{
    AspectRatio, Presentation, ShapeKind, SlideData, SlideElement, SlideElementKind, SlideLayout,
    SlideTextStyle, SlideTransition, TextAlign,
};
use crate::xml_util::{
    attr_val, ext_from_mime, finish_xml_writer, mime_from_ext, new_compact_xml_writer,
    new_xml_writer, normalize_hex_color, ooxml_rgb_hex, parse_rels, read_zip_bytes, read_zip_text,
    resolve_rel_target, write_empty, write_end, write_start, write_text_elem, write_zip_bytes,
    write_zip_str, RelEntry,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use zip::{ZipArchive, ZipWriter};

const EMU_PER_PT: f64 = 12700.0;
const ROT_PER_DEG: f64 = 60000.0;

/// Read a `.pptx` file from disk into a `Presentation`.
pub fn read_pptx(path: &Path) -> Result<Presentation> {
    let bytes = fs::read(path)?;
    read_pptx_bytes(&bytes)
}

/// Read a `.pptx` byte slice into a `Presentation`.
pub fn read_pptx_bytes(bytes: &[u8]) -> Result<Presentation> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;

    let pres_xml = read_zip_text(&mut archive, "ppt/presentation.xml")?
        .ok_or_else(|| OoxmlError::InvalidFormat("missing ppt/presentation.xml".into()))?;

    let pres_rels = match read_zip_text(&mut archive, "ppt/_rels/presentation.xml.rels")? {
        Some(xml) => parse_rels(&xml)?,
        None => HashMap::new(),
    };

    let (aspect_ratio, slide_rids) = parse_presentation_xml(&pres_xml)?;

    let meta = match read_zip_text(&mut archive, "ppt/veltro/meta.xml")? {
        Some(xml) => Some(parse_veltro_meta(&xml)?),
        None => None,
    };

    let mut slides = Vec::with_capacity(slide_rids.len());
    for (idx, rid) in slide_rids.into_iter().enumerate() {
        let slide_path = pres_rels
            .get(&rid)
            .map(|r| resolve_rel_target("ppt/", &r.target))
            .unwrap_or_else(|| format!("ppt/slides/slide{}.xml", idx + 1));

        let slide_xml = read_zip_text(&mut archive, &slide_path)?
            .ok_or_else(|| OoxmlError::InvalidFormat(format!("missing {slide_path}")))?;

        let slide_rels_path = slide_rels_path_for(&slide_path);
        let slide_rels = match read_zip_text(&mut archive, &slide_rels_path)? {
            Some(xml) => parse_rels(&xml)?,
            None => HashMap::new(),
        };

        let slide_base = slide_dir_for(&slide_path);
        let mut slide = parse_slide_xml(&slide_xml, &slide_rels, &slide_base, &mut archive, idx)?;

        // Check notesSlide relationship
        for rel in slide_rels.values() {
            if rel.rel_type.ends_with("/notesSlide") {
                let notes_path = resolve_rel_target(&slide_base, &rel.target);
                if let Some(notes_xml) = read_zip_text(&mut archive, &notes_path)? {
                    slide.notes = parse_notes_xml(&notes_xml)?;
                }
                break;
            }
        }

        if let Some(ref m) = meta {
            if let Some(sm) = m.slides.get(idx) {
                if !sm.id.is_empty() {
                    slide.id = sm.id.clone();
                }
                slide.layout = sm.layout;
                for (el_idx, el) in slide.elements.iter_mut().enumerate() {
                    if let Some(&z) = sm.z_indices.get(el_idx) {
                        el.z_index = z;
                    }
                }
            }
        }

        slides.push(slide);
    }

    let theme_id = meta
        .map(|m| m.theme_id)
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "default".to_string());

    Ok(Presentation {
        aspect_ratio,
        theme_id,
        slides,
    })
}

/// Write a `Presentation` to a `.pptx` file on disk.
pub fn write_pptx(pres: &Presentation, path: &Path) -> Result<()> {
    let bytes = write_pptx_bytes(pres)?;
    fs::write(path, bytes)?;
    Ok(())
}

/// Serialize a `Presentation` into `.pptx` ZIP bytes.
pub fn write_pptx_bytes(pres: &Presentation) -> Result<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));

    let mut media_exts: BTreeMap<String, String> = BTreeMap::new();
    let mut media_blobs: Vec<(String, Vec<u8>)> = Vec::new();
    let mut slide_notes_flags: Vec<bool> = Vec::with_capacity(pres.slides.len());

    // Pre-process slides: sort elements by z_index, collect images
    let mut sorted_slides: Vec<SlideData> = Vec::with_capacity(pres.slides.len());
    let mut slide_image_rids: Vec<HashMap<usize, String>> = Vec::with_capacity(pres.slides.len());
    let mut slide_image_rels: Vec<Vec<(String, String)>> = Vec::with_capacity(pres.slides.len());

    let mut global_img_counter = 0usize;
    for (s_idx, orig_slide) in pres.slides.iter().enumerate() {
        let mut slide = orig_slide.clone();
        slide.elements.sort_by_key(|e| e.z_index);

        let mut el_rids = HashMap::new();
        let mut rels = Vec::new();
        for (el_idx, el) in slide.elements.iter().enumerate() {
            if let SlideElementKind::Image { data_base64, mime } = &el.kind {
                global_img_counter += 1;
                let raw = BASE64.decode(data_base64.trim())?;
                let ext = ext_from_mime(mime).to_string();
                let filename = format!("image{global_img_counter}.{ext}");
                let zip_path = format!("ppt/media/{filename}");
                let rel_target = format!("../media/{filename}");
                let rid = format!("rIdImg{global_img_counter}");

                media_exts.insert(ext, mime.clone());
                media_blobs.push((zip_path, raw));
                el_rids.insert(el_idx, rid.clone());
                rels.push((rid, rel_target));
            }
        }

        let has_notes = !slide.notes.is_empty();
        slide_notes_flags.push(has_notes);
        slide_image_rids.push(el_rids);
        slide_image_rels.push(rels);
        sorted_slides.push(slide);
        let _ = s_idx;
    }

    write_zip_str(
        &mut zip,
        "[Content_Types].xml",
        &build_pptx_content_types(&sorted_slides, &slide_notes_flags, &media_exts)?,
    )?;
    write_zip_str(&mut zip, "_rels/.rels", &build_pptx_root_rels()?)?;
    write_zip_str(
        &mut zip,
        "ppt/_rels/presentation.xml.rels",
        &build_presentation_rels(sorted_slides.len())?,
    )?;
    write_zip_str(
        &mut zip,
        "ppt/presentation.xml",
        &build_presentation_xml(pres.aspect_ratio, sorted_slides.len())?,
    )?;
    write_zip_str(&mut zip, "ppt/veltro/meta.xml", &build_veltro_meta_xml(&pres.theme_id, &sorted_slides)?)?;

    for (idx, slide) in sorted_slides.iter().enumerate() {
        let n = idx + 1;
        let has_notes = slide_notes_flags[idx];
        let s_path = format!("ppt/slides/slide{n}.xml");
        let s_rels_path = format!("ppt/slides/_rels/slide{n}.xml.rels");

        write_zip_str(
            &mut zip,
            &s_rels_path,
            &build_slide_rels_xml(n, has_notes, &slide_image_rels[idx])?,
        )?;
        write_zip_str(
            &mut zip,
            &s_path,
            &build_slide_xml(slide, &slide_image_rids[idx])?,
        )?;

        if has_notes {
            let n_path = format!("ppt/notesSlides/notesSlide{n}.xml");
            let n_rels_path = format!("ppt/notesSlides/_rels/notesSlide{n}.xml.rels");
            write_zip_str(&mut zip, &n_rels_path, &build_notes_rels_xml(n)?)?;
            write_zip_str(&mut zip, &n_path, &build_notes_xml(&slide.notes)?)?;
        }
    }

    for (path, bytes) in media_blobs {
        write_zip_bytes(&mut zip, &path, &bytes)?;
    }

    let cursor = zip.finish()?;
    Ok(cursor.into_inner())
}

// ============================================================================
// XML Builders
// ============================================================================

fn build_pptx_content_types(
    slides: &[SlideData],
    notes_flags: &[bool],
    media_exts: &BTreeMap<String, String>,
) -> Result<String> {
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
    for (ext, mime) in media_exts {
        write_empty(
            &mut w,
            "Default",
            &[("Extension", ext.as_str()), ("ContentType", mime.as_str())],
        )?;
    }
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/ppt/presentation.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
            ),
        ],
    )?;
    for (idx, &has_notes) in notes_flags.iter().enumerate().take(slides.len()) {
        let n = idx + 1;
        let sp = format!("/ppt/slides/slide{n}.xml");
        write_empty(
            &mut w,
            "Override",
            &[
                ("PartName", &sp),
                (
                    "ContentType",
                    "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
                ),
            ],
        )?;
        if has_notes {
            let np = format!("/ppt/notesSlides/notesSlide{n}.xml");
            write_empty(
                &mut w,
                "Override",
                &[
                    ("PartName", &np),
                    (
                        "ContentType",
                        "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
                    ),
                ],
            )?;
        }
    }
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/ppt/veltro/meta.xml"),
            ("ContentType", "application/xml"),
        ],
    )?;
    write_end(&mut w, "Types")?;
    finish_xml_writer(w)
}

fn build_pptx_root_rels() -> Result<String> {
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
            ("Target", "ppt/presentation.xml"),
        ],
    )?;
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_presentation_rels(slide_count: usize) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "Relationships",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/relationships",
        )],
    )?;
    for n in 1..=slide_count {
        let rid = format!("rId{n}");
        let target = format!("slides/slide{n}.xml");
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", &rid),
                (
                    "Type",
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide",
                ),
                ("Target", &target),
            ],
        )?;
    }
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_presentation_xml(aspect_ratio: AspectRatio, slide_count: usize) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "p:presentation",
        &[
            (
                "xmlns:p",
                "http://schemas.openxmlformats.org/presentationml/2006/main",
            ),
            (
                "xmlns:a",
                "http://schemas.openxmlformats.org/drawingml/2006/main",
            ),
            (
                "xmlns:r",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            ),
        ],
    )?;

    write_start(&mut w, "p:sldIdLst", &[])?;
    for n in 1..=slide_count {
        let id = (255 + n).to_string();
        let rid = format!("rId{n}");
        write_empty(&mut w, "p:sldId", &[("id", &id), ("r:id", &rid)])?;
    }
    write_end(&mut w, "p:sldIdLst")?;

    let (w_pt, h_pt) = aspect_ratio.dimensions_pt();
    let cx = (w_pt * EMU_PER_PT).round() as i64;
    let cy = (h_pt * EMU_PER_PT).round() as i64;
    let cx_s = cx.to_string();
    let cy_s = cy.to_string();
    let sz_type = match aspect_ratio {
        AspectRatio::Ratio16x9 => "screen16x9",
        AspectRatio::Ratio4x3 => "screen4x3",
    };
    write_empty(
        &mut w,
        "p:sldSz",
        &[("cx", &cx_s), ("cy", &cy_s), ("type", sz_type)],
    )?;
    write_empty(&mut w, "p:notesSz", &[("cx", "6858000"), ("cy", "9144000")])?;
    write_end(&mut w, "p:presentation")?;
    finish_xml_writer(w)
}

fn build_veltro_meta_xml(theme_id: &str, slides: &[SlideData]) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(&mut w, "veltroPresMeta", &[("themeId", theme_id)])?;
    for slide in slides {
        let layout_s = match slide.layout {
            SlideLayout::Title => "Title",
            SlideLayout::TitleAndContent => "TitleAndContent",
            SlideLayout::TwoColumn => "TwoColumn",
            SlideLayout::SectionHeader => "SectionHeader",
            SlideLayout::Blank => "Blank",
        };
        write_start(
            &mut w,
            "slide",
            &[("id", &slide.id), ("layout", layout_s)],
        )?;
        for el in &slide.elements {
            let z_s = el.z_index.to_string();
            write_empty(&mut w, "el", &[("z", &z_s)])?;
        }
        write_end(&mut w, "slide")?;
    }
    write_end(&mut w, "veltroPresMeta")?;
    finish_xml_writer(w)
}

fn build_slide_rels_xml(
    slide_num: usize,
    has_notes: bool,
    image_rels: &[(String, String)],
) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "Relationships",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/relationships",
        )],
    )?;
    if has_notes {
        let target = format!("../notesSlides/notesSlide{slide_num}.xml");
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", "rIdNotes"),
                (
                    "Type",
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide",
                ),
                ("Target", &target),
            ],
        )?;
    }
    for (rid, target) in image_rels {
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", rid.as_str()),
                (
                    "Type",
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
                ),
                ("Target", target.as_str()),
            ],
        )?;
    }
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_notes_rels_xml(slide_num: usize) -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "Relationships",
        &[(
            "xmlns",
            "http://schemas.openxmlformats.org/package/2006/relationships",
        )],
    )?;
    let target = format!("../slides/slide{slide_num}.xml");
    write_empty(
        &mut w,
        "Relationship",
        &[
            ("Id", "rId1"),
            (
                "Type",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide",
            ),
            ("Target", &target),
        ],
    )?;
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_notes_xml(notes: &str) -> Result<String> {
    let mut w = new_compact_xml_writer()?;
    write_start(
        &mut w,
        "p:notes",
        &[
            (
                "xmlns:p",
                "http://schemas.openxmlformats.org/presentationml/2006/main",
            ),
            (
                "xmlns:a",
                "http://schemas.openxmlformats.org/drawingml/2006/main",
            ),
            (
                "xmlns:r",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            ),
        ],
    )?;
    write_start(&mut w, "p:cSld", &[])?;
    write_start(&mut w, "p:spTree", &[])?;
    write_start(&mut w, "p:nvGrpSpPr", &[])?;
    write_empty(&mut w, "p:cNvPr", &[("id", "1"), ("name", "")])?;
    write_empty(&mut w, "p:cNvGrpSpPr", &[])?;
    write_empty(&mut w, "p:nvPr", &[])?;
    write_end(&mut w, "p:nvGrpSpPr")?;
    write_empty(&mut w, "p:grpSpPr", &[])?;

    write_start(&mut w, "p:sp", &[])?;
    write_start(&mut w, "p:nvSpPr", &[])?;
    write_empty(
        &mut w,
        "p:cNvPr",
        &[("id", "2"), ("name", "Notes Placeholder")],
    )?;
    write_empty(&mut w, "p:cNvSpPr", &[])?;
    write_start(&mut w, "p:nvPr", &[])?;
    write_empty(&mut w, "p:ph", &[("type", "body")])?;
    write_end(&mut w, "p:nvPr")?;
    write_end(&mut w, "p:nvSpPr")?;
    write_empty(&mut w, "p:spPr", &[])?;
    write_start(&mut w, "p:txBody", &[])?;
    write_empty(&mut w, "a:bodyPr", &[])?;
    write_empty(&mut w, "a:lstStyle", &[])?;
    for line in notes.split('\n') {
        write_start(&mut w, "a:p", &[])?;
        write_start(&mut w, "a:r", &[])?;
        write_text_elem(&mut w, "a:t", &[], line)?;
        write_end(&mut w, "a:r")?;
        write_end(&mut w, "a:p")?;
    }
    write_end(&mut w, "p:txBody")?;
    write_end(&mut w, "p:sp")?;

    write_end(&mut w, "p:spTree")?;
    write_end(&mut w, "p:cSld")?;
    write_end(&mut w, "p:notes")?;
    finish_xml_writer(w)
}

fn build_slide_xml(
    slide: &SlideData,
    image_rids: &HashMap<usize, String>,
) -> Result<String> {
    let mut w = new_compact_xml_writer()?;
    write_start(
        &mut w,
        "p:sld",
        &[
            (
                "xmlns:p",
                "http://schemas.openxmlformats.org/presentationml/2006/main",
            ),
            (
                "xmlns:a",
                "http://schemas.openxmlformats.org/drawingml/2006/main",
            ),
            (
                "xmlns:r",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            ),
        ],
    )?;

    write_start(&mut w, "p:cSld", &[])?;

    // Background color
    if !slide.background_color.is_empty() {
        let hex = ooxml_rgb_hex(&slide.background_color);
        write_start(&mut w, "p:bg", &[])?;
        write_start(&mut w, "p:bgPr", &[])?;
        write_start(&mut w, "a:solidFill", &[])?;
        write_empty(&mut w, "a:srgbClr", &[("val", &hex)])?;
        write_end(&mut w, "a:solidFill")?;
        write_empty(&mut w, "a:effectLst", &[])?;
        write_end(&mut w, "p:bgPr")?;
        write_end(&mut w, "p:bg")?;
    }

    write_start(&mut w, "p:spTree", &[])?;
    write_start(&mut w, "p:nvGrpSpPr", &[])?;
    write_empty(&mut w, "p:cNvPr", &[("id", "1"), ("name", "")])?;
    write_empty(&mut w, "p:cNvGrpSpPr", &[])?;
    write_empty(&mut w, "p:nvPr", &[])?;
    write_end(&mut w, "p:nvGrpSpPr")?;
    write_empty(&mut w, "p:grpSpPr", &[])?;

    for (el_idx, el) in slide.elements.iter().enumerate() {
        let shape_id = el_idx + 2;
        match &el.kind {
            SlideElementKind::TextBox {
                text,
                text_style,
                fill,
                stroke,
            } => {
                write_shape_or_textbox(
                    &mut w,
                    shape_id,
                    el,
                    true,
                    ShapeKind::Rect,
                    fill.as_deref(),
                    stroke.as_deref(),
                    if stroke.is_some() { 1.0 } else { 0.0 },
                    text,
                    text_style,
                )?;
            }
            SlideElementKind::Shape {
                shape_kind,
                fill,
                stroke,
                stroke_width,
                text,
                text_style,
            } => {
                write_shape_or_textbox(
                    &mut w,
                    shape_id,
                    el,
                    false,
                    *shape_kind,
                    fill.as_deref(),
                    stroke.as_deref(),
                    *stroke_width,
                    text,
                    text_style,
                )?;
            }
            SlideElementKind::Image { .. } => {
                if let Some(rid) = image_rids.get(&el_idx) {
                    write_slide_pic(&mut w, shape_id, el, rid)?;
                }
            }
            SlideElementKind::Table {
                rows,
                header_fill,
                cell_fill,
                text_color,
            } => {
                write_slide_table(
                    &mut w,
                    shape_id,
                    el,
                    rows,
                    header_fill.as_deref(),
                    cell_fill.as_deref(),
                    text_color.as_deref(),
                )?;
            }
        }
    }

    write_end(&mut w, "p:spTree")?;
    write_end(&mut w, "p:cSld")?;

    match slide.transition {
        SlideTransition::None => {}
        SlideTransition::Fade => {
            write_start(&mut w, "p:transition", &[])?;
            write_empty(&mut w, "p:fade", &[])?;
            write_end(&mut w, "p:transition")?;
        }
        SlideTransition::Slide => {
            write_start(&mut w, "p:transition", &[])?;
            write_empty(&mut w, "p:push", &[("dir", "l")])?;
            write_end(&mut w, "p:transition")?;
        }
    }

    write_end(&mut w, "p:sld")?;
    finish_xml_writer(w)
}

fn write_xfrm<W: std::io::Write>(w: &mut quick_xml::Writer<W>, el: &SlideElement) -> Result<()> {
    let x = (el.x * EMU_PER_PT).round() as i64;
    let y = (el.y * EMU_PER_PT).round() as i64;
    let cx = (el.width.max(1.0) * EMU_PER_PT).round() as i64;
    let cy = (el.height.max(1.0) * EMU_PER_PT).round() as i64;
    let x_s = x.to_string();
    let y_s = y.to_string();
    let cx_s = cx.to_string();
    let cy_s = cy.to_string();

    if el.rotation.abs() > 0.001 {
        let rot = (el.rotation * ROT_PER_DEG).round() as i64;
        let rot_s = rot.to_string();
        write_start(w, "a:xfrm", &[("rot", &rot_s)])?;
    } else {
        write_start(w, "a:xfrm", &[])?;
    }
    write_empty(w, "a:off", &[("x", &x_s), ("y", &y_s)])?;
    write_empty(w, "a:ext", &[("cx", &cx_s), ("cy", &cy_s)])?;
    write_end(w, "a:xfrm")?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn write_shape_or_textbox<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    shape_id: usize,
    el: &SlideElement,
    is_textbox: bool,
    shape_kind: ShapeKind,
    fill: Option<&str>,
    stroke: Option<&str>,
    stroke_width: f64,
    text: &str,
    text_style: &SlideTextStyle,
) -> Result<()> {
    let id_s = shape_id.to_string();
    let name_s = if el.id.is_empty() {
        format!("Element {shape_id}")
    } else {
        el.id.clone()
    };

    write_start(w, "p:sp", &[])?;
    write_start(w, "p:nvSpPr", &[])?;
    write_empty(w, "p:cNvPr", &[("id", &id_s), ("name", &name_s)])?;
    if is_textbox {
        write_empty(&mut *w, "p:cNvSpPr", &[("txBox", "1")])?;
    } else {
        write_empty(&mut *w, "p:cNvSpPr", &[])?;
    }
    write_empty(w, "p:nvPr", &[])?;
    write_end(w, "p:nvSpPr")?;

    write_start(w, "p:spPr", &[])?;
    write_xfrm(w, el)?;
    let prst = match shape_kind {
        ShapeKind::Rect => "rect",
        ShapeKind::RoundedRect => "roundRect",
        ShapeKind::Ellipse => "ellipse",
        ShapeKind::Triangle => "triangle",
        ShapeKind::Arrow => "rightArrow",
        ShapeKind::Line => "line",
    };
    write_start(w, "a:prstGeom", &[("prst", prst)])?;
    write_empty(w, "a:avLst", &[])?;
    write_end(w, "a:prstGeom")?;

    if let Some(f) = fill {
        let hex = ooxml_rgb_hex(f);
        write_start(w, "a:solidFill", &[])?;
        write_empty(w, "a:srgbClr", &[("val", &hex)])?;
        write_end(w, "a:solidFill")?;
    } else {
        write_empty(w, "a:noFill", &[])?;
    }

    if let Some(st) = stroke {
        let hex = ooxml_rgb_hex(st);
        let w_emu = (stroke_width.max(0.5) * EMU_PER_PT).round() as i64;
        let w_s = w_emu.to_string();
        write_start(w, "a:ln", &[("w", &w_s)])?;
        write_start(w, "a:solidFill", &[])?;
        write_empty(w, "a:srgbClr", &[("val", &hex)])?;
        write_end(w, "a:solidFill")?;
        write_end(w, "a:ln")?;
    }
    write_end(w, "p:spPr")?;

    write_tx_body(w, text, text_style)?;
    write_end(w, "p:sp")?;
    Ok(())
}

fn write_tx_body<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    text: &str,
    style: &SlideTextStyle,
) -> Result<()> {
    write_start(w, "p:txBody", &[])?;
    write_empty(w, "a:bodyPr", &[("wrap", "square")])?;
    write_empty(w, "a:lstStyle", &[])?;

    let algn = match style.align {
        TextAlign::Left => "l",
        TextAlign::Center => "ctr",
        TextAlign::Right => "r",
        TextAlign::Justify => "just",
    };

    for line in text.split('\n') {
        write_start(w, "a:p", &[])?;
        write_empty(w, "a:pPr", &[("algn", algn)])?;
        write_start(w, "a:r", &[])?;

        let sz_s;
        let mut rpr_attrs = vec![("lang", "tr-TR")];
        if let Some(pt) = style.font_size_pt {
            sz_s = ((pt * 100.0).round() as i64).to_string();
            rpr_attrs.push(("sz", &sz_s));
        }
        if style.bold {
            rpr_attrs.push(("b", "1"));
        }
        if style.italic {
            rpr_attrs.push(("i", "1"));
        }
        if style.underline {
            rpr_attrs.push(("u", "sng"));
        }

        let has_children = style.color.is_some() || style.font_family.is_some();
        if has_children {
            write_start(w, "a:rPr", &rpr_attrs)?;
            if let Some(ref c) = style.color {
                let hex = ooxml_rgb_hex(c);
                write_start(w, "a:solidFill", &[])?;
                write_empty(w, "a:srgbClr", &[("val", &hex)])?;
                write_end(w, "a:solidFill")?;
            }
            if let Some(ref ff) = style.font_family {
                write_empty(w, "a:latin", &[("typeface", ff)])?;
            }
            write_end(w, "a:rPr")?;
        } else {
            write_empty(w, "a:rPr", &rpr_attrs)?;
        }

        write_text_elem(w, "a:t", &[], line)?;
        write_end(w, "a:r")?;
        write_end(w, "a:p")?;
    }

    write_end(w, "p:txBody")?;
    Ok(())
}

fn write_slide_pic<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    shape_id: usize,
    el: &SlideElement,
    rid: &str,
) -> Result<()> {
    let id_s = shape_id.to_string();
    let name_s = if el.id.is_empty() {
        format!("Picture {shape_id}")
    } else {
        el.id.clone()
    };

    write_start(w, "p:pic", &[])?;
    write_start(w, "p:nvPicPr", &[])?;
    write_empty(w, "p:cNvPr", &[("id", &id_s), ("name", &name_s)])?;
    write_empty(&mut *w, "p:cNvPicPr", &[])?;
    write_empty(w, "p:nvPr", &[])?;
    write_end(w, "p:nvPicPr")?;

    write_start(w, "p:blipFill", &[])?;
    write_empty(w, "a:blip", &[("r:embed", rid)])?;
    write_start(w, "a:stretch", &[])?;
    write_empty(w, "a:fillRect", &[])?;
    write_end(w, "a:stretch")?;
    write_end(w, "p:blipFill")?;

    write_start(w, "p:spPr", &[])?;
    write_xfrm(w, el)?;
    write_start(w, "a:prstGeom", &[("prst", "rect")])?;
    write_empty(w, "a:avLst", &[])?;
    write_end(w, "a:prstGeom")?;
    write_end(w, "p:spPr")?;

    write_end(w, "p:pic")?;
    Ok(())
}

fn write_slide_table<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    shape_id: usize,
    el: &SlideElement,
    rows: &[Vec<String>],
    header_fill: Option<&str>,
    cell_fill: Option<&str>,
    text_color: Option<&str>,
) -> Result<()> {
    let id_s = shape_id.to_string();
    let name_s = if el.id.is_empty() {
        format!("Table {shape_id}")
    } else {
        el.id.clone()
    };

    write_start(w, "p:graphicFrame", &[])?;
    write_start(w, "p:nvGraphicFramePr", &[])?;
    write_empty(w, "p:cNvPr", &[("id", &id_s), ("name", &name_s)])?;
    write_empty(w, "p:cNvGraphicFramePr", &[])?;
    write_empty(w, "p:nvPr", &[])?;
    write_end(w, "p:nvGraphicFramePr")?;

    // xfrm directly under graphicFrame (p:xfrm)
    let x_s = ((el.x * EMU_PER_PT).round() as i64).to_string();
    let y_s = ((el.y * EMU_PER_PT).round() as i64).to_string();
    let cx_s = ((el.width.max(1.0) * EMU_PER_PT).round() as i64).to_string();
    let cy_s = ((el.height.max(1.0) * EMU_PER_PT).round() as i64).to_string();
    if el.rotation.abs() > 0.001 {
        let rot_s = ((el.rotation * ROT_PER_DEG).round() as i64).to_string();
        write_start(w, "p:xfrm", &[("rot", &rot_s)])?;
    } else {
        write_start(w, "p:xfrm", &[])?;
    }
    write_empty(w, "a:off", &[("x", &x_s), ("y", &y_s)])?;
    write_empty(w, "a:ext", &[("cx", &cx_s), ("cy", &cy_s)])?;
    write_end(w, "p:xfrm")?;

    write_start(w, "a:graphic", &[])?;
    write_start(
        w,
        "a:graphicData",
        &[("uri", "http://schemas.openxmlformats.org/drawingml/2006/table")],
    )?;
    write_start(w, "a:tbl", &[])?;
    write_empty(w, "a:tblPr", &[("firstRow", "1")])?;

    let num_cols = rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
    let col_w = ((el.width.max(1.0) * EMU_PER_PT) / (num_cols as f64)).round() as i64;
    let col_w_s = col_w.to_string();
    write_start(w, "a:tblGrid", &[])?;
    for _ in 0..num_cols {
        write_empty(w, "a:gridCol", &[("w", &col_w_s)])?;
    }
    write_end(w, "a:tblGrid")?;

    let row_h = ((el.height.max(1.0) * EMU_PER_PT) / (rows.len().max(1) as f64)).round() as i64;
    let row_h_s = row_h.to_string();

    for (r_idx, row) in rows.iter().enumerate() {
        write_start(w, "a:tr", &[("h", &row_h_s)])?;
        let fill = if r_idx == 0 { header_fill } else { cell_fill };
        for cell_text in row {
            write_start(w, "a:tc", &[])?;
            write_start(w, "a:txBody", &[])?;
            write_empty(w, "a:bodyPr", &[])?;
            write_empty(w, "a:lstStyle", &[])?;
            write_start(w, "a:p", &[])?;
            write_start(w, "a:r", &[])?;
            if let Some(tc) = text_color {
                let hex = ooxml_rgb_hex(tc);
                write_start(w, "a:rPr", &[("lang", "tr-TR")])?;
                write_start(w, "a:solidFill", &[])?;
                write_empty(w, "a:srgbClr", &[("val", &hex)])?;
                write_end(w, "a:solidFill")?;
                write_end(w, "a:rPr")?;
            } else {
                write_empty(w, "a:rPr", &[("lang", "tr-TR")])?;
            }
            write_text_elem(w, "a:t", &[], cell_text)?;
            write_end(w, "a:r")?;
            write_end(w, "a:p")?;
            write_end(w, "a:txBody")?;

            if let Some(f) = fill {
                let hex = ooxml_rgb_hex(f);
                write_start(w, "a:tcPr", &[])?;
                write_start(w, "a:solidFill", &[])?;
                write_empty(w, "a:srgbClr", &[("val", &hex)])?;
                write_end(w, "a:solidFill")?;
                write_end(w, "a:tcPr")?;
            } else {
                write_empty(w, "a:tcPr", &[])?;
            }
            write_end(w, "a:tc")?;
        }
        write_end(w, "a:tr")?;
    }

    write_end(w, "a:tbl")?;
    write_end(w, "a:graphicData")?;
    write_end(w, "a:graphic")?;
    write_end(w, "p:graphicFrame")?;
    Ok(())
}

// ============================================================================
// XML Parsers
// ============================================================================

fn slide_rels_path_for(slide_path: &str) -> String {
    if let Some((dir, file)) = slide_path.rsplit_once('/') {
        format!("{dir}/_rels/{file}.rels")
    } else {
        format!("_rels/{slide_path}.rels")
    }
}

fn slide_dir_for(slide_path: &str) -> String {
    if let Some((dir, _)) = slide_path.rsplit_once('/') {
        format!("{dir}/")
    } else {
        String::new()
    }
}

fn parse_presentation_xml(xml: &str) -> Result<(AspectRatio, Vec<String>)> {
    let mut reader = Reader::from_str(xml);
    let mut aspect_ratio = AspectRatio::Ratio16x9;
    let mut slide_rids = Vec::new();

    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) => match e.local_name().as_ref() {
                b"sldId" => {
                    if let Some(rid) = attr_val(&e, &reader, b"id")? {
                        // In <p:sldId id="256" r:id="rId1"/>, both have local_name "id" -> check prefixed or take second
                        // Wait: attr_val returns first local_name match! Let's inspect attributes specifically for r:id!
                        let _ = rid;
                    }
                    let mut found_rid = None;
                    for attr in e.attributes() {
                        let attr = attr?;
                        let key_bytes = attr.key.as_ref();
                        if key_bytes == b"r:id" || key_bytes.ends_with(b":id") {
                            found_rid = Some(
                                attr.decode_and_unescape_value(reader.decoder())?
                                    .into_owned(),
                            );
                            break;
                        }
                    }
                    if let Some(rid) = found_rid {
                        slide_rids.push(rid);
                    }
                }
                b"sldSz" => {
                    let typ = attr_val(&e, &reader, b"type")?;
                    if typ.as_deref() == Some("screen4x3") {
                        aspect_ratio = AspectRatio::Ratio4x3;
                    } else if let (Some(cx), Some(cy)) = (
                        attr_val(&e, &reader, b"cx")?.and_then(|s| s.parse::<f64>().ok()),
                        attr_val(&e, &reader, b"cy")?.and_then(|s| s.parse::<f64>().ok()),
                    ) {
                        if cy > 0.0 && (cx / cy) < 1.5 {
                            aspect_ratio = AspectRatio::Ratio4x3;
                        } else {
                            aspect_ratio = AspectRatio::Ratio16x9;
                        }
                    }
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    Ok((aspect_ratio, slide_rids))
}

struct VeltroSlideMeta {
    id: String,
    layout: SlideLayout,
    z_indices: Vec<i32>,
}

struct VeltroPresMeta {
    theme_id: String,
    slides: Vec<VeltroSlideMeta>,
}

fn parse_veltro_meta(xml: &str) -> Result<VeltroPresMeta> {
    let mut reader = Reader::from_str(xml);
    let mut theme_id = "default".to_string();
    let mut slides = Vec::new();
    let mut cur_slide: Option<VeltroSlideMeta> = None;

    loop {
        match reader.read_event()? {
            Event::Start(e) => match e.local_name().as_ref() {
                b"veltroPresMeta" => {
                    if let Some(t) = attr_val(&e, &reader, b"themeId")? {
                        theme_id = t;
                    }
                }
                b"slide" => {
                    let id = attr_val(&e, &reader, b"id")?.unwrap_or_default();
                    let layout = match attr_val(&e, &reader, b"layout")?.as_deref() {
                        Some("Title") => SlideLayout::Title,
                        Some("TwoColumn") => SlideLayout::TwoColumn,
                        Some("SectionHeader") => SlideLayout::SectionHeader,
                        Some("Blank") => SlideLayout::Blank,
                        _ => SlideLayout::TitleAndContent,
                    };
                    cur_slide = Some(VeltroSlideMeta {
                        id,
                        layout,
                        z_indices: Vec::new(),
                    });
                }
                _ => {}
            },
            Event::Empty(e) => match e.local_name().as_ref() {
                b"slide" => {
                    let id = attr_val(&e, &reader, b"id")?.unwrap_or_default();
                    let layout = match attr_val(&e, &reader, b"layout")?.as_deref() {
                        Some("Title") => SlideLayout::Title,
                        Some("TwoColumn") => SlideLayout::TwoColumn,
                        Some("SectionHeader") => SlideLayout::SectionHeader,
                        Some("Blank") => SlideLayout::Blank,
                        _ => SlideLayout::TitleAndContent,
                    };
                    slides.push(VeltroSlideMeta {
                        id,
                        layout,
                        z_indices: Vec::new(),
                    });
                }
                b"el" => {
                    if let Some(ref mut s) = cur_slide {
                        let z = attr_val(&e, &reader, b"z")?
                            .and_then(|v| v.parse::<i32>().ok())
                            .unwrap_or(s.z_indices.len() as i32);
                        s.z_indices.push(z);
                    }
                }
                _ => {}
            },
            Event::End(e) if e.local_name().as_ref() == b"slide" => {
                if let Some(s) = cur_slide.take() {
                    slides.push(s);
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }

    Ok(VeltroPresMeta { theme_id, slides })
}

fn parse_notes_xml(xml: &str) -> Result<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut lines: Vec<String> = Vec::new();
    let mut in_p = false;
    let mut in_t = false;
    let mut cur_line = String::new();

    loop {
        match reader.read_event()? {
            Event::Start(e) => match e.local_name().as_ref() {
                b"p" => {
                    in_p = true;
                    cur_line.clear();
                }
                b"t" if in_p => in_t = true,
                _ => {}
            },
            Event::Text(e) => {
                if in_p && in_t {
                    cur_line.push_str(&e.unescape()?);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"t" => in_t = false,
                b"p" if in_p => {
                    in_p = false;
                    lines.push(std::mem::take(&mut cur_line));
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(lines.join("\n"))
}

enum ElementParseMode {
    None,
    Shape,
    Pic,
    Table,
}

fn parse_slide_xml<R: std::io::Read + std::io::Seek>(
    xml: &str,
    rels: &HashMap<String, RelEntry>,
    slide_base: &str,
    archive: &mut ZipArchive<R>,
    slide_idx: usize,
) -> Result<SlideData> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut slide = SlideData {
        id: format!("slide-{}", slide_idx + 1),
        ..Default::default()
    };

    let mut in_bg = false;
    let mut in_transition = false;

    let mut mode = ElementParseMode::None;
    let mut el_id = String::new();
    let mut el_x = 0.0;
    let mut el_y = 0.0;
    let mut el_w = 100.0;
    let mut el_h = 50.0;
    let mut el_rot = 0.0;

    // Shape / TextBox fields
    let mut is_textbox = false;
    let mut shape_kind = ShapeKind::Rect;
    let mut sp_fill: Option<String> = None;
    let mut sp_stroke: Option<String> = None;
    let mut sp_stroke_w: f64 = 0.0;
    let mut in_sp_pr = false;
    let mut in_ln = false;
    let mut in_tx_body = false;
    let mut tx_lines: Vec<String> = Vec::new();
    let mut cur_line = String::new();
    let mut in_ap = false;
    let mut in_at = false;
    let mut text_style = SlideTextStyle::default();
    let mut in_rpr = false;

    // Image fields
    let mut pic_rid: Option<String> = None;

    // Table fields
    let mut tbl_rows: Vec<Vec<String>> = Vec::new();
    let mut cur_tbl_row: Vec<String> = Vec::new();
    let mut cur_tbl_cell_lines: Vec<String> = Vec::new();
    let mut tbl_header_fill: Option<String> = None;
    let mut tbl_cell_fill: Option<String> = None;
    let mut tbl_text_color: Option<String> = None;
    let mut in_tc = false;
    let mut in_tc_pr = false;

    loop {
        match reader.read_event()? {
            Event::Start(e) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"bg" => in_bg = true,
                    b"srgbClr" if in_bg => {
                        if let Some(v) = attr_val(&e, &reader, b"val")? {
                            if let Some(hex) = normalize_hex_color(&v) {
                                slide.background_color = hex;
                            }
                        }
                    }
                    b"transition" => in_transition = true,
                    b"fade" if in_transition => slide.transition = SlideTransition::Fade,
                    b"push" | b"wipe" | b"cover" if in_transition => {
                        slide.transition = SlideTransition::Slide;
                    }
                    b"sp" if matches!(mode, ElementParseMode::None) => {
                        mode = ElementParseMode::Shape;
                        el_id.clear();
                        el_x = 0.0;
                        el_y = 0.0;
                        el_w = 100.0;
                        el_h = 50.0;
                        el_rot = 0.0;
                        is_textbox = false;
                        shape_kind = ShapeKind::Rect;
                        sp_fill = None;
                        sp_stroke = None;
                        sp_stroke_w = 0.0;
                        tx_lines.clear();
                        text_style = SlideTextStyle::default();
                    }
                    b"pic" if matches!(mode, ElementParseMode::None) => {
                        mode = ElementParseMode::Pic;
                        el_id.clear();
                        el_x = 0.0;
                        el_y = 0.0;
                        el_w = 100.0;
                        el_h = 50.0;
                        el_rot = 0.0;
                        pic_rid = None;
                    }
                    b"graphicFrame" if matches!(mode, ElementParseMode::None) => {
                        mode = ElementParseMode::Table;
                        el_id.clear();
                        el_x = 0.0;
                        el_y = 0.0;
                        el_w = 100.0;
                        el_h = 50.0;
                        el_rot = 0.0;
                        tbl_rows.clear();
                        tbl_header_fill = None;
                        tbl_cell_fill = None;
                        tbl_text_color = None;
                    }
                    _ if !matches!(mode, ElementParseMode::None) => {
                        match local.as_ref() {
                            b"spPr" => in_sp_pr = true,
                            b"ln" if in_sp_pr => {
                                in_ln = true;
                                if let Some(w_emu) =
                                    attr_val(&e, &reader, b"w")?.and_then(|s| s.parse::<f64>().ok())
                                {
                                    sp_stroke_w = (w_emu / EMU_PER_PT * 100.0).round() / 100.0;
                                } else {
                                    sp_stroke_w = 1.0;
                                }
                            }
                            b"txBody" => in_tx_body = true,
                            b"tr" if matches!(mode, ElementParseMode::Table) => {
                                cur_tbl_row.clear();
                            }
                            b"tc" if matches!(mode, ElementParseMode::Table) => {
                                in_tc = true;
                                cur_tbl_cell_lines.clear();
                            }
                            b"tcPr" if in_tc => in_tc_pr = true,
                            b"p" if in_tx_body => {
                                in_ap = true;
                                cur_line.clear();
                            }
                            b"rPr" if in_tx_body => {
                                in_rpr = true;
                                parse_rpr_attrs(
                                    &e,
                                    &reader,
                                    &mut text_style,
                                    matches!(mode, ElementParseMode::Table),
                                )?;
                            }
                            b"t" if in_ap => in_at = true,
                            _ => handle_element_attr_event(
                                &e,
                                &reader,
                                &mode,
                                in_sp_pr,
                                in_ln,
                                in_rpr,
                                in_tc_pr,
                                tbl_rows.len(),
                                &mut el_id,
                                &mut el_x,
                                &mut el_y,
                                &mut el_w,
                                &mut el_h,
                                &mut el_rot,
                                &mut is_textbox,
                                &mut shape_kind,
                                &mut sp_fill,
                                &mut sp_stroke,
                                &mut text_style,
                                &mut pic_rid,
                                &mut tbl_header_fill,
                                &mut tbl_cell_fill,
                                &mut tbl_text_color,
                            )?,
                        }
                    }
                    _ => {}
                }
            }
            Event::Empty(e) => {
                let local = e.local_name();
                if in_bg && local.as_ref() == b"srgbClr" {
                    if let Some(v) = attr_val(&e, &reader, b"val")? {
                        if let Some(hex) = normalize_hex_color(&v) {
                            slide.background_color = hex;
                        }
                    }
                } else if in_transition {
                    match local.as_ref() {
                        b"fade" => slide.transition = SlideTransition::Fade,
                        b"push" | b"wipe" | b"cover" => {
                            slide.transition = SlideTransition::Slide;
                        }
                        _ => {}
                    }
                } else if !matches!(mode, ElementParseMode::None) {
                    if local.as_ref() == b"rPr" && in_tx_body {
                        parse_rpr_attrs(
                            &e,
                            &reader,
                            &mut text_style,
                            matches!(mode, ElementParseMode::Table),
                        )?;
                    } else {
                        handle_element_attr_event(
                            &e,
                            &reader,
                            &mode,
                            in_sp_pr,
                            in_ln,
                            in_rpr,
                            in_tc_pr,
                            tbl_rows.len(),
                            &mut el_id,
                            &mut el_x,
                            &mut el_y,
                            &mut el_w,
                            &mut el_h,
                            &mut el_rot,
                            &mut is_textbox,
                            &mut shape_kind,
                            &mut sp_fill,
                            &mut sp_stroke,
                            &mut text_style,
                            &mut pic_rid,
                            &mut tbl_header_fill,
                            &mut tbl_cell_fill,
                            &mut tbl_text_color,
                        )?;
                    }
                }
            }
            Event::Text(e) => {
                if in_at && in_ap {
                    cur_line.push_str(&e.unescape()?);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"bg" => in_bg = false,
                b"transition" => in_transition = false,
                b"t" => in_at = false,
                b"rPr" => in_rpr = false,
                b"p" if in_ap => {
                    in_ap = false;
                    let line = std::mem::take(&mut cur_line);
                    if in_tc {
                        cur_tbl_cell_lines.push(line);
                    } else {
                        tx_lines.push(line);
                    }
                }
                b"txBody" => in_tx_body = false,
                b"ln" => in_ln = false,
                b"spPr" => in_sp_pr = false,
                b"tcPr" => in_tc_pr = false,
                b"tc" if in_tc => {
                    in_tc = false;
                    cur_tbl_row.push(cur_tbl_cell_lines.join("\n"));
                }
                b"tr" if matches!(mode, ElementParseMode::Table) => {
                    tbl_rows.push(std::mem::take(&mut cur_tbl_row));
                }
                b"sp" if matches!(mode, ElementParseMode::Shape) => {
                    mode = ElementParseMode::None;
                    let z = slide.elements.len() as i32;
                    let text = tx_lines.join("\n");
                    let kind = if is_textbox {
                        SlideElementKind::TextBox {
                            text,
                            text_style: text_style.clone(),
                            fill: sp_fill.take(),
                            stroke: sp_stroke.take(),
                        }
                    } else {
                        SlideElementKind::Shape {
                            shape_kind,
                            fill: sp_fill.take(),
                            stroke: sp_stroke.take(),
                            stroke_width: sp_stroke_w,
                            text,
                            text_style: text_style.clone(),
                        }
                    };
                    slide.elements.push(SlideElement {
                        id: el_id.clone(),
                        x: el_x,
                        y: el_y,
                        width: el_w,
                        height: el_h,
                        rotation: el_rot,
                        z_index: z,
                        kind,
                    });
                }
                b"pic" if matches!(mode, ElementParseMode::Pic) => {
                    mode = ElementParseMode::None;
                    if let Some(rid) = pic_rid.take() {
                        if let Some(rel) = rels.get(&rid) {
                            let img_path = resolve_rel_target(slide_base, &rel.target);
                            if let Some(bytes) = read_zip_bytes(archive, &img_path)? {
                                let z = slide.elements.len() as i32;
                                slide.elements.push(SlideElement {
                                    id: el_id.clone(),
                                    x: el_x,
                                    y: el_y,
                                    width: el_w,
                                    height: el_h,
                                    rotation: el_rot,
                                    z_index: z,
                                    kind: SlideElementKind::Image {
                                        data_base64: BASE64.encode(bytes),
                                        mime: mime_from_ext(&img_path).to_string(),
                                    },
                                });
                            }
                        }
                    }
                }
                b"graphicFrame" if matches!(mode, ElementParseMode::Table) => {
                    mode = ElementParseMode::None;
                    if !tbl_rows.is_empty() {
                        let z = slide.elements.len() as i32;
                        slide.elements.push(SlideElement {
                            id: el_id.clone(),
                            x: el_x,
                            y: el_y,
                            width: el_w,
                            height: el_h,
                            rotation: el_rot,
                            z_index: z,
                            kind: SlideElementKind::Table {
                                rows: std::mem::take(&mut tbl_rows),
                                header_fill: tbl_header_fill.take(),
                                cell_fill: tbl_cell_fill.take(),
                                text_color: tbl_text_color.take(),
                            },
                        });
                    }
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    Ok(slide)
}

fn parse_rpr_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    style: &mut SlideTextStyle,
    is_table: bool,
) -> Result<()> {
    if is_table {
        return Ok(());
    }
    if let Some(sz) = attr_val(e, reader, b"sz")?.and_then(|s| s.parse::<f64>().ok()) {
        style.font_size_pt = Some((sz / 100.0 * 100.0).round() / 100.0);
    }
    if let Some(b) = attr_val(e, reader, b"b")? {
        style.bold = b == "1" || b.eq_ignore_ascii_case("true");
    }
    if let Some(i) = attr_val(e, reader, b"i")? {
        style.italic = i == "1" || i.eq_ignore_ascii_case("true");
    }
    if let Some(u) = attr_val(e, reader, b"u")? {
        style.underline = !u.eq_ignore_ascii_case("none");
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn handle_element_attr_event(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    mode: &ElementParseMode,
    in_sp_pr: bool,
    in_ln: bool,
    in_rpr: bool,
    in_tc_pr: bool,
    cur_row_idx: usize,
    el_id: &mut String,
    el_x: &mut f64,
    el_y: &mut f64,
    el_w: &mut f64,
    el_h: &mut f64,
    el_rot: &mut f64,
    is_textbox: &mut bool,
    shape_kind: &mut ShapeKind,
    sp_fill: &mut Option<String>,
    sp_stroke: &mut Option<String>,
    text_style: &mut SlideTextStyle,
    pic_rid: &mut Option<String>,
    tbl_header_fill: &mut Option<String>,
    tbl_cell_fill: &mut Option<String>,
    tbl_text_color: &mut Option<String>,
) -> Result<()> {
    match e.local_name().as_ref() {
        b"cNvPr" => {
            if let Some(name) = attr_val(e, reader, b"name")? {
                if el_id.is_empty() {
                    *el_id = name;
                }
            }
        }
        b"cNvSpPr" => {
            if let Some(tb) = attr_val(e, reader, b"txBox")? {
                if tb == "1" || tb.eq_ignore_ascii_case("true") {
                    *is_textbox = true;
                }
            }
        }
        b"xfrm" => {
            if let Some(r) = attr_val(e, reader, b"rot")?.and_then(|s| s.parse::<f64>().ok()) {
                *el_rot = (r / ROT_PER_DEG * 100.0).round() / 100.0;
            }
        }
        b"off" => {
            if let Some(x) = attr_val(e, reader, b"x")?.and_then(|s| s.parse::<f64>().ok()) {
                *el_x = (x / EMU_PER_PT * 100.0).round() / 100.0;
            }
            if let Some(y) = attr_val(e, reader, b"y")?.and_then(|s| s.parse::<f64>().ok()) {
                *el_y = (y / EMU_PER_PT * 100.0).round() / 100.0;
            }
        }
        b"ext" => {
            if let Some(cx) = attr_val(e, reader, b"cx")?.and_then(|s| s.parse::<f64>().ok()) {
                *el_w = (cx / EMU_PER_PT * 100.0).round() / 100.0;
            }
            if let Some(cy) = attr_val(e, reader, b"cy")?.and_then(|s| s.parse::<f64>().ok()) {
                *el_h = (cy / EMU_PER_PT * 100.0).round() / 100.0;
            }
        }
        b"prstGeom" if in_sp_pr => {
            if let Some(prst) = attr_val(e, reader, b"prst")? {
                *shape_kind = match prst.as_str() {
                    "roundRect" => ShapeKind::RoundedRect,
                    "ellipse" => ShapeKind::Ellipse,
                    "triangle" => ShapeKind::Triangle,
                    "rightArrow" => ShapeKind::Arrow,
                    "line" => ShapeKind::Line,
                    _ => ShapeKind::Rect,
                };
            }
        }
        b"pPr" => {
            if let Some(algn) = attr_val(e, reader, b"algn")? {
                text_style.align = match algn.as_str() {
                    "ctr" => TextAlign::Center,
                    "r" => TextAlign::Right,
                    "just" => TextAlign::Justify,
                    _ => TextAlign::Left,
                };
            }
        }
        b"latin" if in_rpr => {
            if let Some(tf) = attr_val(e, reader, b"typeface")? {
                text_style.font_family = Some(tf);
            }
        }
        b"srgbClr" => {
            if let Some(val) = attr_val(e, reader, b"val")? {
                if let Some(hex) = normalize_hex_color(&val) {
                    if in_ln {
                        *sp_stroke = Some(hex);
                    } else if in_sp_pr {
                        *sp_fill = Some(hex);
                    } else if in_rpr {
                        if matches!(mode, ElementParseMode::Table) {
                            if tbl_text_color.is_none() {
                                *tbl_text_color = Some(hex);
                            }
                        } else {
                            text_style.color = Some(hex);
                        }
                    } else if in_tc_pr {
                        if cur_row_idx == 0 {
                            if tbl_header_fill.is_none() {
                                *tbl_header_fill = Some(hex);
                            }
                        } else if tbl_cell_fill.is_none() {
                            *tbl_cell_fill = Some(hex);
                        }
                    }
                }
            }
        }
        b"blip" if matches!(mode, ElementParseMode::Pic) => {
            if let Some(embed) = attr_val(e, reader, b"embed")? {
                *pic_rid = Some(embed);
            }
        }
        _ => {}
    }
    Ok(())
}
