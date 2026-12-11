use std::path::Path;
use std::process::Command;

use thiserror::Error;
use veltro_core::{
    AppId, AppSettings, AtomicWriter, CoreError, RecentFileEntry, RecentFilesStore,
    RecoveryManager, RecoverySnapshot, VeltroPaths, open_windows_default_apps_settings,
    register_current_exe_associations,
};
use veltro_ooxml::{
    AspectRatio, OoxmlError, Presentation, SlideData, SlideElement, SlideElementKind, SlideLayout,
    SlideTextStyle, SlideTransition, TextAlign, read_pptx, write_pptx_bytes,
};
use veltro_pdf::{PdfError, export_presentation_pdf};

#[derive(Debug, Error)]
pub enum DeckBackendError {
    #[error("Çekirdek hatası: {0}")]
    Core(#[from] CoreError),
    #[error("Sunum biçimi hatası: {0}")]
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

impl From<DeckBackendError> for String {
    fn from(err: DeckBackendError) -> Self {
        err.to_string()
    }
}

type CmdResult<T> = std::result::Result<T, String>;

fn resolve_paths() -> std::result::Result<VeltroPaths, DeckBackendError> {
    let paths = VeltroPaths::resolve()?;
    paths.ensure_dirs()?;
    Ok(paths)
}

/// Inspects process CLI arguments for an initial `.pptx` path (used by Windows file association).
pub fn extract_initial_pptx_arg<I, S>(args: I) -> Option<String>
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
        let is_pptx = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pptx"));
        if is_pptx {
            Some(trimmed.to_string())
        } else {
            None
        }
    })
}

pub fn create_default_presentation() -> Presentation {
    Presentation {
        aspect_ratio: AspectRatio::Ratio16x9,
        theme_id: "kurumsal-beyaz".to_string(),
        slides: vec![SlideData {
            id: "slide-1".to_string(),
            layout: SlideLayout::Title,
            background_color: "#FFFFFF".to_string(),
            transition: SlideTransition::None,
            notes: String::new(),
            elements: vec![
                SlideElement {
                    id: "el-title-1".to_string(),
                    x: 80.0,
                    y: 165.0,
                    width: 800.0,
                    height: 100.0,
                    rotation: 0.0,
                    z_index: 1,
                    kind: SlideElementKind::TextBox {
                        text: "Başlık eklemek için tıklayın".to_string(),
                        text_style: SlideTextStyle {
                            font_family: Some("Segoe UI".to_string()),
                            font_size_pt: Some(40.0),
                            bold: true,
                            italic: false,
                            underline: false,
                            color: Some("#242424".to_string()),
                            align: TextAlign::Center,
                        },
                        fill: None,
                        stroke: None,
                    },
                },
                SlideElement {
                    id: "el-subtitle-1".to_string(),
                    x: 160.0,
                    y: 280.0,
                    width: 640.0,
                    height: 56.0,
                    rotation: 0.0,
                    z_index: 2,
                    kind: SlideElementKind::TextBox {
                        text: "Alt başlık eklemek için tıklayın".to_string(),
                        text_style: SlideTextStyle {
                            font_family: Some("Segoe UI".to_string()),
                            font_size_pt: Some(20.0),
                            bold: false,
                            italic: false,
                            underline: false,
                            color: Some("#605E5C".to_string()),
                            align: TextAlign::Center,
                        },
                        fill: None,
                        stroke: None,
                    },
                },
            ],
        }],
    }
}

pub fn open_pptx_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
) -> std::result::Result<Presentation, DeckBackendError> {
    let pres = read_pptx(file_path)?;
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Deck, file_path, None);
    store.save_to_paths(paths)?;
    Ok(pres)
}

pub fn save_pptx_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
    pres: &Presentation,
) -> std::result::Result<(), DeckBackendError> {
    let bytes = write_pptx_bytes(pres)?;
    AtomicWriter::write_bytes(file_path, &bytes)?;
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    store.add(AppId::Deck, file_path, None);
    store.save_to_paths(paths)?;
    Ok(())
}

