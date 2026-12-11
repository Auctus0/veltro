use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::collections::HashMap;
use std::io::{Cursor, Write};
use veltro_ooxml::{
    read_docx, read_docx_bytes, read_pptx, read_pptx_bytes, read_xlsx, read_xlsx_bytes,
    write_docx, write_docx_bytes, write_pptx, write_pptx_bytes, write_xlsx, write_xlsx_bytes,
    AspectRatio, CellBorders, CellHAlign, CellRange, CellRecord, CellStyle, CellVAlign, ChartSpec,
    ChartType, DocBlock, DocTableCell, DocTableRow, Orientation, PageSetup, PageSize,
    Presentation, ShapeKind, SheetData, SlideData, SlideElement, SlideElementKind, SlideLayout,
    SlideTextStyle, SlideTransition, TextAlign, TextRun, WordDocument, Workbook,
};
use zip::ZipArchive;

const TURKISH_SAMPLE: &str = "ğĞüÜşŞıİöÖçÇ — Şımarık Ğüzel İçerik Örnek Çıktı";

// Minimal valid 1x1 RGBA PNG
const TINY_PNG_BYTES: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
    0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
    0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x60,
    0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x05, 0x00, 0x01, 0xA5, 0xF6, 0x45, 0x40, 0x00, 0x00,
    0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

fn tiny_png_base64() -> String {
    BASE64.encode(TINY_PNG_BYTES)
}

fn assert_zip_contains(bytes: &[u8], expected_entries: &[&str]) {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("valid zip");
    for entry in expected_entries {
        assert!(
            archive.by_name(entry).is_ok(),
            "missing ZIP entry: {entry}"
        );
    }
}

#[test]
fn docx_full_roundtrip_and_turkish_utf8() {
    let doc = WordDocument {
        page_setup: PageSetup {
            size: PageSize::Letter,
            orientation: Orientation::Landscape,
            margin_top_mm: 15.0,
            margin_bottom_mm: 20.0,
            margin_left_mm: 18.0,
            margin_right_mm: 18.0,
        },
        header_text: format!("Üst Bilgi: {TURKISH_SAMPLE}"),
        footer_text: "Alt Bilgi — Gizli ".to_string(),
        show_page_numbers: true,
        blocks: vec![
            DocBlock::Paragraph {
                heading_level: Some(1),
                align: TextAlign::Center,
                line_spacing: 1.5,
                runs: vec![TextRun {
                    text: format!("Başlık: {TURKISH_SAMPLE}"),
                    bold: true,
                    font_family: Some("Segoe UI".to_string()),
                    font_size_pt: Some(20.0),
                    color: Some("#2563EB".to_string()),
                    ..Default::default()
                }],
            },
            DocBlock::Paragraph {
                heading_level: None,
                align: TextAlign::Justify,
                line_spacing: 1.15,
                runs: vec![
                    TextRun::plain("Normal metin "),
                    TextRun {
                        text: "kalın italik altı çizili".to_string(),
                        bold: true,
                        italic: true,
                        underline: true,
                        strike: true,
                        font_family: Some("Georgia".to_string()),
                        font_size_pt: Some(12.5),
                        color: Some("#DC2626".to_string()),
                        highlight: Some("#FEF08A".to_string()),
                    },
                ],
            },
            DocBlock::BulletList {
                items: vec![
                    vec![TextRun::plain("Madde bir: İstanbul")],
                    vec![TextRun::plain("Madde iki: İzmir & Çanakkale")],
                ],
            },
            DocBlock::OrderedList {
                items: vec![
                    vec![TextRun::plain("Birinci adım: Şablon")],
                    vec![TextRun::plain("İkinci adım: Öğe")],
                ],
            },
            DocBlock::Table {
                rows: vec![
                    DocTableRow {
                        is_header: true,
                        cells: vec![
                            DocTableCell {
                                runs: vec![TextRun {
                                    text: "Ürün".to_string(),
                                    bold: true,
                                    ..Default::default()
                                }],
                                align: TextAlign::Center,
                                background: Some("#EFF6FF".to_string()),
                            },
                            DocTableCell {
                                runs: vec![TextRun::plain("Tutar (₺)")],
                                align: TextAlign::Right,
                                background: Some("#EFF6FF".to_string()),
                            },
                        ],
                    },
                    DocTableRow {
                        is_header: false,
                        cells: vec![
                            DocTableCell::plain("Güneş Enerjisi Modülü"),
                            DocTableCell {
                                runs: vec![TextRun::plain("12.500,00")],
                                align: TextAlign::Right,
                                background: None,
                            },
                        ],
                    },
                ],
            },
            DocBlock::Image {
                data_base64: tiny_png_base64(),
                mime: "image/png".to_string(),
                width_px: 120,
                height_px: 80,
                alt: "Örnek görsel".to_string(),
            },
            DocBlock::PageBreak,
            DocBlock::Paragraph {
                heading_level: Some(2),
                align: TextAlign::Right,
                line_spacing: 1.0,
                runs: vec![TextRun::plain("İkinci sayfa sonu")],
            },
        ],
    };

    let bytes = write_docx_bytes(&doc).expect("write_docx_bytes");
    assert_zip_contains(
        &bytes,
        &[
            "[Content_Types].xml",
            "_rels/.rels",
            "word/_rels/document.xml.rels",
            "word/document.xml",
            "word/styles.xml",
            "word/numbering.xml",
            "word/header1.xml",
            "word/footer1.xml",
            "word/media/image1.png",
        ],
    );

    let parsed = read_docx_bytes(&bytes).expect("read_docx_bytes");
    assert_eq!(parsed, doc);

    // Also verify disk read/write
    let tmp = std::env::temp_dir().join("veltro_ooxml_test_roundtrip.docx");
    write_docx(&doc, &tmp).expect("write_docx");
    let from_disk = read_docx(&tmp).expect("read_docx");
    let _ = std::fs::remove_file(&tmp);
    assert_eq!(from_disk, doc);
}

