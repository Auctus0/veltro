use std::path::Path;
use std::process::Command;

use thiserror::Error;
use veltro_core::{
    AppId, AppSettings, AtomicWriter, CoreError, RecentFileEntry, RecentFilesStore,
    RecoveryManager, RecoverySnapshot, VeltroPaths, open_windows_default_apps_settings,
    register_current_exe_associations,
};
use veltro_ooxml::{OoxmlError, PageSetup, WordDocument, read_docx, write_docx_bytes};
use veltro_pdf::{PdfError, export_document_pdf};

#[derive(Debug, Error)]
pub enum WriteBackendError {
    #[error("Çekirdek hatası: {0}")]
    Core(#[from] CoreError),
    #[error("Belge biçimi hatası: {0}")]
    Ooxml(#[from] OoxmlError),
    #[error("PDF dışa aktarma hatası: {0}")]
    Pdf(#[from] PdfError),
    #[error("Serileştirme hatası: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("İşlem hatası: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Message(String),
}

impl From<WriteBackendError> for String {
    fn from(err: WriteBackendError) -> Self {
        err.to_string()
    }
}

type CmdResult<T> = std::result::Result<T, String>;

fn resolve_paths() -> std::result::Result<VeltroPaths, WriteBackendError> {
    let paths = VeltroPaths::resolve()?;
    paths.ensure_dirs()?;
    Ok(paths)
}

/// Inspects process CLI arguments for an initial `.docx` path (used by Windows file association).
pub fn extract_initial_docx_arg<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().skip(1).find_map(|raw| {
        let trimmed = raw.as_ref().trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            return None;
        }
        let path = Path::new(trimmed);
        let is_docx = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("docx"));
        if is_docx {
            Some(trimmed.to_string())
        } else {
            None
        }
    })
}

pub fn create_default_document() -> WordDocument {
    WordDocument {
        page_setup: PageSetup::default(),
        header_text: String::new(),
        footer_text: String::new(),
        show_page_numbers: false,
        blocks: Vec::new(),
    }
}

pub fn open_docx_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
) -> std::result::Result<WordDocument, WriteBackendError> {
    let doc = read_docx(file_path)?;
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Write, file_path, None);
    store.save_to_paths(paths)?;
    Ok(doc)
}

pub fn save_docx_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
    doc: &WordDocument,
) -> std::result::Result<(), WriteBackendError> {
    let bytes = write_docx_bytes(doc)?;
    AtomicWriter::write_bytes(file_path, &bytes)?;
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Write, file_path, None);
    store.save_to_paths(paths)?;
    Ok(())
}

pub fn export_pdf_to_path(
    file_path: &Path,
    doc: &WordDocument,
) -> std::result::Result<(), WriteBackendError> {
    export_document_pdf(doc, file_path)?;
    Ok(())
}

pub fn get_recent_files_with_paths(
    paths: &VeltroPaths,
) -> std::result::Result<Vec<RecentFileEntry>, WriteBackendError> {
    let store = RecentFilesStore::load_from_paths(paths)?;
    Ok(store.list(AppId::Write).to_vec())
}

pub fn remove_recent_file_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
) -> std::result::Result<Vec<RecentFileEntry>, WriteBackendError> {
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    if store.remove(AppId::Write, file_path) {
        store.save_to_paths(paths)?;
    }
    Ok(store.list(AppId::Write).to_vec())
}

pub fn get_settings_with_paths(
    paths: &VeltroPaths,
) -> std::result::Result<AppSettings, WriteBackendError> {
    Ok(AppSettings::load_from_paths(paths)?)
}

pub fn save_settings_with_paths(
    paths: &VeltroPaths,
    settings: &AppSettings,
) -> std::result::Result<(), WriteBackendError> {
    settings.save_to_paths(paths)?;
    Ok(())
}

pub fn save_recovery_with_paths(
    paths: &VeltroPaths,
    doc_id: &str,
    title: &str,
    original_path: Option<String>,
    doc: &WordDocument,
) -> std::result::Result<(), WriteBackendError> {
    let payload = serde_json::to_value(doc)?;
    let snapshot = RecoverySnapshot::new(AppId::Write, doc_id, original_path, title, payload);
    let manager = RecoveryManager::from_paths(paths);
    manager.save(&snapshot)?;
    Ok(())
}

pub fn check_recovery_with_paths(
    paths: &VeltroPaths,
) -> std::result::Result<Vec<RecoverySnapshot>, WriteBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    Ok(manager.list(AppId::Write)?)
}

