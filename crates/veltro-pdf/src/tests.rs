use super::*;
use flate2::read::ZlibDecoder;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use veltro_ooxml::{
    AspectRatio, CellBorders, CellHAlign, CellRange, CellRecord, CellStyle, DocBlock, DocTableCell,
    DocTableRow, Orientation, PageSetup, PageSize, Presentation, ShapeKind, SheetData, SlideData,
    SlideElement, SlideElementKind, SlideLayout, SlideTextStyle, SlideTransition, TextAlign,
    TextRun, WordDocument, Workbook,
};

const TURKISH_SAMPLE: &str = "Şımarık Ğüzel İçerik Örnek Çıktı - ğĞüÜşŞıİöÖçÇ";

static NEXT_TMP_ID: AtomicU64 = AtomicU64::new(1);

struct TempFile {
    path: PathBuf,
}

impl TempFile {
    fn new(name: &str) -> Self {
        let id = NEXT_TMP_ID.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "veltro-pdf-{}-{}-{name}",
            std::process::id(),
            id
        ));
        Self { path }
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn decompress_all_flate_streams(pdf_bytes: &[u8]) -> Vec<Vec<u8>> {
    let mut streams = Vec::new();
    let mut pos = 0usize;
    let needle = b"stream\n";
    let end_needle = b"\nendstream";

    while let Some(rel_start) = find_subslice(&pdf_bytes[pos..], needle) {
        let stream_start = pos + rel_start + needle.len();
        if let Some(rel_end) = find_subslice(&pdf_bytes[stream_start..], end_needle) {
            let raw = &pdf_bytes[stream_start..stream_start + rel_end];
            let mut decoder = ZlibDecoder::new(raw);
            let mut out = Vec::new();
            if decoder.read_to_end(&mut out).is_ok() && !out.is_empty() {
                streams.push(out);
            }
            pos = stream_start + rel_end + end_needle.len();
        } else {
            break;
        }
    }
    streams
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn count_pdf_pages(pdf_bytes: &[u8]) -> usize {
    let text = String::from_utf8_lossy(pdf_bytes);
    text.matches("/Type /Page\n").count() + text.matches("/Type /Page ").count()
}

fn assert_valid_unicode_pdf(pdf_bytes: &[u8], expected_chars: &[char], min_pages: usize) {
    assert!(pdf_bytes.starts_with(b"%PDF-1.7"), "must start with %PDF-1.7");
    let text = String::from_utf8_lossy(pdf_bytes);
    assert!(text.contains("%%EOF"), "must contain %%EOF");
    assert!(text.contains("/Subtype /Type0"), "must embed Type0 font");
    assert!(
        text.contains("/Subtype /CIDFontType2"),
        "must embed CIDFontType2"
    );
    assert!(
        text.contains("/Encoding /Identity-H"),
        "must use Identity-H encoding"
    );
    assert!(
        text.contains("/CIDToGIDMap /Identity"),
        "must declare CIDToGIDMap"
    );
    assert!(text.contains("/ToUnicode "), "must reference ToUnicode CMap");
    assert!(text.contains("/FontFile2 "), "must reference FontFile2 TTF");
    assert!(
        text.contains("/Filter /FlateDecode"),
        "must contain compressed FlateDecode streams"
    );

    let page_count = count_pdf_pages(pdf_bytes);
    assert!(
        page_count >= min_pages,
        "expected at least {min_pages} pages, found {page_count}"
    );

    let inflated = decompress_all_flate_streams(pdf_bytes);
    assert!(
        !inflated.is_empty(),
        "must contain at least one valid non-empty compressed stream"
    );

    let cmap_texts: Vec<&str> = inflated
        .iter()
        .filter_map(|buf| std::str::from_utf8(buf).ok())
        .filter(|s| s.contains("begincmap"))
        .collect();
    assert!(
        !cmap_texts.is_empty(),
        "decompressed ToUnicode CMap with begincmap must exist"
    );
    let combined_cmap = cmap_texts.join("\n");

    if !expected_chars.is_empty() {
        assert!(
            combined_cmap.contains("beginbfchar"),
            "ToUnicode CMap must contain beginbfchar when glyphs are rendered"
        );
    }

    for &ch in expected_chars {
        let hex = format!("{:04X}>", ch as u32);
        assert!(
            combined_cmap.contains(&hex),
            "ToUnicode CMap missing Turkish character '{ch}' (expected {hex})"
        );
    }
}

#[test]
fn document_pdf_turkish_multipage_and_rich_blocks() {
    let tmp = TempFile::new("doc.pdf");
    let mut blocks = vec![
        DocBlock::Paragraph {
            heading_level: Some(1),
            align: TextAlign::Center,
            line_spacing: 1.3,
            runs: vec![TextRun::plain("Veltro Write Türkçe Başlık — ŞĞÜİŞÖÇ")],
        },
        DocBlock::Paragraph {
            heading_level: None,
            align: TextAlign::Justify,
            line_spacing: 1.25,
            runs: vec![
                TextRun {
                    text: format!("{TURKISH_SAMPLE}. "),
                    bold: true,
                    color: Some("#2563EB".to_string()),
                    ..Default::default()
                },
                TextRun {
                    text: "İtalik ve altı çizili metin örneği. ".to_string(),
                    italic: true,
                    underline: true,
                    highlight: Some("#FEF08A".to_string()),
                    ..Default::default()
                },
                TextRun {
                    text: "Üstü çizili kısım.".to_string(),
                    strike: true,
                    ..Default::default()
                },
            ],
        },
        DocBlock::BulletList {
            items: vec![
                vec![TextRun::plain("Birinci madde: ğüşiöç")],
                vec![TextRun::plain("İkinci madde: ĞÜŞİÖÇ")],
            ],
        },
        DocBlock::OrderedList {
            items: vec![
                vec![TextRun::plain("Adım bir: Rapor hazırlama")],
                vec![TextRun::plain("Adım iki: PDF dışa aktarma")],
            ],
        },
        DocBlock::Table {
            rows: vec![
                DocTableRow {
                    is_header: true,
                    cells: vec![DocTableCell::plain("Bölüm"), DocTableCell::plain("Açıklama")],
                },
                DocTableRow {
                    is_header: false,
                    cells: vec![
                        DocTableCell::plain("İstanbul"),
                        DocTableCell::plain(TURKISH_SAMPLE),
                    ],
                },
            ],
        },
    ];

    // Add enough paragraphs to guarantee multi-page wrapping.
    for i in 0..45 {
        blocks.push(DocBlock::Paragraph {
            heading_level: None,
            align: TextAlign::Left,
            line_spacing: 1.3,
            runs: vec![TextRun::plain(format!(
                "Paragraf {i}: {TURKISH_SAMPLE} — uzun satırlar otomatik olarak birden fazla sayfaya taşmalıdır."
            ))],
        });
    }

    let doc = WordDocument {
        page_setup: PageSetup {
            size: PageSize::A4,
            orientation: Orientation::Portrait,
            margin_top_mm: 20.0,
            margin_bottom_mm: 20.0,
            margin_left_mm: 20.0,
            margin_right_mm: 20.0,
        },
        header_text: "Veltro Üst Bilgi — Gizli".to_string(),
        footer_text: "Veltro Alt Bilgi".to_string(),
        show_page_numbers: true,
        blocks,
    };

    export_document_pdf(&doc, &tmp.path).unwrap();
    let pdf_bytes = fs::read(&tmp.path).unwrap();

    assert_valid_unicode_pdf(
        &pdf_bytes,
        &['Ş', 'ı', 'Ğ', 'ü', 'İ', 'Ö', 'Ç', 'ğ', 'ş', 'ö', 'ç'],
        2,
    );
}

#[test]
fn workbook_pdf_turkish_evaluated_values_and_pagination() {
    let tmp = TempFile::new("grid.pdf");
    let mut cells = vec![
        CellRecord {
            row: 0,
            col: 0,
            raw: "Ürün Adı".to_string(),
            style: CellStyle {
                bold: true,
                fill_color: Some("#059669".to_string()),
                text_color: Some("#FFFFFF".to_string()),
                borders: CellBorders {
                    top: true,
                    bottom: true,
                    left: true,
                    right: true,
                    color: None,
                },
                ..Default::default()
            },
        },
        CellRecord {
            row: 0,
            col: 1,
            raw: "Açıklama".to_string(),
            style: CellStyle {
                bold: true,
                fill_color: Some("#059669".to_string()),
                text_color: Some("#FFFFFF".to_string()),
                ..Default::default()
            },
        },
        CellRecord {
            row: 1,
            col: 0,
            raw: TURKISH_SAMPLE.to_string(),
            style: CellStyle::default(),
        },
        CellRecord {
            row: 1,
            col: 1,
            raw: "=SUM(C2:C10)".to_string(),
            style: CellStyle {
                h_align: CellHAlign::Right,
                ..Default::default()
            },
        },
    ];

    let mut evaluated = HashMap::new();
    evaluated.insert((0, 1, 1), "₺12.450,75".to_string());

    // Populate 45 rows x 12 columns to force both vertical and horizontal pagination.
    for r in 2..45 {
        for c in 0..12 {
            cells.push(CellRecord {
                row: r,
                col: c,
                raw: format!("Hücre {r}-{c} ğüşiöç"),
                style: CellStyle::default(),
            });
        }
    }

    let wb = Workbook {
        sheets: vec![SheetData {
            name: "Bütçe Özeti".to_string(),
            cells,
            merges: vec![CellRange {
                start_row: 0,
                start_col: 2,
                end_row: 0,
                end_col: 3,
            }],
            ..Default::default()
        }],
        active_sheet: 0,
    };

    export_workbook_pdf(&wb, &evaluated, &tmp.path).unwrap();
    let pdf_bytes = fs::read(&tmp.path).unwrap();

    assert_valid_unicode_pdf(
        &pdf_bytes,
        &['Ş', 'ı', 'Ğ', 'ü', 'İ', 'Ö', 'Ç', '₺'],
        3,
    );
}

#[test]
fn presentation_pdf_turkish_shapes_tables_and_slides() {
    let tmp = TempFile::new("deck.pdf");
    let pres = Presentation {
        aspect_ratio: AspectRatio::Ratio16x9,
        theme_id: "veltro-orange".to_string(),
        slides: vec![
            SlideData {
                id: "s1".to_string(),
                layout: SlideLayout::Title,
                background_color: "#0F172A".to_string(),
                transition: SlideTransition::Fade,
                notes: "Konuşmacı notları".to_string(),
                elements: vec![
                    SlideElement {
                        id: "title".to_string(),
                        x: 60.0,
                        y: 120.0,
                        width: 840.0,
                        height: 120.0,
                        rotation: 0.0,
                        z_index: 2,
                        kind: SlideElementKind::TextBox {
                            text: TURKISH_SAMPLE.to_string(),
                            text_style: SlideTextStyle {
                                font_size_pt: Some(32.0),
                                bold: true,
                                color: Some("#FFFFFF".to_string()),
                                align: TextAlign::Center,
                                ..Default::default()
                            },
                            fill: None,
                            stroke: None,
                        },
                    },
                    SlideElement {
                        id: "accent-shape".to_string(),
                        x: 320.0,
                        y: 280.0,
                        width: 320.0,
                        height: 70.0,
                        rotation: 0.0,
                        z_index: 1,
                        kind: SlideElementKind::Shape {
                            shape_kind: ShapeKind::RoundedRect,
                            fill: Some("#EA580C".to_string()),
                            stroke: Some("#FDBA74".to_string()),
                            stroke_width: 2.0,
                            text: "2026 Yol Haritası".to_string(),
                            text_style: SlideTextStyle {
                                font_size_pt: Some(18.0),
                                bold: true,
                                color: Some("#FFFFFF".to_string()),
                                align: TextAlign::Center,
                                ..Default::default()
                            },
                        },
                    },
                ],
            },
            SlideData {
                id: "s2".to_string(),
                layout: SlideLayout::TwoColumn,
                background_color: "#FFFFFF".to_string(),
                transition: SlideTransition::Slide,
                notes: String::new(),
                elements: vec![
                    SlideElement {
                        id: "ellipse".to_string(),
                        x: 50.0,
                        y: 60.0,
                        width: 140.0,
                        height: 100.0,
                        rotation: 0.0,
                        z_index: 1,
                        kind: SlideElementKind::Shape {
                            shape_kind: ShapeKind::Ellipse,
                            fill: Some("#DBEAFE".to_string()),
                            stroke: Some("#2563EB".to_string()),
                            stroke_width: 1.5,
                            text: "Elips".to_string(),
                            text_style: SlideTextStyle::default(),
                        },
                    },
                    SlideElement {
                        id: "arrow".to_string(),
                        x: 220.0,
                        y: 80.0,
                        width: 120.0,
                        height: 60.0,
                        rotation: 0.0,
                        z_index: 2,
                        kind: SlideElementKind::Shape {
                            shape_kind: ShapeKind::Arrow,
                            fill: Some("#EA580C".to_string()),
                            stroke: None,
                            stroke_width: 1.0,
                            text: String::new(),
                            text_style: SlideTextStyle::default(),
                        },
                    },
                    SlideElement {
                        id: "table".to_string(),
                        x: 50.0,
                        y: 200.0,
                        width: 860.0,
                        height: 220.0,
                        rotation: 0.0,
                        z_index: 3,
                        kind: SlideElementKind::Table {
                            rows: vec![
                                vec!["Bölge".to_string(), "Durum".to_string()],
                                vec!["İzmir".to_string(), TURKISH_SAMPLE.to_string()],
                            ],
                            header_fill: Some("#EA580C".to_string()),
                            cell_fill: Some("#FFF7ED".to_string()),
                            text_color: None,
                        },
                    },
                ],
            },
        ],
    };

    export_presentation_pdf(&pres, &tmp.path).unwrap();
    let pdf_bytes = fs::read(&tmp.path).unwrap();

    assert_valid_unicode_pdf(&pdf_bytes, &['Ş', 'ı', 'Ğ', 'ü', 'İ', 'Ö', 'Ç'], 2);
    assert_eq!(count_pdf_pages(&pdf_bytes), 2);
}

#[test]
fn empty_inputs_produce_valid_single_page_pdfs() {
    let doc_bytes = render_document_pdf_bytes(&WordDocument::default()).unwrap();
    assert_valid_unicode_pdf(&doc_bytes, &[], 1);

    let wb_bytes = render_workbook_pdf_bytes(&Workbook::default(), &HashMap::new()).unwrap();
    assert_valid_unicode_pdf(&wb_bytes, &['ş', 'ı'], 1);

    let pres_bytes = render_presentation_pdf_bytes(&Presentation {
        aspect_ratio: AspectRatio::Ratio4x3,
        ..Default::default()
    })
    .unwrap();
    assert_valid_unicode_pdf(&pres_bytes, &[], 1);
}

#[test]
fn document_letter_landscape_and_presentation_4x3_all_shapes() {
    let doc = WordDocument {
        page_setup: PageSetup {
            size: PageSize::Letter,
            orientation: Orientation::Landscape,
            ..Default::default()
        },
        blocks: vec![
            DocBlock::Image {
                data_base64: String::new(),
                mime: "image/png".to_string(),
                width_px: 320,
                height_px: 180,
                alt: "Örnek Şema".to_string(),
            },
            DocBlock::PageBreak,
            DocBlock::Paragraph {
                heading_level: Some(2),
                align: TextAlign::Right,
                line_spacing: 1.2,
                runs: vec![TextRun::plain("İkinci Sayfa Başlığı — ĞÜŞİÖÇ")],
            },
        ],
        ..Default::default()
    };
    let doc_bytes = render_document_pdf_bytes(&doc).unwrap();
    assert_valid_unicode_pdf(&doc_bytes, &['Ş', 'İ', 'Ğ', 'Ü', 'Ö', 'Ç'], 2);

    let pres = Presentation {
        aspect_ratio: AspectRatio::Ratio4x3,
        theme_id: "default".to_string(),
        slides: vec![SlideData {
            id: "s-shapes".to_string(),
            elements: vec![
                SlideElement {
                    id: "tri".to_string(),
                    x: 40.0,
                    y: 40.0,
                    width: 120.0,
                    height: 90.0,
                    rotation: 0.0,
                    z_index: 1,
                    kind: SlideElementKind::Shape {
                        shape_kind: ShapeKind::Triangle,
                        fill: Some("#FEF3C7".to_string()),
                        stroke: Some("#D97706".to_string()),
                        stroke_width: 1.5,
                        text: "Üçgen Şekil".to_string(),
                        text_style: SlideTextStyle::default(),
                    },
                },
                SlideElement {
                    id: "line".to_string(),
                    x: 200.0,
                    y: 80.0,
                    width: 240.0,
                    height: 10.0,
                    rotation: 0.0,
                    z_index: 2,
                    kind: SlideElementKind::Shape {
                        shape_kind: ShapeKind::Line,
                        fill: None,
                        stroke: Some("#1E293B".to_string()),
                        stroke_width: 2.0,
                        text: String::new(),
                        text_style: SlideTextStyle::default(),
                    },
                },
                SlideElement {
                    id: "img".to_string(),
                    x: 40.0,
                    y: 180.0,
                    width: 200.0,
                    height: 120.0,
                    rotation: 0.0,
                    z_index: 3,
                    kind: SlideElementKind::Image {
                        data_base64: String::new(),
                        mime: "image/jpeg".to_string(),
                    },
                },
            ],
            ..Default::default()
        }],
    };
    let pres_bytes = render_presentation_pdf_bytes(&pres).unwrap();
    assert_valid_unicode_pdf(&pres_bytes, &['Ü', 'ç', 'Ş'], 1);
}
