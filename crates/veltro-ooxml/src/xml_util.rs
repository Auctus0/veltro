//! Shared ZIP, XML, color, coordinate, and media helpers for OOXML packages.

use crate::error::{OoxmlError, Result};
use quick_xml::events::{BytesDecl, BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// Read a ZIP entry into a UTF-8 `String` if it exists.
pub(crate) fn read_zip_text<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    name: &str,
) -> Result<Option<String>> {
    let bytes = match read_zip_bytes(archive, name)? {
        Some(b) => b,
        None => return Ok(None),
    };
    Ok(Some(String::from_utf8(bytes)?))
}

/// Read a ZIP entry into raw bytes if it exists.
pub(crate) fn read_zip_bytes<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    name: &str,
) -> Result<Option<Vec<u8>>> {
    let normalized = name.trim_start_matches('/');
    let res = archive.by_name(normalized);
    match res {
        Ok(mut file) => {
            let mut buf = Vec::with_capacity(file.size() as usize);
            file.read_to_end(&mut buf)?;
            Ok(Some(buf))
        }
        Err(zip::result::ZipError::FileNotFound) => Ok(None),
        Err(e) => Err(OoxmlError::Zip(e)),
    }
}

/// Write a UTF-8 XML string entry into a ZIP archive.
pub(crate) fn write_zip_str<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    path: &str,
    content: &str,
) -> Result<()> {
    write_zip_bytes(zip, path, content.as_bytes())
}

/// Write raw bytes into a ZIP archive.
pub(crate) fn write_zip_bytes<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    path: &str,
    bytes: &[u8],
) -> Result<()> {
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file(path, options)?;
    zip.write_all(bytes)?;
    Ok(())
}

/// Create a fresh XML writer initialized with UTF-8 standalone declaration.
pub(crate) fn new_xml_writer() -> Result<Writer<Cursor<Vec<u8>>>> {
    let mut writer = Writer::new_with_indent(Cursor::new(Vec::new()), b' ', 2);
    writer.write_event(Event::Decl(BytesDecl::new("1.0", Some("UTF-8"), Some("yes"))))?;
    Ok(writer)
}

/// Create a fresh compact XML writer (no extra indentation newlines inside text-heavy docs).
pub(crate) fn new_compact_xml_writer() -> Result<Writer<Cursor<Vec<u8>>>> {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    writer.write_event(Event::Decl(BytesDecl::new("1.0", Some("UTF-8"), Some("yes"))))?;
    Ok(writer)
}

pub(crate) fn finish_xml_writer(writer: Writer<Cursor<Vec<u8>>>) -> Result<String> {
    Ok(String::from_utf8(writer.into_inner().into_inner())?)
}

pub(crate) fn write_empty<W: Write>(
    writer: &mut Writer<W>,
    tag: &str,
    attrs: &[(&str, &str)],
) -> Result<()> {
    let mut elem = BytesStart::new(tag);
    for (k, v) in attrs {
        elem.push_attribute((*k, *v));
    }
    writer.write_event(Event::Empty(elem))?;
    Ok(())
}

pub(crate) fn write_start<W: Write>(
    writer: &mut Writer<W>,
    tag: &str,
    attrs: &[(&str, &str)],
) -> Result<()> {
    let mut elem = BytesStart::new(tag);
    for (k, v) in attrs {
        elem.push_attribute((*k, *v));
    }
    writer.write_event(Event::Start(elem))?;
    Ok(())
}

pub(crate) fn write_end<W: Write>(writer: &mut Writer<W>, tag: &str) -> Result<()> {
    writer.write_event(Event::End(BytesEnd::new(tag)))?;
    Ok(())
}

pub(crate) fn write_text_elem<W: Write>(
    writer: &mut Writer<W>,
    tag: &str,
    attrs: &[(&str, &str)],
    text: &str,
) -> Result<()> {
    write_start(writer, tag, attrs)?;
    writer.write_event(Event::Text(BytesText::new(text)))?;
    write_end(writer, tag)?;
    Ok(())
}

/// Extract local attribute value by local name (ignoring namespace prefix).
pub(crate) fn attr_val(
    elem: &BytesStart<'_>,
    reader: &Reader<&[u8]>,
    local_name: &[u8],
) -> Result<Option<String>> {
    for attr in elem.attributes() {
        let attr = attr?;
        if attr.key.local_name().as_ref() == local_name {
            let val = attr.decode_and_unescape_value(reader.decoder())?;
            return Ok(Some(val.into_owned()));
        }
    }
    Ok(None)
}

