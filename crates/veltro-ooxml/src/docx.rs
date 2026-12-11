//! Pure Rust `.docx` (WordprocessingML) reader and writer.

use crate::error::{OoxmlError, Result};
use crate::model::{
    DocBlock, DocTableCell, DocTableRow, Orientation, PageSetup, PageSize, TextAlign, TextRun,
    WordDocument,
};
use crate::xml_util::{
    attr_val, ext_from_mime, finish_xml_writer, mime_from_ext, mm_to_twips, new_compact_xml_writer,
    new_xml_writer, normalize_hex_color, ooxml_rgb_hex, parse_rels, read_zip_bytes, read_zip_text,
    resolve_rel_target, twips_to_mm, write_empty, write_end, write_start, write_text_elem,
    write_zip_bytes, write_zip_str, RelEntry,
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

const EMU_PER_PX: f64 = 9525.0;

/// Read a `.docx` file from disk into a `WordDocument`.
pub fn read_docx(path: &Path) -> Result<WordDocument> {
    let bytes = fs::read(path)?;
    read_docx_bytes(&bytes)
}

/// Read a `.docx` byte slice into a `WordDocument`.
pub fn read_docx_bytes(bytes: &[u8]) -> Result<WordDocument> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;

    let doc_xml = read_zip_text(&mut archive, "word/document.xml")?
        .ok_or_else(|| OoxmlError::InvalidFormat("missing word/document.xml".into()))?;

    let rels = match read_zip_text(&mut archive, "word/_rels/document.xml.rels")? {
        Some(xml) => parse_rels(&xml)?,
        None => HashMap::new(),
    };

    let styles = match read_zip_text(&mut archive, "word/styles.xml")? {
        Some(xml) => parse_styles_heading_map(&xml)?,
        None => HashMap::new(),
    };

    let numbering_kinds = match read_zip_text(&mut archive, "word/numbering.xml")? {
        Some(xml) => parse_numbering_kinds(&xml)?,
        None => HashMap::new(),
    };

    let mut doc = parse_document_xml(&doc_xml, &rels, &styles, &numbering_kinds, &mut archive)?;

    // Read header/footer from rels or default paths if referenced
    let mut header_path: Option<String> = None;
    let mut footer_path: Option<String> = None;
    for rel in rels.values() {
        if rel.rel_type.ends_with("/header") && header_path.is_none() {
            header_path = Some(resolve_rel_target("word/", &rel.target));
        } else if rel.rel_type.ends_with("/footer") && footer_path.is_none() {
            footer_path = Some(resolve_rel_target("word/", &rel.target));
        }
    }
    if let Some(hp) = header_path {
        if let Some(hxml) = read_zip_text(&mut archive, &hp)? {
            let (text, _) = parse_header_footer_xml(&hxml)?;
            doc.header_text = text;
        }
    }
    if let Some(fp) = footer_path {
        if let Some(fxml) = read_zip_text(&mut archive, &fp)? {
            let (text, has_page) = parse_header_footer_xml(&fxml)?;
            doc.footer_text = text;
            doc.show_page_numbers = has_page;
        }
    }

    Ok(doc)
}

/// Write a `WordDocument` to a `.docx` file on disk.
pub fn write_docx(doc: &WordDocument, path: &Path) -> Result<()> {
    let bytes = write_docx_bytes(doc)?;
    fs::write(path, bytes)?;
    Ok(())
}

/// Serialize a `WordDocument` into `.docx` ZIP bytes.
pub fn write_docx_bytes(doc: &WordDocument) -> Result<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));

    let mut media_files: Vec<(String, Vec<u8>, String)> = Vec::new(); // (zip_path, bytes, ext)
    let mut image_rels: Vec<(String, String)> = Vec::new(); // (rId, target_relative_to_word)
    let mut media_exts: BTreeMap<String, String> = BTreeMap::new();

    // Pre-collect images so we can assign deterministic rIds
    let mut img_counter = 0usize;
    let mut block_image_rids: Vec<Option<String>> = Vec::with_capacity(doc.blocks.len());
    for block in &doc.blocks {
        if let DocBlock::Image {
            data_base64, mime, ..
        } = block
        {
            img_counter += 1;
            let raw = BASE64.decode(data_base64.trim())?;
            let ext = ext_from_mime(mime).to_string();
            let rel_target = format!("media/image{img_counter}.{ext}");
            let zip_path = format!("word/{rel_target}");
            let rid = format!("rIdImg{img_counter}");
            media_exts.insert(ext.clone(), mime.clone());
            media_files.push((zip_path, raw, ext));
            image_rels.push((rid.clone(), rel_target));
            block_image_rids.push(Some(rid));
        } else {
            block_image_rids.push(None);
        }
    }

    let has_header = !doc.header_text.is_empty();
    let has_footer = !doc.footer_text.is_empty() || doc.show_page_numbers;

    write_zip_str(
        &mut zip,
        "[Content_Types].xml",
        &build_content_types_xml(&media_exts, has_header, has_footer)?,
    )?;
    write_zip_str(&mut zip, "_rels/.rels", &build_root_rels_xml()?)?;
    write_zip_str(
        &mut zip,
        "word/_rels/document.xml.rels",
        &build_document_rels_xml(&image_rels, has_header, has_footer)?,
    )?;
    write_zip_str(&mut zip, "word/styles.xml", &build_styles_xml()?)?;
    write_zip_str(&mut zip, "word/numbering.xml", &build_numbering_xml()?)?;

    if has_header {
        write_zip_str(
            &mut zip,
            "word/header1.xml",
            &build_header_xml(&doc.header_text)?,
        )?;
    }
    if has_footer {
        write_zip_str(
            &mut zip,
            "word/footer1.xml",
            &build_footer_xml(&doc.footer_text, doc.show_page_numbers)?,
        )?;
    }

    for (zip_path, raw, _) in media_files {
        write_zip_bytes(&mut zip, &zip_path, &raw)?;
    }

    write_zip_str(
        &mut zip,
        "word/document.xml",
        &build_document_xml(doc, &block_image_rids, has_header, has_footer)?,
    )?;

    let cursor = zip.finish()?;
    Ok(cursor.into_inner())
}

// ============================================================================
// XML Builders
// ============================================================================