pub fn clear_recovery_with_paths(
    paths: &VeltroPaths,
    doc_id: &str,
) -> std::result::Result<(), WriteBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    if doc_id == "*" {
        manager.clear(AppId::Write)?;
    } else {
        manager.remove(AppId::Write, doc_id)?;
    }
    Ok(())
}

#[tauri::command]
fn get_initial_file() -> Option<String> {
    extract_initial_docx_arg(std::env::args())
}

#[tauri::command]
fn new_document() -> WordDocument {
    create_default_document()
}

#[tauri::command]
fn open_docx(path: String) -> CmdResult<WordDocument> {
    let paths = resolve_paths().map_err(String::from)?;
    open_docx_with_paths(&paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn save_docx(path: String, doc: WordDocument) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    save_docx_with_paths(&paths, Path::new(&path), &doc).map_err(String::from)
}

#[tauri::command]
fn export_pdf(path: String, doc: WordDocument) -> CmdResult<()> {
    export_pdf_to_path(Path::new(&path), &doc).map_err(String::from)
}

#[tauri::command]
fn get_recent_files() -> CmdResult<Vec<RecentFileEntry>> {
    let paths = resolve_paths().map_err(String::from)?;
    get_recent_files_with_paths(&paths).map_err(String::from)
}

#[tauri::command]
fn remove_recent_file(path: String) -> CmdResult<Vec<RecentFileEntry>> {
    let paths = resolve_paths().map_err(String::from)?;
    remove_recent_file_with_paths(&paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn get_settings() -> CmdResult<AppSettings> {
    let paths = resolve_paths().map_err(String::from)?;
    get_settings_with_paths(&paths).map_err(String::from)
}

#[tauri::command]
fn save_settings(settings: AppSettings) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    save_settings_with_paths(&paths, &settings).map_err(String::from)
}

#[tauri::command]
fn save_recovery(
    doc_id: String,
    title: String,
    original_path: Option<String>,
    doc: WordDocument,
) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    save_recovery_with_paths(&paths, &doc_id, &title, original_path, &doc).map_err(String::from)
}

#[tauri::command]
fn check_recovery() -> CmdResult<Vec<RecoverySnapshot>> {
    let paths = resolve_paths().map_err(String::from)?;
    check_recovery_with_paths(&paths).map_err(String::from)
}

#[tauri::command]
fn clear_recovery(doc_id: String) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    clear_recovery_with_paths(&paths, &doc_id).map_err(String::from)
}

#[tauri::command]
fn open_new_window(file_path: Option<String>) -> CmdResult<()> {
    let exe = std::env::current_exe().map_err(|e| WriteBackendError::Io(e).to_string())?;
    let mut cmd = Command::new(exe);
    if let Some(path) = file_path.filter(|p| !p.trim().is_empty()) {
        cmd.arg(path);
    }
    cmd.spawn()
        .map_err(|e| WriteBackendError::Io(e).to_string())?;
    Ok(())
}

#[tauri::command]
fn register_file_associations() -> CmdResult<String> {
    register_current_exe_associations(AppId::Write)
        .map_err(|e| WriteBackendError::Core(e).to_string())
}