/// Normalize a hex color to `"#RRGGBB"` uppercase if valid 6-hex or 8-hex (ARGB -> #RRGGBB).
pub(crate) fn normalize_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches('#');
    if trimmed.eq_ignore_ascii_case("auto") || trimmed.is_empty() {
        return None;
    }
    if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(format!("#{}", trimmed.to_ascii_uppercase()))
    } else if trimmed.len() == 8 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        // OOXML ARGB -> strip alpha prefix
        Some(format!("#{}", trimmed[2..].to_ascii_uppercase()))
    } else if trimmed.len() == 3 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut out = String::from("#");
        for ch in trimmed.chars() {
            let u = ch.to_ascii_uppercase();
            out.push(u);
            out.push(u);
        }
        Some(out)
    } else {
        None
    }
}

/// Strip `#` and return 6-char uppercase RGB hex for OOXML attributes.
pub(crate) fn ooxml_rgb_hex(color: &str) -> String {
    normalize_hex_color(color)
        .map(|s| s.trim_start_matches('#').to_string())
        .unwrap_or_else(|| "000000".to_string())
}

/// Return 8-char ARGB hex (`FFRRGGBB`) for SpreadsheetML colors.
pub(crate) fn ooxml_argb_hex(color: &str) -> String {
    format!("FF{}", ooxml_rgb_hex(color))
}

/// Parse `.rels` XML into a map of `Id -> (Type, Target)`.
#[derive(Debug, Clone)]
pub(crate) struct RelEntry {
    pub rel_type: String,
    pub target: String,
}

pub(crate) fn parse_rels(xml: &str) -> Result<HashMap<String, RelEntry>> {
    let mut reader = Reader::from_str(xml);
    let mut map = HashMap::new();
    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) => {
                if e.local_name().as_ref() == b"Relationship" {
                    let id = attr_val(&e, &reader, b"Id")?.unwrap_or_default();
                    let rel_type = attr_val(&e, &reader, b"Type")?.unwrap_or_default();
                    let target = attr_val(&e, &reader, b"Target")?.unwrap_or_default();
                    if !id.is_empty() {
                        map.insert(id, RelEntry { rel_type, target });
                    }
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(map)
}

/// Resolve a relationship `Target` relative to a base folder (e.g. `"word/"` or `"ppt/slides/"`).
pub(crate) fn resolve_rel_target(base_dir: &str, target: &str) -> String {
    if let Some(stripped) = target.strip_prefix('/') {
        return stripped.to_string();
    }
    let mut parts: Vec<&str> = base_dir
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

/// Guess MIME type from image file extension.
pub(crate) fn mime_from_ext(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

/// Map MIME type to file extension.
pub(crate) fn ext_from_mime(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpeg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        _ => "png",
    }
}

/// Convert 0-based column index to Excel column letters (0 -> A, 25 -> Z, 26 -> AA).
pub(crate) fn col_to_letters(mut col: u32) -> String {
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

/// Convert 0-based `(row, col)` to A1 cell reference.
pub(crate) fn cell_ref(row: u32, col: u32) -> String {
    format!("{}{}", col_to_letters(col), row + 1)
}

/// Parse A1 reference (e.g., `"AB12"`) into 0-based `(row, col)`.
pub(crate) fn parse_cell_ref(r: &str) -> Option<(u32, u32)> {
    let s = r.trim();
    let split_idx = s.find(|c: char| c.is_ascii_digit())?;
    let (col_part, row_part) = s.split_at(split_idx);
    if col_part.is_empty() || row_part.is_empty() {
        return None;
    }
    let mut col: u32 = 0;
    for ch in col_part.chars() {
        if !ch.is_ascii_alphabetic() {
            return None;
        }
        col = col
            .checked_mul(26)?
            .checked_add((ch.to_ascii_uppercase() as u8 - b'A') as u32 + 1)?;
    }
    let row_1based: u32 = row_part.parse().ok()?;
    if row_1based == 0 || col == 0 {
        return None;
    }
    Some((row_1based - 1, col - 1))
}

/// Convert millimeters to twips (1 inch = 25.4 mm = 1440 twips).
pub(crate) fn mm_to_twips(mm: f64) -> i64 {
    ((mm / 25.4) * 1440.0).round() as i64
}

/// Convert twips to millimeters.
pub(crate) fn twips_to_mm(twips: f64) -> f64 {
    (twips / 1440.0) * 25.4
}