#[test]
fn xlsx_full_roundtrip_formulas_styles_merges_freeze_charts() {
    let mut col_widths = HashMap::new();
    col_widths.insert(0, 24.5);
    col_widths.insert(1, 16.0);

    let mut row_heights = HashMap::new();
    row_heights.insert(0, 28.0);
    row_heights.insert(3, 22.5);

    let header_style = CellStyle {
        font_family: Some("Segoe UI".to_string()),
        font_size_pt: Some(12.0),
        bold: true,
        italic: false,
        underline: false,
        text_color: Some("#FFFFFF".to_string()),
        fill_color: Some("#059669".to_string()),
        h_align: CellHAlign::Center,
        v_align: CellVAlign::Middle,
        number_format: None,
        borders: CellBorders {
            top: true,
            bottom: true,
            left: true,
            right: true,
            color: Some("#065F46".to_string()),
        },
    };

    let currency_style = CellStyle {
        font_family: Some("Consolas".to_string()),
        font_size_pt: Some(11.0),
        bold: false,
        italic: true,
        underline: true,
        text_color: Some("#111827".to_string()),
        fill_color: Some("#ECFDF5".to_string()),
        h_align: CellHAlign::Right,
        v_align: CellVAlign::Bottom,
        number_format: Some("#,##0.00 \"₺\"".to_string()),
        borders: CellBorders {
            top: false,
            bottom: true,
            left: false,
            right: false,
            color: Some("#D1D5DB".to_string()),
        },
    };

    let wb = Workbook {
        active_sheet: 1,
        sheets: vec![
            SheetData {
                name: "Satış Raporu".to_string(),
                cells: vec![
                    CellRecord {
                        row: 0,
                        col: 0,
                        raw: format!("Başlık: {TURKISH_SAMPLE}"),
                        style: header_style.clone(),
                    },
                    CellRecord {
                        row: 1,
                        col: 0,
                        raw: "İstanbul Şubesi".to_string(),
                        style: CellStyle::default(),
                    },
                    CellRecord {
                        row: 1,
                        col: 1,
                        raw: "1450.75".to_string(),
                        style: currency_style.clone(),
                    },
                    CellRecord {
                        row: 2,
                        col: 0,
                        raw: "00123".to_string(), // leading-zero postal/item code stays string
                        style: CellStyle::default(),
                    },
                    CellRecord {
                        row: 2,
                        col: 1,
                        raw: "2550.25".to_string(),
                        style: currency_style.clone(),
                    },
                    CellRecord {
                        row: 3,
                        col: 0,
                        raw: "TRUE".to_string(),
                        style: CellStyle::default(),
                    },
                    CellRecord {
                        row: 3,
                        col: 1,
                        raw: "=SUM(B2:B3)".to_string(),
                        style: currency_style,
                    },
                ],
                merges: vec![CellRange {
                    start_row: 0,
                    start_col: 0,
                    end_row: 0,
                    end_col: 2,
                }],
                col_widths,
                row_heights,
                freeze_rows: 1,
                freeze_cols: 1,
                charts: vec![
                    ChartSpec {
                        id: "chart-1".to_string(),
                        chart_type: ChartType::Bar,
                        title: "Şube Satışları (₺)".to_string(),
                        data_range: "A2:B3".to_string(),
                        x: 240.0,
                        y: 40.0,
                        width: 420.0,
                        height: 280.0,
                    },
                    ChartSpec {
                        id: "chart-2".to_string(),
                        chart_type: ChartType::Pie,
                        title: "Dağılım".to_string(),
                        data_range: "A2:B3".to_string(),
                        x: 240.0,
                        y: 340.0,
                        width: 360.0,
                        height: 240.0,
                    },
                ],
            },
            SheetData {
                name: "Özet ĞÜŞİÖÇ".to_string(),
                cells: vec![CellRecord {
                    row: 0,
                    col: 0,
                    raw: "='Satış Raporu'!B4*1.2".to_string(),
                    style: CellStyle {
                        h_align: CellHAlign::Left,
                        v_align: CellVAlign::Top,
                        ..Default::default()
                    },
                }],
                ..Default::default()
            },
        ],
    };

    let bytes = write_xlsx_bytes(&wb).expect("write_xlsx_bytes");
    assert_zip_contains(
        &bytes,
        &[
            "[Content_Types].xml",
            "_rels/.rels",
            "xl/_rels/workbook.xml.rels",
            "xl/workbook.xml",
            "xl/styles.xml",
            "xl/sharedStrings.xml",
            "xl/worksheets/sheet1.xml",
            "xl/worksheets/sheet2.xml",
            "xl/veltro/charts.xml",
        ],
    );

    let parsed = read_xlsx_bytes(&bytes).expect("read_xlsx_bytes");
    assert_eq!(parsed, wb);

    let tmp = std::env::temp_dir().join("veltro_ooxml_test_roundtrip.xlsx");
    write_xlsx(&wb, &tmp).expect("write_xlsx");
    let from_disk = read_xlsx(&tmp).expect("read_xlsx");
    let _ = std::fs::remove_file(&tmp);
    assert_eq!(from_disk, wb);
}

