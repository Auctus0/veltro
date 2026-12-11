use super::*;
use chrono::{Duration, Utc};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Self {
        let path = std::env::temp_dir().join(format!("veltro-core-{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&path).expect("create temp test dir");
        Self { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[test]
fn settings_dark_canvas_default_compat_and_roundtrip() {
    // Default is enabled.
    assert!(AppSettings::default().dark_canvas);
    assert!(settings::default_dark_canvas());

    // Legacy JSON written before `dark_canvas` existed keeps the default (true).
    let legacy: AppSettings = serde_json::from_str(
        r#"{"theme":"cam-dark","ribbon_collapsed":true,"autosave_interval_secs":60}"#,
    )
    .unwrap();
    assert_eq!(legacy.theme, Theme::CamDark);
    assert!(legacy.ribbon_collapsed);
    assert_eq!(legacy.autosave_interval_secs, 60);
    assert!(legacy.dark_canvas);

    // Explicit `false` survives a serialize/deserialize roundtrip and a disk roundtrip.
    let disabled = AppSettings {
        theme: Theme::Dark,
        dark_canvas: false,
        ..AppSettings::default()
    };
    let json = serde_json::to_string(&disabled).unwrap();
    assert!(json.contains(r#""dark_canvas":false"#));
    assert_eq!(serde_json::from_str::<AppSettings>(&json).unwrap(), disabled);

    let tmp = TempDir::new("settings-dark-canvas");
    let paths = VeltroPaths::with_root(tmp.path());
    disabled.save_to_paths(&paths).unwrap();
    let reloaded = AppSettings::load_from_paths(&paths).unwrap();
    assert!(!reloaded.dark_canvas);
    assert_eq!(reloaded, disabled);
}

#[test]
fn app_id_roundtrip_and_parsing() {
    for (id, text) in [
        (AppId::Write, "write"),
        (AppId::Grid, "grid"),
        (AppId::Deck, "deck"),
    ] {
        assert_eq!(id.as_str(), text);
        assert_eq!(id.to_string(), text);
        assert_eq!(text.parse::<AppId>().unwrap(), id);
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(json, format!("\"{text}\""));
        assert_eq!(serde_json::from_str::<AppId>(&json).unwrap(), id);
    }
    assert!("invalid".parse::<AppId>().is_err());
}

#[test]
fn paths_resolve_and_custom_root() {
    let resolved = VeltroPaths::resolve().expect("ProjectDirs should resolve on Windows");
    assert!(resolved.config_dir().to_string_lossy().contains("Veltro"));

    let tmp = TempDir::new("paths");
    let custom = VeltroPaths::with_root(tmp.path());
    custom.ensure_dirs().unwrap();
    assert!(custom.config_dir().exists());
    assert!(custom.data_dir().exists());
    assert!(custom.recovery_root_dir().exists());
    assert_eq!(custom.settings_path(), tmp.path().join("config").join("settings.json"));
    assert_eq!(
        custom.recent_files_path(),
        tmp.path().join("config").join("recent_files.json")
    );
    assert_eq!(
        custom.recovery_dir(AppId::Grid),
        tmp.path().join("data").join("recovery").join("grid")
    );
}

#[test]
fn settings_defaults_partial_and_roundtrip() {
    let tmp = TempDir::new("settings");
    let paths = VeltroPaths::with_root(tmp.path());

    // Missing file returns defaults.
    let defaults = AppSettings::load_from_paths(&paths).unwrap();
    assert_eq!(defaults.theme, Theme::Light);
    assert!(!defaults.ribbon_collapsed);
    assert_eq!(defaults.autosave_interval_secs, 30);
    assert!(defaults.dark_canvas);

    // Save modified settings atomically and reload.
    let custom = AppSettings {
        theme: Theme::Dark,
        ribbon_collapsed: true,
        autosave_interval_secs: 45,
        dark_canvas: false,
    };
    custom.save_to_paths(&paths).unwrap();
    let loaded = AppSettings::load_from_paths(&paths).unwrap();
    assert_eq!(loaded, custom);

    // Partial JSON fills missing fields with defaults.
    AtomicWriter::write_str(paths.settings_path(), r#"{"theme":"dark"}"#).unwrap();
    let partial = AppSettings::load_from_paths(&paths).unwrap();
    assert_eq!(partial.theme, Theme::Dark);
    assert!(!partial.ribbon_collapsed);
    assert_eq!(partial.autosave_interval_secs, 30);
    assert!(partial.dark_canvas);

    // Roundtrip all Theme variants (kebab-case) and verify legacy aliases.
    for (theme, expected_json) in [
        (Theme::Light, r#""light""#),
        (Theme::Dark, r#""dark""#),
        (Theme::CamLight, r#""cam-light""#),
        (Theme::CamDark, r#""cam-dark""#),
    ] {
        assert_eq!(serde_json::to_string(&theme).unwrap(), expected_json);
        assert_eq!(serde_json::from_str::<Theme>(expected_json).unwrap(), theme);

        let settings = AppSettings {
            theme,
            ribbon_collapsed: false,
            autosave_interval_secs: DEFAULT_AUTOSAVE_INTERVAL_SECS,
            dark_canvas: true,
        };
        settings.save_to_paths(&paths).unwrap();
        let reloaded = AppSettings::load_from_paths(&paths).unwrap();
        assert_eq!(reloaded, settings);
    }

    for (raw_theme, expected_theme) in [
        ("cam", Theme::CamLight),
        ("nokta", Theme::CamLight),
        ("nokta-light", Theme::CamLight),
        ("nokta-dark", Theme::CamDark),
    ] {
        let json = format!(r#"{{"theme":"{raw_theme}"}}"#);
        AtomicWriter::write_str(paths.settings_path(), &json).unwrap();
        let aliased = AppSettings::load_from_paths(&paths).unwrap();
        assert_eq!(aliased.theme, expected_theme);
    }
}

#[test]
fn atomic_writer_overwrites_cleanly_without_leftover_tmp() {
    let tmp = TempDir::new("atomic");
    let target = tmp.path().join("nested").join("belge.txt");

    AtomicWriter::write_str(&target, "İlk içerik: ğĞüÜşŞıİöÖçÇ").unwrap();
    assert_eq!(
        fs::read_to_string(&target).unwrap(),
        "İlk içerik: ğĞüÜşŞıİöÖçÇ"
    );

    AtomicWriter::write_str(&target, "Güncellenmiş içerik").unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), "Güncellenmiş içerik");

    // Ensure no leftover .tmp files remain in parent directory.
    let entries: Vec<_> = fs::read_dir(target.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(entries, vec!["belge.txt".to_string()]);
}

#[test]
fn recent_files_dedup_ordering_cap_and_persistence() {
    let tmp = TempDir::new("recent");
    let paths = VeltroPaths::with_root(tmp.path());
    let mut store = RecentFilesStore::new();
    let base = Utc::now();

    // Add 25 distinct files to Write; only the 20 most recent should remain.
    for i in 0..25 {
        let p = format!(r"C:\Belgeler\rapor_{i:02}.docx");
        store.add_at(AppId::Write, &p, None, base + Duration::seconds(i as i64));
    }

    let write_list = store.list(AppId::Write);
    assert_eq!(write_list.len(), MAX_RECENT_FILES);
    assert_eq!(write_list[0].title, "rapor_24.docx");
    assert_eq!(write_list[19].title, "rapor_05.docx");

    // Re-adding an existing file with different slash style / `.` / casing promotes it to front without duplicating.
    let variant_path = if cfg!(windows) {
        r"c:/belgeler/./rapor_10.docx"
    } else {
        r"C:\Belgeler\rapor_10.docx"
    };
    store.add_at(
        AppId::Write,
        variant_path,
        Some("Özel Başlık"),
        base + Duration::seconds(100),
    );
    let write_list = store.list(AppId::Write);
    assert_eq!(write_list.len(), MAX_RECENT_FILES);
    assert_eq!(write_list[0].title, "Özel Başlık");
    assert_eq!(
        write_list
            .iter()
            .filter(|e| e.path.to_ascii_lowercase().contains("rapor_10.docx"))
            .count(),
        1
    );

    // Other apps remain isolated.
    store.add(AppId::Grid, r"C:\Tablolar\bütçe.xlsx", Some("Bütçe 2026"));
    assert_eq!(store.list(AppId::Grid).len(), 1);
    assert!(store.list(AppId::Deck).is_empty());

    // Persist and reload.
    store.save_to_paths(&paths).unwrap();
    let reloaded = RecentFilesStore::load_from_paths(&paths).unwrap();
    assert_eq!(reloaded, store);

    // Remove and clear.
    let mut mut_store = reloaded;
    assert!(mut_store.remove(AppId::Write, r"C:\Belgeler\rapor_10.docx"));
    assert_eq!(mut_store.list(AppId::Write).len(), MAX_RECENT_FILES - 1);
    assert!(!mut_store.remove(AppId::Write, r"C:\Belgeler\nonexistent.docx"));
    mut_store.clear(AppId::Write);
    assert!(mut_store.list(AppId::Write).is_empty());
    assert_eq!(mut_store.list(AppId::Grid).len(), 1);
}

#[test]
fn recovery_manager_save_list_load_remove_clear() {
    let tmp = TempDir::new("recovery");
    let paths = VeltroPaths::with_root(tmp.path());
    let mgr = RecoveryManager::from_paths(&paths);

    assert!(mgr.list(AppId::Write).unwrap().is_empty());
    assert!(mgr.load(AppId::Write, "missing").unwrap().is_none());

    let t0 = Utc::now();
    let s1 = RecoverySnapshot {
        doc_id: "doc-1".to_string(),
        app_id: AppId::Write,
        original_path: Some(r"C:\Docs\ilk.docx".to_string()),
        title: "İlk Belge".to_string(),
        updated_at: t0,
        payload: json!({ "blocks": ["Merhaba ğüşiöç"] }),
    };
    let s2 = RecoverySnapshot {
        doc_id: "doc-2".to_string(),
        app_id: AppId::Write,
        original_path: None,
        title: "İsimsiz Belge".to_string(),
        updated_at: t0 + Duration::seconds(15),
        payload: json!({ "blocks": ["İkinci"] }),
    };
    let s_deck = RecoverySnapshot::new(
        AppId::Deck,
        "deck-1",
        None,
        "Sunum",
        json!({ "slides": 3 }),
    );

    mgr.save(&s1).unwrap();
    mgr.save(&s2).unwrap();
    mgr.save(&s_deck).unwrap();

    // Listed newest-first and isolated by app.
    let write_list = mgr.list(AppId::Write).unwrap();
    assert_eq!(write_list.len(), 2);
    assert_eq!(write_list[0].doc_id, "doc-2");
    assert_eq!(write_list[1].doc_id, "doc-1");
    assert_eq!(mgr.list(AppId::Deck).unwrap().len(), 1);

    // Load single.
    let loaded = mgr.load(AppId::Write, "doc-1").unwrap().unwrap();
    assert_eq!(loaded, s1);

    // Reject path traversal doc_id.
    assert!(mgr.load(AppId::Write, "../evil").is_err());
    assert!(mgr.load(AppId::Write, "").is_err());

    // Remove single and clear remaining.
    assert!(mgr.remove(AppId::Write, "doc-1").unwrap());
    assert!(!mgr.remove(AppId::Write, "doc-1").unwrap());
    assert_eq!(mgr.list(AppId::Write).unwrap().len(), 1);
    assert_eq!(mgr.clear(AppId::Write).unwrap(), 1);
    assert!(mgr.list(AppId::Write).unwrap().is_empty());
    assert_eq!(mgr.list(AppId::Deck).unwrap().len(), 1);
}

#[test]
fn windows_assoc_formatting_strips_extended_prefix_and_quotes_paths() {
    let exe = Path::new(r"\\?\C:\Users\PC\AppData\Local\Veltro Write\veltro-write.exe");
    assert_eq!(
        format_default_icon_value(exe).unwrap(),
        r#""C:\Users\PC\AppData\Local\Veltro Write\veltro-write.exe",0"#
    );
    assert_eq!(
        format_open_command(exe).unwrap(),
        r#""C:\Users\PC\AppData\Local\Veltro Write\veltro-write.exe" "%1""#
    );
    assert!(format_default_icon_value(Path::new("   ")).is_err());
    assert!(format_open_command(Path::new("")).is_err());
}

#[test]
fn windows_assoc_plan_covers_all_apps_progids_and_capabilities() {
    let write_plan =
        build_association_plan(AppId::Write, Path::new(r"C:\Apps\veltro-write.exe")).unwrap();
    assert_eq!(write_plan.profile.application_name, "Veltro Write");
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\RegisteredApplications"
            && w.value_name.as_deref() == Some("Veltro Write")
            && w.data == r"Software\Veltro\Write\Capabilities"
    }));
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\Veltro.Write.docx"
            && w.value_name.is_none()
            && w.data == "Veltro Write Belgesi"
    }));
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\Veltro.Write.docx"
            && w.value_name.as_deref() == Some("FriendlyTypeName")
            && w.data == "Veltro Write Belgesi"
    }));
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\Veltro.Write.docx\DefaultIcon"
            && w.data == r#""C:\Apps\veltro-write.exe",0"#
    }));
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\Veltro.Write.docx\shell\open\command"
            && w.data == r#""C:\Apps\veltro-write.exe" "%1""#
    }));
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\.docx"
            && w.value_name.is_none()
            && w.data == "Veltro.Write.docx"
    }));
    assert!(write_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\.docx\OpenWithProgids"
            && w.value_name.as_deref() == Some("Veltro.Write.docx")
            && w.data.is_empty()
    }));

    let grid_plan =
        build_association_plan(AppId::Grid, Path::new(r"C:\Apps\veltro-grid.exe")).unwrap();
    assert_eq!(grid_plan.profile.associations.len(), 2);
    assert!(grid_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Veltro\Grid\Capabilities\FileAssociations"
            && w.value_name.as_deref() == Some(".xlsx")
            && w.data == "Veltro.Grid.xlsx"
    }));
    assert!(grid_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Veltro\Grid\Capabilities\FileAssociations"
            && w.value_name.as_deref() == Some(".csv")
            && w.data == "Veltro.Grid.csv"
    }));
    assert!(grid_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\Veltro.Grid.csv"
            && w.data == "Veltro Grid CSV Dosyası"
    }));

    let deck_plan =
        build_association_plan(AppId::Deck, Path::new(r"C:\Apps\veltro-deck.exe")).unwrap();
    assert!(deck_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\Veltro.Deck.pptx"
            && w.data == "Veltro Deck Sunumu"
    }));
    assert!(deck_plan.writes.iter().any(|w| {
        w.subkey == r"Software\Classes\.pptx"
            && w.value_name.is_none()
            && w.data == "Veltro.Deck.pptx"
    }));
}