pub fn export_pdf_to_path(
    file_path: &Path,
    pres: &Presentation,
) -> std::result::Result<(), DeckBackendError> {
    export_presentation_pdf(pres, file_path)?;
    Ok(())
}

pub fn get_recent_files_with_paths(
    paths: &VeltroPaths,
) -> std::result::Result<Vec<RecentFileEntry>, DeckBackendError> {
    let store = RecentFilesStore::load_from_paths(paths)?;
    Ok(store.list(AppId::Deck).to_vec())
}

pub fn remove_recent_file_with_paths(
    paths: &VeltroPaths,
    file_path: &Path,
) -> std::result::Result<Vec<RecentFileEntry>, DeckBackendError> {
    let mut store = RecentFilesStore::load_from_paths(paths)?;
    if store.remove(AppId::Deck, file_path) {
        store.save_to_paths(paths)?;
    }
    Ok(store.list(AppId::Deck).to_vec())
}

pub fn get_settings_with_paths(
    paths: &VeltroPaths,
) -> std::result::Result<AppSettings, DeckBackendError> {
    Ok(AppSettings::load_from_paths(paths)?)
}

pub fn save_settings_with_paths(
    paths: &VeltroPaths,
    settings: &AppSettings,
) -> std::result::Result<(), DeckBackendError> {
    settings.save_to_paths(paths)?;
    Ok(())
}

pub fn save_recovery_with_paths(
    paths: &VeltroPaths,
    doc_id: &str,
    title: &str,
    original_path: Option<String>,
    pres: &Presentation,
) -> std::result::Result<(), DeckBackendError> {
    let payload = serde_json::to_value(pres)?;
    let snapshot = RecoverySnapshot::new(AppId::Deck, doc_id, original_path, title, payload);
    let manager = RecoveryManager::from_paths(paths);
    manager.save(&snapshot)?;
    Ok(())
}

pub fn check_recovery_with_paths(
    paths: &VeltroPaths,
) -> std::result::Result<Vec<RecoverySnapshot>, DeckBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    Ok(manager.list(AppId::Deck)?)
}

pub fn clear_recovery_with_paths(
    paths: &VeltroPaths,
    doc_id: &str,
) -> std::result::Result<(), DeckBackendError> {
    let manager = RecoveryManager::from_paths(paths);
    if doc_id == "*" {
        manager.clear(AppId::Deck)?;
    } else {
        manager.remove(AppId::Deck, doc_id)?;
    }
    Ok(())
}

#[tauri::command]
fn get_initial_file() -> Option<String> {
    extract_initial_pptx_arg(std::env::args())
}

#[tauri::command]
fn new_presentation() -> Presentation {
    create_default_presentation()
}

#[tauri::command]
fn open_pptx(path: String) -> CmdResult<Presentation> {
    let paths = resolve_paths().map_err(String::from)?;
    open_pptx_with_paths(&paths, Path::new(&path)).map_err(String::from)
}

#[tauri::command]
fn save_pptx(path: String, pres: Presentation) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    save_pptx_with_paths(&paths, Path::new(&path), &pres).map_err(String::from)
}

#[tauri::command]
fn export_pdf(path: String, pres: Presentation) -> CmdResult<()> {
    export_pdf_to_path(Path::new(&path), &pres).map_err(String::from)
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
    pres: Presentation,
) -> CmdResult<()> {
    let paths = resolve_paths().map_err(String::from)?;
    save_recovery_with_paths(&paths, &doc_id, &title, original_path, &pres).map_err(String::from)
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
    let exe = std::env::current_exe().map_err(|e| DeckBackendError::Io(e).to_string())?;
    let mut cmd = Command::new(exe);
    if let Some(path) = file_path.filter(|p| !p.trim().is_empty()) {
        cmd.arg(path);
    }
    cmd.spawn()
        .map_err(|e| DeckBackendError::Io(e).to_string())?;
    Ok(())
}