#[test]
fn pptx_full_roundtrip_shapes_tables_images_notes_transitions() {
    let pres = Presentation {
        aspect_ratio: AspectRatio::Ratio16x9,
        theme_id: "kurumsal-turuncu".to_string(),
        slides: vec![
            SlideData {
                id: "slayt-1".to_string(),
                layout: SlideLayout::Title,
                background_color: "#FFF7ED".to_string(),
                transition: SlideTransition::Fade,
                notes: format!("Konuşmacı Notu:\n{TURKISH_SAMPLE}"),
                elements: vec![
                    SlideElement {
                        id: "baslik".to_string(),
                        x: 60.0,
                        y: 40.0,
                        width: 840.0,
                        height: 90.0,
                        rotation: 0.0,
                        z_index: 1,
                        kind: SlideElementKind::TextBox {
                            text: format!("Sunum Başlığı\n{TURKISH_SAMPLE}"),
                            text_style: SlideTextStyle {
                                font_family: Some("Segoe UI".to_string()),
                                font_size_pt: Some(32.0),
                                bold: true,
                                italic: false,
                                underline: false,
                                color: Some("#EA580C".to_string()),
                                align: TextAlign::Center,
                            },
                            fill: Some("#FFFFFF".to_string()),
                            stroke: Some("#FDBA74".to_string()),
                        },
                    },
                    SlideElement {
                        id: "kutu".to_string(),
                        x: 80.0,
                        y: 170.0,
                        width: 240.0,
                        height: 140.0,
                        rotation: 12.5,
                        z_index: 2,
                        kind: SlideElementKind::Shape {
                            shape_kind: ShapeKind::RoundedRect,
                            fill: Some("#EA580C".to_string()),
                            stroke: Some("#9A3412".to_string()),
                            stroke_width: 2.5,
                            text: "Öne Çıkan Kart".to_string(),
                            text_style: SlideTextStyle {
                                font_family: Some("Calibri".to_string()),
                                font_size_pt: Some(16.0),
                                bold: true,
                                italic: true,
                                underline: true,
                                color: Some("#FFFFFF".to_string()),
                                align: TextAlign::Center,
                            },
                        },
                    },
                    SlideElement {
                        id: "ok".to_string(),
                        x: 350.0,
                        y: 210.0,
                        width: 100.0,
                        height: 60.0,
                        rotation: 0.0,
                        z_index: 3,
                        kind: SlideElementKind::Shape {
                            shape_kind: ShapeKind::Arrow,
                            fill: Some("#2563EB".to_string()),
                            stroke: None,
                            stroke_width: 0.0,
                            text: String::new(),
                            text_style: SlideTextStyle::default(),
                        },
                    },
                    SlideElement {
                        id: "gorsel".to_string(),
                        x: 490.0,
                        y: 160.0,
                        width: 180.0,
                        height: 180.0,
                        rotation: 0.0,
                        z_index: 4,
                        kind: SlideElementKind::Image {
                            data_base64: tiny_png_base64(),
                            mime: "image/png".to_string(),
                        },
                    },
                ],
            },
            SlideData {
                id: "slayt-2".to_string(),
                layout: SlideLayout::TwoColumn,
                background_color: "#FFFFFF".to_string(),
                transition: SlideTransition::Slide,
                notes: "İkinci slayt notları".to_string(),
                elements: vec![SlideElement {
                    id: "tablo-1".to_string(),
                    x: 60.0,
                    y: 80.0,
                    width: 820.0,
                    height: 300.0,
                    rotation: 0.0,
                    z_index: 10,
                    kind: SlideElementKind::Table {
                        rows: vec![
                            vec!["Bölge".to_string(), "Hedef".to_string(), "Gerçekleşen".to_string()],
                            vec!["Marmara".to_string(), "100".to_string(), "118".to_string()],
                            vec!["İç Anadolu".to_string(), "80".to_string(), "92".to_string()],
                        ],
                        header_fill: Some("#EA580C".to_string()),
                        cell_fill: Some("#FFF7ED".to_string()),
                        text_color: Some("#1F2937".to_string()),
                    },
                }],
            },
        ],
    };

    let bytes = write_pptx_bytes(&pres).expect("write_pptx_bytes");
    assert_zip_contains(
        &bytes,
        &[
            "[Content_Types].xml",
            "_rels/.rels",
            "ppt/_rels/presentation.xml.rels",
            "ppt/presentation.xml",
            "ppt/slides/slide1.xml",
            "ppt/slides/slide2.xml",
            "ppt/slides/_rels/slide1.xml.rels",
            "ppt/notesSlides/notesSlide1.xml",
            "ppt/notesSlides/notesSlide2.xml",
            "ppt/media/image1.png",
        ],
    );

    let parsed = read_pptx_bytes(&bytes).expect("read_pptx_bytes");
    assert_eq!(parsed, pres);

    // Verify 4:3 aspect ratio too
    let pres_43 = Presentation {
        aspect_ratio: AspectRatio::Ratio4x3,
        theme_id: "klasik".to_string(),
        slides: vec![SlideData {
            id: "s1".to_string(),
            layout: SlideLayout::Blank,
            background_color: "#111827".to_string(),
            transition: SlideTransition::None,
            notes: String::new(),
            elements: vec![
                SlideElement {
                    id: "tri".to_string(),
                    x: 50.0,
                    y: 50.0,
                    width: 100.0,
                    height: 100.0,
                    rotation: 0.0,
                    z_index: 5,
                    kind: SlideElementKind::Shape {
                        shape_kind: ShapeKind::Triangle,
                        fill: Some("#F59E0B".to_string()),
                        stroke: None,
                        stroke_width: 0.0,
                        text: String::new(),
                        text_style: SlideTextStyle::default(),
                    },
                },
                SlideElement {
                    id: "ell".to_string(),
                    x: 200.0,
                    y: 50.0,
                    width: 100.0,
                    height: 100.0,
                    rotation: 0.0,
                    z_index: 6,
                    kind: SlideElementKind::Shape {
                        shape_kind: ShapeKind::Ellipse,
                        fill: Some("#10B981".to_string()),
                        stroke: Some("#FFFFFF".to_string()),
                        stroke_width: 1.5,
                        text: "Daire".to_string(),
                        text_style: SlideTextStyle::default(),
                    },
                },
                SlideElement {
                    id: "line".to_string(),
                    x: 50.0,
                    y: 200.0,
                    width: 300.0,
                    height: 1.0,
                    rotation: 0.0,
                    z_index: 7,
                    kind: SlideElementKind::Shape {
                        shape_kind: ShapeKind::Line,
                        fill: None,
                        stroke: Some("#E5E7EB".to_string()),
                        stroke_width: 2.0,
                        text: String::new(),
                        text_style: SlideTextStyle::default(),
                    },
                },
            ],
        }],
    };
    let tmp = std::env::temp_dir().join("veltro_ooxml_test_4x3.pptx");
    write_pptx(&pres_43, &tmp).expect("write_pptx");
    let parsed_43 = read_pptx(&tmp).expect("read_pptx");
    let _ = std::fs::remove_file(&tmp);
    assert_eq!(parsed_43, pres_43);
}