fn build_content_types_xml(
    media_exts: &BTreeMap<String, String>,
    has_header: bool,
    has_footer: bool,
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
            ("PartName", "/word/document.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
            ),
        ],
    )?;
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/word/styles.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
            ),
        ],
    )?;
    write_empty(
        &mut w,
        "Override",
        &[
            ("PartName", "/word/numbering.xml"),
            (
                "ContentType",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
            ),
        ],
    )?;
    if has_header {
        write_empty(
            &mut w,
            "Override",
            &[
                ("PartName", "/word/header1.xml"),
                (
                    "ContentType",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml",
                ),
            ],
        )?;
    }
    if has_footer {
        write_empty(
            &mut w,
            "Override",
            &[
                ("PartName", "/word/footer1.xml"),
                (
                    "ContentType",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml",
                ),
            ],
        )?;
    }
    write_end(&mut w, "Types")?;
    finish_xml_writer(w)
}

fn build_root_rels_xml() -> Result<String> {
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
            ("Target", "word/document.xml"),
        ],
    )?;
    write_end(&mut w, "Relationships")?;
    finish_xml_writer(w)
}

fn build_document_rels_xml(
    image_rels: &[(String, String)],
    has_header: bool,
    has_footer: bool,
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
    write_empty(
        &mut w,
        "Relationship",
        &[
            ("Id", "rIdStyles"),
            (
                "Type",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
            ),
            ("Target", "styles.xml"),
        ],
    )?;
    write_empty(
        &mut w,
        "Relationship",
        &[
            ("Id", "rIdNumbering"),
            (
                "Type",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
            ),
            ("Target", "numbering.xml"),
        ],
    )?;
    if has_header {
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", "rIdHeader"),
                (
                    "Type",
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header",
                ),
                ("Target", "header1.xml"),
            ],
        )?;
    }
    if has_footer {
        write_empty(
            &mut w,
            "Relationship",
            &[
                ("Id", "rIdFooter"),
                (
                    "Type",
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer",
                ),
                ("Target", "footer1.xml"),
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

fn build_styles_xml() -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "w:styles",
        &[(
            "xmlns:w",
            "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        )],
    )?;

    // Default Normal style
    write_start(
        &mut w,
        "w:style",
        &[
            ("w:type", "paragraph"),
            ("w:default", "1"),
            ("w:styleId", "Normal"),
        ],
    )?;
    write_empty(&mut w, "w:name", &[("w:val", "Normal")])?;
    write_start(&mut w, "w:rPr", &[])?;
    write_empty(
        &mut w,
        "w:rFonts",
        &[
            ("w:ascii", "Segoe UI"),
            ("w:hAnsi", "Segoe UI"),
            ("w:cs", "Segoe UI"),
        ],
    )?;
    write_empty(&mut w, "w:sz", &[("w:val", "22")])?;
    write_end(&mut w, "w:rPr")?;
    write_end(&mut w, "w:style")?;

    // Heading 1..6
    let heading_sizes = [48, 36, 28, 24, 22, 20];
    for (idx, sz) in heading_sizes.iter().enumerate() {
        let lvl = idx + 1;
        let id = format!("Heading{lvl}");
        let name = format!("heading {lvl}");
        let sz_s = sz.to_string();
        write_start(
            &mut w,
            "w:style",
            &[("w:type", "paragraph"), ("w:styleId", &id)],
        )?;
        write_empty(&mut w, "w:name", &[("w:val", &name)])?;
        write_empty(&mut w, "w:basedOn", &[("w:val", "Normal")])?;
        write_start(&mut w, "w:rPr", &[])?;
        write_empty(&mut w, "w:b", &[])?;
        write_empty(&mut w, "w:sz", &[("w:val", &sz_s)])?;
        write_end(&mut w, "w:rPr")?;
        write_end(&mut w, "w:style")?;
    }

    write_end(&mut w, "w:styles")?;
    finish_xml_writer(w)
}

fn build_numbering_xml() -> Result<String> {
    let mut w = new_xml_writer()?;
    write_start(
        &mut w,
        "w:numbering",
        &[(
            "xmlns:w",
            "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        )],
    )?;

    // AbstractNum 1: bullet
    write_start(&mut w, "w:abstractNum", &[("w:abstractNumId", "1")])?;
    write_start(&mut w, "w:lvl", &[("w:ilvl", "0")])?;
    write_empty(&mut w, "w:start", &[("w:val", "1")])?;
    write_empty(&mut w, "w:numFmt", &[("w:val", "bullet")])?;
    write_empty(&mut w, "w:lvlText", &[("w:val", "•")])?;
    write_empty(&mut w, "w:lvlJc", &[("w:val", "left")])?;
    write_end(&mut w, "w:lvl")?;
    write_end(&mut w, "w:abstractNum")?;

    // AbstractNum 2: decimal
    write_start(&mut w, "w:abstractNum", &[("w:abstractNumId", "2")])?;
    write_start(&mut w, "w:lvl", &[("w:ilvl", "0")])?;
    write_empty(&mut w, "w:start", &[("w:val", "1")])?;
    write_empty(&mut w, "w:numFmt", &[("w:val", "decimal")])?;
    write_empty(&mut w, "w:lvlText", &[("w:val", "%1.")])?;
    write_empty(&mut w, "w:lvlJc", &[("w:val", "left")])?;
    write_end(&mut w, "w:lvl")?;
    write_end(&mut w, "w:abstractNum")?;

    write_start(&mut w, "w:num", &[("w:numId", "1")])?;
    write_empty(&mut w, "w:abstractNumId", &[("w:val", "1")])?;
    write_end(&mut w, "w:num")?;

    write_start(&mut w, "w:num", &[("w:numId", "2")])?;
    write_empty(&mut w, "w:abstractNumId", &[("w:val", "2")])?;
    write_end(&mut w, "w:num")?;

    write_end(&mut w, "w:numbering")?;
    finish_xml_writer(w)
}

fn build_header_xml(text: &str) -> Result<String> {
    let mut w = new_compact_xml_writer()?;
    write_start(
        &mut w,
        "w:hdr",
        &[(
            "xmlns:w",
            "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        )],
    )?;
    write_start(&mut w, "w:p", &[])?;
    write_start(&mut w, "w:r", &[])?;
    write_text_elem(&mut w, "w:t", &[("xml:space", "preserve")], text)?;
    write_end(&mut w, "w:r")?;
    write_end(&mut w, "w:p")?;
    write_end(&mut w, "w:hdr")?;
    finish_xml_writer(w)
}

fn build_footer_xml(text: &str, show_page_numbers: bool) -> Result<String> {
    let mut w = new_compact_xml_writer()?;
    write_start(
        &mut w,
        "w:ftr",
        &[(
            "xmlns:w",
            "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        )],
    )?;
    write_start(&mut w, "w:p", &[])?;
    if !text.is_empty() {
        write_start(&mut w, "w:r", &[])?;
        write_text_elem(&mut w, "w:t", &[("xml:space", "preserve")], text)?;
        write_end(&mut w, "w:r")?;
    }
    if show_page_numbers {
        write_start(&mut w, "w:r", &[])?;
        write_empty(&mut w, "w:fldChar", &[("w:fldCharType", "begin")])?;
        write_end(&mut w, "w:r")?;
        write_start(&mut w, "w:r", &[])?;
        write_text_elem(&mut w, "w:instrText", &[("xml:space", "preserve")], " PAGE ")?;
        write_end(&mut w, "w:r")?;
        write_start(&mut w, "w:r", &[])?;
        write_empty(&mut w, "w:fldChar", &[("w:fldCharType", "separate")])?;
        write_end(&mut w, "w:r")?;
        write_start(&mut w, "w:r", &[])?;
        write_text_elem(&mut w, "w:t", &[], "1")?;
        write_end(&mut w, "w:r")?;
        write_start(&mut w, "w:r", &[])?;
        write_empty(&mut w, "w:fldChar", &[("w:fldCharType", "end")])?;
        write_end(&mut w, "w:r")?;
    }
    write_end(&mut w, "w:p")?;
    write_end(&mut w, "w:ftr")?;
    finish_xml_writer(w)
}

fn build_document_xml(
    doc: &WordDocument,
    block_image_rids: &[Option<String>],
    has_header: bool,
    has_footer: bool,
) -> Result<String> {
    let mut w = new_compact_xml_writer()?;
    write_start(
        &mut w,
        "w:document",
        &[
            (
                "xmlns:w",
                "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
            ),
            (
                "xmlns:r",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            ),
            (
                "xmlns:wp",
                "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
            ),
            (
                "xmlns:a",
                "http://schemas.openxmlformats.org/drawingml/2006/main",
            ),
            (
                "xmlns:pic",
                "http://schemas.openxmlformats.org/drawingml/2006/picture",
            ),
        ],
    )?;
    write_start(&mut w, "w:body", &[])?;

    let mut img_doc_id = 0usize;
    for (idx, block) in doc.blocks.iter().enumerate() {
        match block {
            DocBlock::Paragraph {
                heading_level,
                align,
                line_spacing,
                runs,
            } => {
                write_paragraph(&mut w, *heading_level, *align, *line_spacing, None, runs)?;
            }
            DocBlock::BulletList { items } => {
                for item in items {
                    write_paragraph(&mut w, None, TextAlign::Left, 1.0, Some("1"), item)?;
                }
            }
            DocBlock::OrderedList { items } => {
                for item in items {
                    write_paragraph(&mut w, None, TextAlign::Left, 1.0, Some("2"), item)?;
                }
            }
            DocBlock::Table { rows } => {
                write_table(&mut w, rows)?;
            }
            DocBlock::Image {
                width_px,
                height_px,
                alt,
                ..
            } => {
                if let Some(Some(rid)) = block_image_rids.get(idx) {
                    img_doc_id += 1;
                    write_image_paragraph(&mut w, rid, img_doc_id, *width_px, *height_px, alt)?;
                }
            }
            DocBlock::PageBreak => {
                write_start(&mut w, "w:p", &[])?;
                write_start(&mut w, "w:r", &[])?;
                write_empty(&mut w, "w:br", &[("w:type", "page")])?;
                write_end(&mut w, "w:r")?;
                write_end(&mut w, "w:p")?;
            }
        }
    }

    // Section properties (page setup + header/footer refs)
    write_start(&mut w, "w:sectPr", &[])?;
    if has_header {
        write_empty(
            &mut w,
            "w:headerReference",
            &[("w:type", "default"), ("r:id", "rIdHeader")],
        )?;
    }
    if has_footer {
        write_empty(
            &mut w,
            "w:footerReference",
            &[("w:type", "default"), ("r:id", "rIdFooter")],
        )?;
    }
    let (w_mm, h_mm) = doc.page_setup.effective_dimensions_mm();
    let w_twips = mm_to_twips(w_mm).to_string();
    let h_twips = mm_to_twips(h_mm).to_string();
    let orient = match doc.page_setup.orientation {
        Orientation::Portrait => "portrait",
        Orientation::Landscape => "landscape",
    };
    write_empty(
        &mut w,
        "w:pgSz",
        &[
            ("w:w", &w_twips),
            ("w:h", &h_twips),
            ("w:orient", orient),
        ],
    )?;
    let top = mm_to_twips(doc.page_setup.margin_top_mm).to_string();
    let right = mm_to_twips(doc.page_setup.margin_right_mm).to_string();
    let bottom = mm_to_twips(doc.page_setup.margin_bottom_mm).to_string();
    let left = mm_to_twips(doc.page_setup.margin_left_mm).to_string();
    write_empty(
        &mut w,
        "w:pgMar",
        &[
            ("w:top", &top),
            ("w:right", &right),
            ("w:bottom", &bottom),
            ("w:left", &left),
            ("w:header", "720"),
            ("w:footer", "720"),
            ("w:gutter", "0"),
        ],
    )?;
    write_end(&mut w, "w:sectPr")?;

    write_end(&mut w, "w:body")?;
    write_end(&mut w, "w:document")?;
    finish_xml_writer(w)
}

fn align_to_ooxml(align: TextAlign) -> &'static str {
    match align {
        TextAlign::Left => "left",
        TextAlign::Center => "center",
        TextAlign::Right => "right",
        TextAlign::Justify => "both",
    }
}

fn write_paragraph<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    heading_level: Option<u8>,
    align: TextAlign,
    line_spacing: f64,
    num_id: Option<&str>,
    runs: &[TextRun],
) -> Result<()> {
    write_start(w, "w:p", &[])?;

    let has_spacing = (line_spacing - 1.0).abs() > 0.001 && line_spacing > 0.0;
    let has_ppr = heading_level.is_some()
        || align != TextAlign::Left
        || has_spacing
        || num_id.is_some();

    if has_ppr {
        write_start(w, "w:pPr", &[])?;
        if let Some(lvl) = heading_level {
            let clamped = lvl.clamp(1, 6);
            let style = format!("Heading{clamped}");
            write_empty(w, "w:pStyle", &[("w:val", &style)])?;
        }
        if let Some(nid) = num_id {
            write_start(w, "w:numPr", &[])?;
            write_empty(w, "w:ilvl", &[("w:val", "0")])?;
            write_empty(w, "w:numId", &[("w:val", nid)])?;
            write_end(w, "w:numPr")?;
        }
        if has_spacing {
            let line_val = (line_spacing * 240.0).round() as i64;
            let line_s = line_val.to_string();
            write_empty(
                w,
                "w:spacing",
                &[("w:line", &line_s), ("w:lineRule", "auto")],
            )?;
        }
        if align != TextAlign::Left {
            write_empty(w, "w:jc", &[("w:val", align_to_ooxml(align))])?;
        }
        write_end(w, "w:pPr")?;
    }

    for run in runs {
        write_text_run(w, run)?;
    }

    write_end(w, "w:p")?;
    Ok(())
}

fn write_text_run<W: std::io::Write>(w: &mut quick_xml::Writer<W>, run: &TextRun) -> Result<()> {
    write_start(w, "w:r", &[])?;

    let has_rpr = run.bold
        || run.italic
        || run.underline
        || run.strike
        || run.font_family.is_some()
        || run.font_size_pt.is_some()
        || run.color.is_some()
        || run.highlight.is_some();

    if has_rpr {
        write_start(w, "w:rPr", &[])?;
        if let Some(ref font) = run.font_family {
            write_empty(
                w,
                "w:rFonts",
                &[("w:ascii", font), ("w:hAnsi", font), ("w:cs", font)],
            )?;
        }
        if run.bold {
            write_empty(w, "w:b", &[])?;
        }
        if run.italic {
            write_empty(w, "w:i", &[])?;
        }
        if run.strike {
            write_empty(w, "w:strike", &[])?;
        }
        if let Some(ref col) = run.color {
            let hex = ooxml_rgb_hex(col);
            write_empty(w, "w:color", &[("w:val", &hex)])?;
        }
        if let Some(pt) = run.font_size_pt {
            let half_pt = (pt * 2.0).round() as i64;
            let hp = half_pt.to_string();
            write_empty(w, "w:sz", &[("w:val", &hp)])?;
            write_empty(w, "w:szCs", &[("w:val", &hp)])?;
        }
        if run.underline {
            write_empty(w, "w:u", &[("w:val", "single")])?;
        }
        if let Some(ref hl) = run.highlight {
            if let Some(norm) = normalize_hex_color(hl) {
                let hex = norm.trim_start_matches('#');
                write_empty(
                    w,
                    "w:shd",
                    &[("w:val", "clear"), ("w:color", "auto"), ("w:fill", hex)],
                )?;
            } else {
                write_empty(w, "w:highlight", &[("w:val", hl)])?;
            }
        }
        write_end(w, "w:rPr")?;
    }

    write_text_elem(w, "w:t", &[("xml:space", "preserve")], &run.text)?;
    write_end(w, "w:r")?;
    Ok(())
}

fn write_table<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    rows: &[DocTableRow],
) -> Result<()> {
    write_start(w, "w:tbl", &[])?;
    write_start(w, "w:tblPr", &[])?;
    write_empty(w, "w:tblW", &[("w:w", "0"), ("w:type", "auto")])?;
    write_start(w, "w:tblBorders", &[])?;
    for edge in ["w:top", "w:left", "w:bottom", "w:right", "w:insideH", "w:insideV"] {
        write_empty(
            w,
            edge,
            &[
                ("w:val", "single"),
                ("w:sz", "4"),
                ("w:space", "0"),
                ("w:color", "D1D5DB"),
            ],
        )?;
    }
    write_end(w, "w:tblBorders")?;
    write_end(w, "w:tblPr")?;

    for row in rows {
        write_start(w, "w:tr", &[])?;
        if row.is_header {
            write_start(w, "w:trPr", &[])?;
            write_empty(w, "w:tblHeader", &[])?;
            write_end(w, "w:trPr")?;
        }
        for cell in &row.cells {
            write_start(w, "w:tc", &[])?;
            if let Some(ref bg) = cell.background {
                let hex = ooxml_rgb_hex(bg);
                write_start(w, "w:tcPr", &[])?;
                write_empty(
                    w,
                    "w:shd",
                    &[("w:val", "clear"), ("w:color", "auto"), ("w:fill", &hex)],
                )?;
                write_end(w, "w:tcPr")?;
            }
            write_paragraph(w, None, cell.align, 1.0, None, &cell.runs)?;
            write_end(w, "w:tc")?;
        }
        write_end(w, "w:tr")?;
    }

    write_end(w, "w:tbl")?;
    Ok(())
}

fn write_image_paragraph<W: std::io::Write>(
    w: &mut quick_xml::Writer<W>,
    rid: &str,
    img_id: usize,
    width_px: u32,
    height_px: u32,
    alt: &str,
) -> Result<()> {
    let cx = ((width_px.max(1) as f64) * EMU_PER_PX).round() as u64;
    let cy = ((height_px.max(1) as f64) * EMU_PER_PX).round() as u64;
    let cx_s = cx.to_string();
    let cy_s = cy.to_string();
    let id_s = img_id.to_string();
    let name_s = format!("Picture {img_id}");

    write_start(w, "w:p", &[])?;
    write_start(w, "w:r", &[])?;
    write_start(w, "w:drawing", &[])?;
    write_start(
        w,
        "wp:inline",
        &[
            ("distT", "0"),
            ("distB", "0"),
            ("distL", "0"),
            ("distR", "0"),
        ],
    )?;
    write_empty(w, "wp:extent", &[("cx", &cx_s), ("cy", &cy_s)])?;
    write_empty(
        w,
        "wp:docPr",
        &[("id", &id_s), ("name", &name_s), ("descr", alt)],
    )?;
    write_start(w, "a:graphic", &[])?;
    write_start(
        w,
        "a:graphicData",
        &[(
            "uri",
            "http://schemas.openxmlformats.org/drawingml/2006/picture",
        )],
    )?;
    write_start(w, "pic:pic", &[])?;
    write_start(w, "pic:nvPicPr", &[])?;
    write_empty(
        w,
        "pic:cNvPr",
        &[("id", &id_s), ("name", &name_s), ("descr", alt)],
    )?;
    write_empty(w, "pic:cNvPicPr", &[])?;
    write_end(w, "pic:nvPicPr")?;
    write_start(w, "pic:blipFill", &[])?;
    write_empty(w, "a:blip", &[("r:embed", rid)])?;
    write_start(w, "a:stretch", &[])?;
    write_empty(w, "a:fillRect", &[])?;
    write_end(w, "a:stretch")?;
    write_end(w, "pic:blipFill")?;
    write_start(w, "pic:spPr", &[])?;
    write_start(w, "a:xfrm", &[])?;
    write_empty(w, "a:off", &[("x", "0"), ("y", "0")])?;
    write_empty(w, "a:ext", &[("cx", &cx_s), ("cy", &cy_s)])?;
    write_end(w, "a:xfrm")?;
    write_start(w, "a:prstGeom", &[("prst", "rect")])?;
    write_empty(w, "a:avLst", &[])?;
    write_end(w, "a:prstGeom")?;
    write_end(w, "pic:spPr")?;
    write_end(w, "pic:pic")?;
    write_end(w, "a:graphicData")?;
    write_end(w, "a:graphic")?;
    write_end(w, "wp:inline")?;
    write_end(w, "w:drawing")?;
    write_end(w, "w:r")?;
    write_end(w, "w:p")?;
    Ok(())
}

// ============================================================================
// XML Parsers
// ============================================================================

#[derive(Clone, Copy, PartialEq, Eq)]
enum ListKind {
    Bullet,
    Ordered,
}

fn parse_styles_heading_map(xml: &str) -> Result<HashMap<String, u8>> {
    let mut reader = Reader::from_str(xml);
    let mut map = HashMap::new();
    let mut current_style_id: Option<String> = None;

    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) => match e.local_name().as_ref() {
                b"style" => {
                    current_style_id = attr_val(&e, &reader, b"styleId")?;
                }
                b"name" => {
                    if let Some(ref sid) = current_style_id {
                        if let Some(val) = attr_val(&e, &reader, b"val")? {
                            if let Some(lvl) = heading_level_from_str(&val)
                                .or_else(|| heading_level_from_str(sid))
                            {
                                map.insert(sid.clone(), lvl);
                            }
                        }
                    }
                }
                _ => {}
            },
            Event::End(e) if e.local_name().as_ref() == b"style" => {
                if let Some(sid) = current_style_id.take() {
                    if let Some(lvl) = heading_level_from_str(&sid) {
                        map.entry(sid).or_insert(lvl);
                    }
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(map)
}

fn heading_level_from_str(s: &str) -> Option<u8> {
    let lower = s.trim().to_ascii_lowercase();
    let num = lower
        .strip_prefix("heading")
        .map(|rest| rest.trim())
        .or_else(|| lower.strip_prefix("h"))?;
    let lvl: u8 = num.parse().ok()?;
    if (1..=6).contains(&lvl) {
        Some(lvl)
    } else {
        None
    }
}

fn parse_numbering_kinds(xml: &str) -> Result<HashMap<String, ListKind>> {
    let mut reader = Reader::from_str(xml);
    let mut abstract_kinds: HashMap<String, ListKind> = HashMap::new();
    let mut num_to_abstract: HashMap<String, String> = HashMap::new();

    let mut cur_abstract: Option<String> = None;
    let mut cur_num: Option<String> = None;

    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) => match e.local_name().as_ref() {
                b"abstractNum" => {
                    cur_abstract = attr_val(&e, &reader, b"abstractNumId")?;
                }
                b"numFmt" => {
                    if let Some(ref aid) = cur_abstract {
                        if let Some(val) = attr_val(&e, &reader, b"val")? {
                            let kind = if val.eq_ignore_ascii_case("bullet") {
                                ListKind::Bullet
                            } else {
                                ListKind::Ordered
                            };
                            abstract_kinds.entry(aid.clone()).or_insert(kind);
                        }
                    }
                }
                b"num" => {
                    cur_num = attr_val(&e, &reader, b"numId")?;
                }
                b"abstractNumId" => {
                    if let Some(ref nid) = cur_num {
                        if let Some(aid) = attr_val(&e, &reader, b"val")? {
                            num_to_abstract.insert(nid.clone(), aid);
                        }
                    }
                }
                _ => {}
            },
            Event::End(e) => match e.local_name().as_ref() {
                b"abstractNum" => cur_abstract = None,
                b"num" => cur_num = None,
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    let mut result = HashMap::new();
    for (nid, aid) in num_to_abstract {
        if let Some(kind) = abstract_kinds.get(&aid) {
            result.insert(nid, *kind);
        }
    }
    Ok(result)
}

fn parse_header_footer_xml(xml: &str) -> Result<(String, bool)> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut out = String::new();
    let mut has_page_number = false;
    let mut in_text = false;
    let mut in_instr = false;
    let mut field_depth: usize = 0;
    let mut in_field_result = false;
    let mut para_idx = 0usize;

    loop {
        match reader.read_event()? {
            Event::Start(e) => match e.local_name().as_ref() {
                b"p" => {
                    if para_idx > 0 && !out.is_empty() {
                        out.push('\n');
                    }
                    para_idx += 1;
                }
                b"t" => in_text = true,
                b"instrText" => in_instr = true,
                b"fldSimple" => {
                    if let Some(instr) = attr_val(&e, &reader, b"instr")? {
                        if instr.to_ascii_uppercase().contains("PAGE") {
                            has_page_number = true;
                        }
                    }
                }
                _ => {}
            },
            Event::Empty(e) => match e.local_name().as_ref() {
                b"fldSimple" => {
                    if let Some(instr) = attr_val(&e, &reader, b"instr")? {
                        if instr.to_ascii_uppercase().contains("PAGE") {
                            has_page_number = true;
                        }
                    }
                }
                b"fldChar" => {
                    if let Some(ft) = attr_val(&e, &reader, b"fldCharType")? {
                        match ft.as_str() {
                            "begin" => {
                                field_depth += 1;
                                in_field_result = false;
                            }
                            "separate" => {
                                if field_depth > 0 {
                                    in_field_result = true;
                                }
                            }
                            "end" => {
                                field_depth = field_depth.saturating_sub(1);
                                if field_depth == 0 {
                                    in_field_result = false;
                                }
                            }
                            _ => {}
                        }
                    }
                }
                _ => {}
            },
            Event::Text(e) => {
                let txt = e.unescape()?.into_owned();
                if in_instr && txt.to_ascii_uppercase().contains("PAGE") {
                    has_page_number = true;
                } else if in_text && !in_field_result && field_depth == 0 {
                    out.push_str(&txt);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"t" => in_text = false,
                b"instrText" => in_instr = false,
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    Ok((out, has_page_number))
}

#[derive(Default)]
struct ParsedPara {
    heading_level: Option<u8>,
    align: TextAlign,
    line_spacing: f64,
    num_id: Option<String>,
    runs: Vec<TextRun>,
    has_page_break: bool,
    images: Vec<DocBlock>,
}

fn parse_document_xml<R: std::io::Read + std::io::Seek>(
    xml: &str,
    rels: &HashMap<String, RelEntry>,
    styles: &HashMap<String, u8>,
    numbering_kinds: &HashMap<String, ListKind>,
    archive: &mut ZipArchive<R>,
) -> Result<WordDocument> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut blocks: Vec<DocBlock> = Vec::new();
    let mut page_setup = PageSetup::default();

    // Pending list grouping
    let mut pending_list: Option<(ListKind, Vec<Vec<TextRun>>)> = None;

    let flush_list = |pending: &mut Option<(ListKind, Vec<Vec<TextRun>>)>,
                      blocks: &mut Vec<DocBlock>| {
        if let Some((kind, items)) = pending.take() {
            match kind {
                ListKind::Bullet => blocks.push(DocBlock::BulletList { items }),
                ListKind::Ordered => blocks.push(DocBlock::OrderedList { items }),
            }
        }
    };

    // Table state
    let mut in_tbl = false;
    let mut cur_rows: Vec<DocTableRow> = Vec::new();
    let mut in_tr = false;
    let mut cur_row_cells: Vec<DocTableCell> = Vec::new();
    let mut cur_row_header = false;
    let mut in_tc = false;
    let mut cur_cell_bg: Option<String> = None;
    let mut cur_cell_paras: Vec<ParsedPara> = Vec::new();

    // Paragraph state
    let mut in_p = false;
    let mut in_ppr = false;
    let mut in_numpr = false;
    let mut in_tcpr = false;
    let mut cur_para = ParsedPara {
        line_spacing: 1.0,
        ..Default::default()
    };

    // Run state
    let mut in_r = false;
    let mut in_rpr = false;
    let mut in_t = false;
    let mut cur_run = TextRun::default();

    // Drawing state
    let mut in_drawing = false;
    let mut img_cx_emu: Option<f64> = None;
    let mut img_cy_emu: Option<f64> = None;
    let mut img_alt = String::new();
    let mut img_rid: Option<String> = None;

    let mut in_sectpr = false;

    loop {
        match reader.read_event()? {
            Event::Start(e) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"tbl" if !in_tbl => {
                        flush_list(&mut pending_list, &mut blocks);
                        in_tbl = true;
                        cur_rows.clear();
                    }
                    b"tr" if in_tbl => {
                        in_tr = true;
                        cur_row_cells.clear();
                        cur_row_header = false;
                    }
                    b"tc" if in_tr => {
                        in_tc = true;
                        cur_cell_bg = None;
                        cur_cell_paras.clear();
                    }
                    b"tcPr" if in_tc => {
                        in_tcpr = true;
                    }
                    b"p" => {
                        in_p = true;
                        cur_para = ParsedPara {
                            line_spacing: 1.0,
                            ..Default::default()
                        };
                    }
                    b"pPr" if in_p => {
                        in_ppr = true;
                    }
                    b"numPr" if in_ppr => {
                        in_numpr = true;
                    }
                    b"r" if in_p => {
                        in_r = true;
                        cur_run = TextRun::default();
                    }
                    b"rPr" if in_r => {
                        in_rpr = true;
                    }
                    b"t" if in_r => {
                        in_t = true;
                    }
                    b"drawing" if in_r => {
                        in_drawing = true;
                        img_cx_emu = None;
                        img_cy_emu = None;
                        img_alt.clear();
                        img_rid = None;
                    }
                    b"sectPr" => {
                        in_sectpr = true;
                    }
                    _ => {}
                }
                handle_empty_or_start_attrs(
                    &e,
                    &reader,
                    in_ppr,
                    in_numpr,
                    in_rpr,
                    in_tr,
                    in_tcpr,
                    in_drawing,
                    in_sectpr,
                    styles,
                    &mut cur_para,
                    &mut cur_run,
                    &mut cur_row_header,
                    &mut cur_cell_bg,
                    &mut img_cx_emu,
                    &mut img_cy_emu,
                    &mut img_alt,
                    &mut img_rid,
                    &mut page_setup,
                )?;
            }
            Event::Empty(e) => {
                let local = e.local_name();
                if in_r && local.as_ref() == b"br" {
                    let br_type = attr_val(&e, &reader, b"type")?;
                    if br_type.as_deref() == Some("page") {
                        cur_para.has_page_break = true;
                    } else {
                        cur_run.text.push('\n');
                    }
                } else if in_r && local.as_ref() == b"tab" {
                    cur_run.text.push('\t');
                }
                handle_empty_or_start_attrs(
                    &e,
                    &reader,
                    in_ppr,
                    in_numpr,
                    in_rpr,
                    in_tr,
                    in_tcpr,
                    in_drawing,
                    in_sectpr,
                    styles,
                    &mut cur_para,
                    &mut cur_run,
                    &mut cur_row_header,
                    &mut cur_cell_bg,
                    &mut img_cx_emu,
                    &mut img_cy_emu,
                    &mut img_alt,
                    &mut img_rid,
                    &mut page_setup,
                )?;
            }
            Event::Text(e) => {
                if in_t && in_r {
                    let txt = e.unescape()?;
                    cur_run.text.push_str(&txt);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"t" => in_t = false,
                b"rPr" => in_rpr = false,
                b"drawing" => {
                    if in_drawing {
                        if let Some(rid) = img_rid.take() {
                            if let Some(rel) = rels.get(&rid) {
                                let target_path = resolve_rel_target("word/", &rel.target);
                                if let Some(img_bytes) = read_zip_bytes(archive, &target_path)? {
                                    let w_px = img_cx_emu
                                        .map(|c| (c / EMU_PER_PX).round().max(1.0) as u32)
                                        .unwrap_or(100);
                                    let h_px = img_cy_emu
                                        .map(|c| (c / EMU_PER_PX).round().max(1.0) as u32)
                                        .unwrap_or(100);
                                    cur_para.images.push(DocBlock::Image {
                                        data_base64: BASE64.encode(img_bytes),
                                        mime: mime_from_ext(&target_path).to_string(),
                                        width_px: w_px,
                                        height_px: h_px,
                                        alt: img_alt.clone(),
                                    });
                                }
                            }
                        }
                        in_drawing = false;
                    }
                }
                b"r" if in_r => {
                    if !cur_run.text.is_empty() {
                        cur_para.runs.push(std::mem::take(&mut cur_run));
                    }
                    in_r = false;
                }
                b"numPr" => in_numpr = false,
                b"pPr" => in_ppr = false,
                b"p" if in_p => {
                    in_p = false;
                    let finished = std::mem::take(&mut cur_para);
                    if in_tc {
                        cur_cell_paras.push(finished);
                    } else if finished.has_page_break && finished.runs.is_empty() && finished.images.is_empty() {
                        flush_list(&mut pending_list, &mut blocks);
                        blocks.push(DocBlock::PageBreak);
                    } else if !finished.images.is_empty() && finished.runs.is_empty() {
                        flush_list(&mut pending_list, &mut blocks);
                        blocks.extend(finished.images);
                    } else if let Some(nid) = finished.num_id {
                        let kind = numbering_kinds.get(&nid).copied().unwrap_or_else(|| {
                            if nid == "2" {
                                ListKind::Ordered
                            } else {
                                ListKind::Bullet
                            }
                        });
                        match &mut pending_list {
                            Some((cur_kind, items)) if *cur_kind == kind => {
                                items.push(finished.runs);
                            }
                            _ => {
                                flush_list(&mut pending_list, &mut blocks);
                                pending_list = Some((kind, vec![finished.runs]));
                            }
                        }
                    } else {
                        flush_list(&mut pending_list, &mut blocks);
                        if !finished.runs.is_empty() || finished.heading_level.is_some() {
                            blocks.push(DocBlock::Paragraph {
                                heading_level: finished.heading_level,
                                align: finished.align,
                                line_spacing: finished.line_spacing,
                                runs: finished.runs,
                            });
                        }
                        if !finished.images.is_empty() {
                            blocks.extend(finished.images);
                        }
                        if finished.has_page_break {
                            blocks.push(DocBlock::PageBreak);
                        }
                    }
                }
                b"tcPr" => in_tcpr = false,
                b"tc" if in_tc => {
                    in_tc = false;
                    let mut all_runs = Vec::new();
                    let mut cell_align = TextAlign::Left;
                    for (pi, p) in cur_cell_paras.drain(..).enumerate() {
                        if pi == 0 {
                            cell_align = p.align;
                        } else if !all_runs.is_empty() {
                            all_runs.push(TextRun::plain("\n"));
                        }
                        all_runs.extend(p.runs);
                    }
                    cur_row_cells.push(DocTableCell {
                        runs: all_runs,
                        align: cell_align,
                        background: cur_cell_bg.take(),
                    });
                }
                b"tr" if in_tr => {
                    in_tr = false;
                    cur_rows.push(DocTableRow {
                        cells: std::mem::take(&mut cur_row_cells),
                        is_header: cur_row_header,
                    });
                }
                b"tbl" if in_tbl => {
                    in_tbl = false;
                    blocks.push(DocBlock::Table {
                        rows: std::mem::take(&mut cur_rows),
                    });
                }
                b"sectPr" => in_sectpr = false,
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }

    flush_list(&mut pending_list, &mut blocks);

    Ok(WordDocument {
        page_setup,
        header_text: String::new(),
        footer_text: String::new(),
        show_page_numbers: false,
        blocks,
    })
}

#[allow(clippy::too_many_arguments)]
fn handle_empty_or_start_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    reader: &Reader<&[u8]>,
    in_ppr: bool,
    in_numpr: bool,
    in_rpr: bool,
    in_tr: bool,
    in_tcpr: bool,
    in_drawing: bool,
    in_sectpr: bool,
    styles: &HashMap<String, u8>,
    cur_para: &mut ParsedPara,
    cur_run: &mut TextRun,
    cur_row_header: &mut bool,
    cur_cell_bg: &mut Option<String>,
    img_cx_emu: &mut Option<f64>,
    img_cy_emu: &mut Option<f64>,
    img_alt: &mut String,
    img_rid: &mut Option<String>,
    page_setup: &mut PageSetup,
) -> Result<()> {
    let local = e.local_name();
    let tag = local.as_ref();

    if in_ppr {
        match tag {
            b"pStyle" => {
                if let Some(val) = attr_val(e, reader, b"val")? {
                    if let Some(lvl) = styles
                        .get(&val)
                        .copied()
                        .or_else(|| heading_level_from_str(&val))
                    {
                        cur_para.heading_level = Some(lvl);
                    }
                }
            }
            b"jc" => {
                if let Some(val) = attr_val(e, reader, b"val")? {
                    cur_para.align = match val.as_str() {
                        "center" => TextAlign::Center,
                        "right" => TextAlign::Right,
                        "both" | "distribute" => TextAlign::Justify,
                        _ => TextAlign::Left,
                    };
                }
            }
            b"spacing" => {
                if let Some(line) = attr_val(e, reader, b"line")? {
                    if let Ok(v) = line.parse::<f64>() {
                        if v > 0.0 {
                            cur_para.line_spacing = (v / 240.0 * 100.0).round() / 100.0;
                        }
                    }
                }
            }
            b"numId" if in_numpr => {
                if let Some(val) = attr_val(e, reader, b"val")? {
                    if val != "0" {
                        cur_para.num_id = Some(val);
                    }
                }
            }
            _ => {}
        }
    }

    if in_rpr {
        match tag {
            b"b" => {
                let on = attr_val(e, reader, b"val")?
                    .map(|v| v != "0" && !v.eq_ignore_ascii_case("false"))
                    .unwrap_or(true);
                cur_run.bold = on;
            }
            b"i" => {
                let on = attr_val(e, reader, b"val")?
                    .map(|v| v != "0" && !v.eq_ignore_ascii_case("false"))
                    .unwrap_or(true);
                cur_run.italic = on;
            }
            b"u" => {
                let on = attr_val(e, reader, b"val")?
                    .map(|v| !v.eq_ignore_ascii_case("none"))
                    .unwrap_or(true);
                cur_run.underline = on;
            }
            b"strike" | b"dstrike" => {
                let on = attr_val(e, reader, b"val")?
                    .map(|v| v != "0" && !v.eq_ignore_ascii_case("false"))
                    .unwrap_or(true);
                cur_run.strike = on;
            }
            b"rFonts" => {
                if let Some(f) = attr_val(e, reader, b"ascii")?
                    .or(attr_val(e, reader, b"hAnsi")?)
                    .or(attr_val(e, reader, b"cs")?)
                {
                    if !f.is_empty() {
                        cur_run.font_family = Some(f);
                    }
                }
            }
            b"sz" => {
                if let Some(v) = attr_val(e, reader, b"val")? {
                    if let Ok(hp) = v.parse::<f64>() {
                        cur_run.font_size_pt = Some(hp / 2.0);
                    }
                }
            }
            b"color" => {
                if let Some(v) = attr_val(e, reader, b"val")? {
                    cur_run.color = normalize_hex_color(&v);
                }
            }
            b"highlight" => {
                if let Some(v) = attr_val(e, reader, b"val")? {
                    if !v.eq_ignore_ascii_case("none") {
                        cur_run.highlight = normalize_hex_color(&v).or(Some(v));
                    }
                }
            }
            b"shd" => {
                if let Some(fill) = attr_val(e, reader, b"fill")? {
                    if let Some(hex) = normalize_hex_color(&fill) {
                        cur_run.highlight = Some(hex);
                    }
                }
            }
            _ => {}
        }
    }

    if in_tr && tag == b"tblHeader" {
        *cur_row_header = true;
    }

    if in_tcpr && tag == b"shd" {
        if let Some(fill) = attr_val(e, reader, b"fill")? {
            *cur_cell_bg = normalize_hex_color(&fill);
        }
    }

    if in_drawing {
        match tag {
            b"extent" => {
                if let Some(cx) = attr_val(e, reader, b"cx")?.and_then(|s| s.parse::<f64>().ok()) {
                    *img_cx_emu = Some(cx);
                }
                if let Some(cy) = attr_val(e, reader, b"cy")?.and_then(|s| s.parse::<f64>().ok()) {
                    *img_cy_emu = Some(cy);
                }
            }
            b"docPr" | b"cNvPr" => {
                if let Some(descr) = attr_val(e, reader, b"descr")? {
                    if !descr.is_empty() {
                        *img_alt = descr;
                    }
                }
            }
            b"blip" => {
                if let Some(embed) = attr_val(e, reader, b"embed")? {
                    *img_rid = Some(embed);
                }
            }
            _ => {}
        }
    }

    if in_sectpr {
        match tag {
            b"pgSz" => {
                let w_mm = attr_val(e, reader, b"w")?
                    .and_then(|s| s.parse::<f64>().ok())
                    .map(twips_to_mm)
                    .unwrap_or(210.0);
                let h_mm = attr_val(e, reader, b"h")?
                    .and_then(|s| s.parse::<f64>().ok())
                    .map(twips_to_mm)
                    .unwrap_or(297.0);
                let orient_attr = attr_val(e, reader, b"orient")?;
                let is_landscape = orient_attr.as_deref() == Some("landscape") || w_mm > h_mm;
                page_setup.orientation = if is_landscape {
                    Orientation::Landscape
                } else {
                    Orientation::Portrait
                };
                let short_side = w_mm.min(h_mm);
                let long_side = w_mm.max(h_mm);
                let dist_a4 = (short_side - 210.0).abs() + (long_side - 297.0).abs();
                let dist_letter = (short_side - 215.9).abs() + (long_side - 279.4).abs();
                page_setup.size = if dist_letter < dist_a4 {
                    PageSize::Letter
                } else {
                    PageSize::A4
                };
            }
            b"pgMar" => {
                if let Some(v) = attr_val(e, reader, b"top")?.and_then(|s| s.parse::<f64>().ok()) {
                    page_setup.margin_top_mm = (twips_to_mm(v) * 10.0).round() / 10.0;
                }
                if let Some(v) = attr_val(e, reader, b"bottom")?.and_then(|s| s.parse::<f64>().ok()) {
                    page_setup.margin_bottom_mm = (twips_to_mm(v) * 10.0).round() / 10.0;
                }
                if let Some(v) = attr_val(e, reader, b"left")?.and_then(|s| s.parse::<f64>().ok()) {
                    page_setup.margin_left_mm = (twips_to_mm(v) * 10.0).round() / 10.0;
                }
                if let Some(v) = attr_val(e, reader, b"right")?.and_then(|s| s.parse::<f64>().ok()) {
                    page_setup.margin_right_mm = (twips_to_mm(v) * 10.0).round() / 10.0;
                }
            }
            _ => {}
        }
    }

    Ok(())
}