#[tauri::command]
fn register_file_associations() -> CmdResult<String> {
    register_current_exe_associations(AppId::Deck)
        .map_err(|e| DeckBackendError::Core(e).to_string())
}

#[tauri::command]
fn open_default_apps_settings() -> CmdResult<()> {
    open_windows_default_apps_settings().map_err(|e| DeckBackendError::Core(e).to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_initial_file,
            new_presentation,
            open_pptx,
            save_pptx,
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
        .expect("error while running Veltro Deck");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use veltro_core::Theme;
    use veltro_ooxml::ShapeKind;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    fn make_temp_dir(name: &str) -> PathBuf {
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let dir = std::env::temp_dir().join(format!("veltro-deck-{name}-{pid}-{seq}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn sample_presentation() -> Presentation {
        Presentation {
            aspect_ratio: AspectRatio::Ratio16x9,
            theme_id: "veltro-koyu".to_string(),
            slides: vec![
                SlideData {
                    id: "slide-1".to_string(),
                    layout: SlideLayout::Title,
                    background_color: "#0F172A".to_string(),
                    transition: SlideTransition::Fade,
                    notes: "Açılış slaytı konuşmacı notu: ğüşiöçİĞÜŞİÖÇ".to_string(),
                    elements: vec![
                        SlideElement {
                            id: "el-1".to_string(),
                            x: 60.0,
                            y: 120.0,
                            width: 840.0,
                            height: 110.0,
                            rotation: 0.0,
                            z_index: 1,
                            kind: SlideElementKind::TextBox {
                                text: "Veltro Deck — Çeyrek Değerlendirmesi".to_string(),
                                text_style: SlideTextStyle {
                                    font_family: Some("Segoe UI".to_string()),
                                    font_size_pt: Some(36.0),
                                    bold: true,
                                    italic: false,
                                    underline: false,
                                    color: Some("#F8FAFC".to_string()),
                                    align: TextAlign::Center,
                                },
                                fill: None,
                                stroke: None,
                            },
                        },
                        SlideElement {
                            id: "el-2".to_string(),
                            x: 240.0,
                            y: 260.0,
                            width: 480.0,
                            height: 90.0,
                            rotation: 5.0,
                            z_index: 2,
                            kind: SlideElementKind::Shape {
                                shape_kind: ShapeKind::RoundedRect,
                                fill: Some("#EA580C".to_string()),
                                stroke: Some("#FFFFFF".to_string()),
                                stroke_width: 2.0,
                                text: "2026 Stratejik Hedefler".to_string(),
                                text_style: SlideTextStyle {
                                    font_family: Some("Segoe UI".to_string()),
                                    font_size_pt: Some(18.0),
                                    bold: true,
                                    italic: false,
                                    underline: false,
                                    color: Some("#FFFFFF".to_string()),
                                    align: TextAlign::Center,
                                },
                            },
                        },
                    ],
                },
                SlideData {
                    id: "slide-2".to_string(),
                    layout: SlideLayout::TitleAndContent,
                    background_color: "#FFFFFF".to_string(),
                    transition: SlideTransition::Slide,
                    notes: "İkinci slayt tablo açıklaması.".to_string(),
                    elements: vec![SlideElement {
                        id: "el-3".to_string(),
                        x: 80.0,
                        y: 110.0,
                        width: 800.0,
                        height: 220.0,
                        rotation: 0.0,
                        z_index: 1,
                        kind: SlideElementKind::Table {
                            rows: vec![
                                vec!["Bölge".to_string(), "Gelir".to_string(), "Büyüme".to_string()],
                                vec!["İstanbul".to_string(), "₺1.4M".to_string(), "%24".to_string()],
                                vec!["Ankara".to_string(), "₺920B".to_string(), "%18".to_string()],
                            ],
                            header_fill: Some("#EA580C".to_string()),
                            cell_fill: Some("#FFF7ED".to_string()),
                            text_color: Some("#1E293B".to_string()),
                        },
                    }],
                },
            ],
        }
    }

    #[test]
    fn extracts_initial_pptx_argument() {
        assert_eq!(
            extract_initial_pptx_arg(["veltro-deck.exe", "--flag", "C:\\sunumlar\\yilsonu.PPTX"]),
            Some("C:\\sunumlar\\yilsonu.PPTX".to_string())
        );
        assert_eq!(
            extract_initial_pptx_arg(["veltro-deck.exe", "--headless", "notes.docx"]),
            None
        );
        assert_eq!(extract_initial_pptx_arg(["veltro-deck.exe"]), None);
    }

    #[test]
    fn default_presentation_is_16x9_with_title_slide() {
        let pres = create_default_presentation();
        assert_eq!(pres.aspect_ratio, AspectRatio::Ratio16x9);
        assert_eq!(pres.slides.len(), 1);
        assert_eq!(pres.slides[0].layout, SlideLayout::Title);
        assert_eq!(pres.slides[0].elements.len(), 2);
    }

    #[test]
    fn pptx_save_open_and_recent_files_round_trip() {
        let root = make_temp_dir("pptx-rt");
        let paths = VeltroPaths::with_root(root.join("veltro"));
        paths.ensure_dirs().expect("ensure dirs");

        let pptx_path = root.join("sunum.pptx");
        let pres = sample_presentation();

        save_pptx_with_paths(&paths, &pptx_path, &pres).expect("save pptx");
        assert!(pptx_path.exists());

        let loaded = open_pptx_with_paths(&paths, &pptx_path).expect("open pptx");
        assert_eq!(loaded.aspect_ratio, pres.aspect_ratio);
        assert_eq!(loaded.theme_id, pres.theme_id);
        assert_eq!(loaded.slides.len(), pres.slides.len());
        assert_eq!(loaded.slides[0].notes, pres.slides[0].notes);
        assert_eq!(loaded.slides[0].transition, SlideTransition::Fade);
        assert_eq!(loaded.slides[1].transition, SlideTransition::Slide);
        assert_eq!(loaded.slides[0].elements.len(), 2);
        assert_eq!(loaded.slides[1].elements.len(), 1);

        let recents = get_recent_files_with_paths(&paths).expect("get recents");
        assert_eq!(recents.len(), 1);
        assert_eq!(recents[0].title, "sunum.pptx");
        assert_eq!(recents[0].app_id, AppId::Deck);

        let after_remove =
            remove_recent_file_with_paths(&paths, &pptx_path).expect("remove recent");
        assert!(after_remove.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pdf_export_writes_valid_pdf_header() {
        let root = make_temp_dir("pdf-export");
        let pdf_path = root.join("sunum.pdf");
        let pres = sample_presentation();

        export_pdf_to_path(&pdf_path, &pres).expect("export pdf");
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
            ribbon_collapsed: false,
            autosave_interval_secs: 30,
            dark_canvas: true,
        };
        save_settings_with_paths(&paths, &settings).expect("save settings");
        let loaded_settings = get_settings_with_paths(&paths).expect("load settings");
        assert_eq!(loaded_settings, settings);

        let pres = sample_presentation();
        save_recovery_with_paths(
            &paths,
            "deck-456",
            "Taslak Sunum",
            Some("C:\\Sunumlar\\taslak.pptx".to_string()),
            &pres,
        )
        .expect("save recovery");

        let snapshots = check_recovery_with_paths(&paths).expect("check recovery");
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].doc_id, "deck-456");
        assert_eq!(snapshots[0].title, "Taslak Sunum");
        assert_eq!(snapshots[0].app_id, AppId::Deck);

        let recovered_pres: Presentation =
            serde_json::from_value(snapshots[0].payload.clone()).expect("deserialize pres");
        assert_eq!(recovered_pres, pres);

        clear_recovery_with_paths(&paths, "deck-456").expect("clear recovery");
        let remaining = check_recovery_with_paths(&paths).expect("check recovery after clear");
        assert!(remaining.is_empty());

        let _ = fs::remove_dir_all(&root);
    }
}