#[test]
fn ir_serde_json_roundtrip() {
    let doc = WordDocument {
        header_text: TURKISH_SAMPLE.to_string(),
        blocks: vec![DocBlock::Paragraph {
            heading_level: Some(1),
            align: TextAlign::Left,
            line_spacing: 1.0,
            runs: vec![TextRun::plain(TURKISH_SAMPLE)],
        }],
        ..Default::default()
    };
    let json = serde_json::to_string(&doc).expect("serialize WordDocument");
    let de: WordDocument = serde_json::from_str(&json).expect("deserialize WordDocument");
    assert_eq!(de, doc);

    let wb = Workbook {
        sheets: vec![SheetData {
            name: "Sayfa1".to_string(),
            cells: vec![CellRecord {
                row: 0,
                col: 0,
                raw: "=SUM(A2:A5)".to_string(),
                style: CellStyle::default(),
            }],
            ..Default::default()
        }],
        active_sheet: 0,
    };
    let json = serde_json::to_string(&wb).expect("serialize Workbook");
    let de: Workbook = serde_json::from_str(&json).expect("deserialize Workbook");
    assert_eq!(de, wb);

    let pres = Presentation {
        slides: vec![SlideData::default()],
        ..Default::default()
    };
    let json = serde_json::to_string(&pres).expect("serialize Presentation");
    let de: Presentation = serde_json::from_str(&json).expect("deserialize Presentation");
    assert_eq!(de, pres);
}