#[tauri::command]
fn open_default_apps_settings() -> CmdResult<()> {
    open_windows_default_apps_settings().map_err(|e| WriteBackendError::Core(e).to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_initial_file,
            new_document,
            open_docx,
            save_docx,
            export_pdf,
            get_recent_files,
            remove_recent_file,
            get_settings,
            save_settings,
            save_recovery,
            check_recovery,
            clear_recovery,
            open_new_window,
            register_file_associations,
            open_default_apps_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Veltro Write");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use veltro_core::Theme;
    use veltro_ooxml::{
        DocBlock, DocTableCell, DocTableRow, Orientation, PageSize, TextAlign, TextRun,
    };

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    fn make_temp_dir(name: &str) -> PathBuf {
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let dir = std::env::temp_dir().join(format!("veltro-write-{name}-{pid}-{seq}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn sample_document() -> WordDocument {
        WordDocument {
            page_setup: PageSetup {
                size: PageSize::A4,
                orientation: Orientation::Portrait,
                margin_top_mm: 20.0,
                margin_bottom_mm: 20.0,
                margin_left_mm: 25.0,
                margin_right_mm: 25.0,
            },
            header_text: "Veltro Üstbilgi".to_string(),
            footer_text: "Gizli Belge".to_string(),
            show_page_numbers: true,
            blocks: vec![
                DocBlock::Paragraph {
                    heading_level: Some(1),
                    align: TextAlign::Center,
                    line_spacing: 1.15,
                    runs: vec![TextRun {
                        text: "Merhaba Dünya — Türkçe Karakterler: ğüşiöçİĞÜŞİÖÇ".to_string(),
                        bold: true,
                        color: Some("#2563EB".to_string()),
                        ..Default::default()
                    }],
                },
                DocBlock::BulletList {
                    items: vec![vec![TextRun::plain("Madde 1")], vec![TextRun::plain("Madde 2")]],
                },
                DocBlock::Table {
                    rows: vec![
                        DocTableRow {
                            is_header: true,
                            cells: vec![DocTableCell::plain("Ad"), DocTableCell::plain("Değer")],
                        },
                        DocTableRow {
                            is_header: false,
                            cells: vec![DocTableCell::plain("Öğe"), DocTableCell::plain("42")],
                        },
                    ],
                },
                DocBlock::PageBreak,
                DocBlock::Paragraph {
                    heading_level: None,
                    align: TextAlign::Left,
                    line_spacing: 1.5,
                    runs: vec![TextRun::plain("İkinci sayfa içeriği.")],
                },
            ],
        }
    }

    #[test]
    fn extracts_initial_docx_argument() {
        assert_eq!(
            extract_initial_docx_arg(["veltro-write.exe", "--flag", "C:\\docs\\rapor.DOCX"]),
            Some("C:\\docs\\rapor.DOCX".to_string())
        );
        assert_eq!(
            extract_initial_docx_arg(["veltro-write.exe", "--headless", "notes.txt"]),
            None
        );
        assert_eq!(extract_initial_docx_arg(["veltro-write.exe"]), None);
    }

    #[test]
    fn default_document_is_a4_portrait() {
        let doc = create_default_document();
        assert_eq!(doc.page_setup.size, PageSize::A4);
        assert_eq!(doc.page_setup.orientation, Orientation::Portrait);
        assert!(doc.blocks.is_empty());
        assert!(!doc.show_page_numbers);
    }

    #[test]
    fn docx_save_open_and_recent_files_round_trip() {
        let root = make_temp_dir("docx-rt");
        let paths = VeltroPaths::with_root(root.join("veltro"));
        paths.ensure_dirs().expect("ensure dirs");

        let docx_path = root.join("ornek.docx");
        let doc = sample_document();

        save_docx_with_paths(&paths, &docx_path, &doc).expect("save docx");
        assert!(docx_path.exists());

        let loaded = open_docx_with_paths(&paths, &docx_path).expect("open docx");
        assert_eq!(loaded.header_text, doc.header_text);
        assert_eq!(loaded.footer_text, doc.footer_text);
        assert!(loaded.show_page_numbers);
        assert_eq!(loaded.blocks.len(), doc.blocks.len());

        let recents = get_recent_files_with_paths(&paths).expect("get recents");
        assert_eq!(recents.len(), 1);
        assert_eq!(recents[0].title, "ornek.docx");

        let after_remove =
            remove_recent_file_with_paths(&paths, &docx_path).expect("remove recent");
        assert!(after_remove.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pdf_export_writes_valid_pdf_header() {
        let root = make_temp_dir("pdf-export");
        let pdf_path = root.join("cikti.pdf");
        let doc = sample_document();

        export_pdf_to_path(&pdf_path, &doc).expect("export pdf");
        let bytes = fs::read(&pdf_path).expect("read pdf");
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(bytes.len() > 200);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn settings_and_recovery_lifecycle() {
        let root = make_temp_dir("settings-recovery");
        let paths = VeltroPaths::with_root(root.join("veltro"));
        paths.ensure_dirs().expect("ensure dirs");

        let settings = AppSettings {
            theme: Theme::Dark,
            ribbon_collapsed: true,
            autosave_interval_secs: 45,
            dark_canvas: true,
        };
        save_settings_with_paths(&paths, &settings).expect("save settings");
        let loaded_settings = get_settings_with_paths(&paths).expect("load settings");
        assert_eq!(loaded_settings, settings);

        let doc = sample_document();
        save_recovery_with_paths(
            &paths,
            "doc-123",
            "Taslak Rapor",
            Some("C:\\Belgeler\\rapor.docx".to_string()),
            &doc,
        )
        .expect("save recovery");

        let snapshots = check_recovery_with_paths(&paths).expect("check recovery");
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].doc_id, "doc-123");
        assert_eq!(snapshots[0].title, "Taslak Rapor");

        let recovered_doc: WordDocument =
            serde_json::from_value(snapshots[0].payload.clone()).expect("deserialize doc");
        assert_eq!(recovered_doc, doc);

        clear_recovery_with_paths(&paths, "doc-123").expect("clear recovery");
        let remaining = check_recovery_with_paths(&paths).expect("check recovery after clear");
        assert!(remaining.is_empty());

        let _ = fs::remove_dir_all(&root);
    }
}