#[test]
fn invalid_archives_return_errors_cleanly() {
    assert!(read_docx_bytes(b"not a zip").is_err());
    assert!(read_xlsx_bytes(b"not a zip").is_err());
    assert!(read_pptx_bytes(b"not a zip").is_err());

    let mut buf = Cursor::new(Vec::new());
    {
        let mut zw = zip::ZipWriter::new(&mut buf);
        zw.start_file("dummy.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        zw.write_all(b"hello").unwrap();
        zw.finish().unwrap();
    }
    let empty_zip = buf.into_inner();
    assert!(read_docx_bytes(&empty_zip).is_err());
    assert!(read_xlsx_bytes(&empty_zip).is_err());
    assert!(read_pptx_bytes(&empty_zip).is_err());
}

#[test]
fn empty_documents_and_xml_escaping_roundtrip() {
    // Empty defaults
    let empty_doc = WordDocument::default();
    let doc_rt = read_docx_bytes(&write_docx_bytes(&empty_doc).unwrap()).unwrap();
    assert_eq!(doc_rt, empty_doc);

    let empty_pres = Presentation::default();
    let pres_rt = read_pptx_bytes(&write_pptx_bytes(&empty_pres).unwrap()).unwrap();
    assert_eq!(pres_rt, empty_pres);

    // Workbook::default() creates 1 default sheet when empty
    let empty_wb = Workbook::default();
    let wb_rt = read_xlsx_bytes(&write_xlsx_bytes(&empty_wb).unwrap()).unwrap();
    assert_eq!(wb_rt.sheets.len(), 1);

    // Special XML characters + Turkish whitespace preservation
    let special = "  <A & B> \"çift\" 'tek' — ğĞüÜşŞıİöÖçÇ  ";
    let doc = WordDocument {
        blocks: vec![DocBlock::Paragraph {
            heading_level: None,
            align: TextAlign::Left,
            line_spacing: 1.0,
            runs: vec![TextRun::plain(special)],
        }],
        ..Default::default()
    };
    let doc_rt = read_docx_bytes(&write_docx_bytes(&doc).unwrap()).unwrap();
    assert_eq!(doc_rt, doc);

    let wb = Workbook {
        sheets: vec![SheetData {
            name: "Özel & Test".to_string(),
            cells: vec![CellRecord {
                row: 0,
                col: 0,
                raw: special.to_string(),
                style: CellStyle::default(),
            }],
            ..Default::default()
        }],
        active_sheet: 0,
    };
    let wb_rt = read_xlsx_bytes(&write_xlsx_bytes(&wb).unwrap()).unwrap();
    assert_eq!(wb_rt, wb);
}

#[test]
fn pptx_sorts_elements_by_z_index_on_write() {
    let pres = Presentation {
        aspect_ratio: AspectRatio::Ratio16x9,
        theme_id: "default".to_string(),
        slides: vec![SlideData {
            id: "s1".to_string(),
            elements: vec![
                SlideElement {
                    id: "front".to_string(),
                    x: 10.0,
                    y: 10.0,
                    width: 100.0,
                    height: 50.0,
                    rotation: 0.0,
                    z_index: 20,
                    kind: SlideElementKind::TextBox {
                        text: "Üstte".to_string(),
                        text_style: SlideTextStyle::default(),
                        fill: None,
                        stroke: None,
                    },
                },
                SlideElement {
                    id: "back".to_string(),
                    x: 20.0,
                    y: 20.0,
                    width: 100.0,
                    height: 50.0,
                    rotation: 0.0,
                    z_index: 5,
                    kind: SlideElementKind::TextBox {
                        text: "Altta".to_string(),
                        text_style: SlideTextStyle::default(),
                        fill: None,
                        stroke: None,
                    },
                },
            ],
            ..Default::default()
        }],
    };
    let parsed = read_pptx_bytes(&write_pptx_bytes(&pres).unwrap()).unwrap();
    assert_eq!(parsed.slides[0].elements[0].id, "back");
    assert_eq!(parsed.slides[0].elements[0].z_index, 5);
    assert_eq!(parsed.slides[0].elements[1].id, "front");
    assert_eq!(parsed.slides[0].elements[1].z_index, 20);
}
