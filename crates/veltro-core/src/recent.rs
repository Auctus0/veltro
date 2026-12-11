//! Recent files store with per-app deduplication, ordering, and atomic JSON persistence.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::app_id::AppId;
use crate::atomic::AtomicWriter;
use crate::error::{CoreError, Result};
use crate::paths::VeltroPaths;

/// Maximum number of recent file entries retained per application.
pub const MAX_RECENT_FILES: usize = 20;

/// Single entry in the recent-files list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentFileEntry {
    pub path: String,
    pub title: String,
    pub app_id: AppId,
    pub opened_at: DateTime<Utc>,
}

/// Persistent store tracking up to `MAX_RECENT_FILES` entries per `AppId`, most-recent-first.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RecentFilesStore {
    entries: BTreeMap<AppId, Vec<RecentFileEntry>>,
}

impl RecentFilesStore {
    /// Creates an empty `RecentFilesStore`.
    pub fn new() -> Self {
        Self::default()
    }

    /// Loads recent files from `path`, returning an empty store if the file does not exist.
    pub fn load(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        match fs::read(path) {
            Ok(bytes) => {
                let mut store: Self = serde_json::from_slice(&bytes)?;
                store.normalize_loaded();
                Ok(store)
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(err) => Err(CoreError::io(path, err)),
        }
    }

    /// Loads recent files from `VeltroPaths::recent_files_path()`.
    pub fn load_from_paths(paths: &VeltroPaths) -> Result<Self> {
        Self::load(paths.recent_files_path())
    }

    /// Saves the store atomically to `path`.
    pub fn save(&self, path: impl AsRef<Path>) -> Result<()> {
        AtomicWriter::write_json(path, self)
    }

    /// Saves the store atomically to `VeltroPaths::recent_files_path()`.
    pub fn save_to_paths(&self, paths: &VeltroPaths) -> Result<()> {
        self.save(paths.recent_files_path())
    }

    /// Adds or promotes a file in the recent list for `app_id`, deduplicating by normalized path.
    pub fn add(
        &mut self,
        app_id: AppId,
        path: impl AsRef<Path>,
        title: Option<&str>,
    ) {
        self.add_at(app_id, path, title, Utc::now());
    }

    /// Adds or promotes a file with an explicit timestamp (useful for deterministic tests).
    pub fn add_at(
        &mut self,
        app_id: AppId,
        path: impl AsRef<Path>,
        title: Option<&str>,
        opened_at: DateTime<Utc>,
    ) {
        let display_path = clean_display_path(path.as_ref());
        let key = normalized_path_key(&display_path);
        if key.is_empty() {
            return;
        }

        let resolved_title = match title.map(str::trim).filter(|t| !t.is_empty()) {
            Some(t) => t.to_string(),
            None => Path::new(&display_path)
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|n| !n.is_empty())
                .unwrap_or(&display_path)
                .to_string(),
        };

        let list = self.entries.entry(app_id).or_default();
        list.retain(|entry| normalized_path_key(&entry.path) != key);
        list.insert(
            0,
            RecentFileEntry {
                path: display_path,
                title: resolved_title,
                app_id,
                opened_at,
            },
        );
        list.truncate(MAX_RECENT_FILES);
    }

    /// Lists recent entries for `app_id` in most-recent-first order.
    pub fn list(&self, app_id: AppId) -> &[RecentFileEntry] {
        self.entries.get(&app_id).map(Vec::as_slice).unwrap_or(&[])
    }

    /// Removes the matching path for `app_id`, returning `true` if an entry was removed.
    pub fn remove(&mut self, app_id: AppId, path: impl AsRef<Path>) -> bool {
        let key = normalized_path_key(&clean_display_path(path.as_ref()));
        let Some(list) = self.entries.get_mut(&app_id) else {
            return false;
        };
        let before = list.len();
        list.retain(|entry| normalized_path_key(&entry.path) != key);
        let removed = list.len() != before;
        if list.is_empty() {
            self.entries.remove(&app_id);
        }
        removed
    }

    /// Clears all recent entries for `app_id`.
    pub fn clear(&mut self, app_id: AppId) {
        self.entries.remove(&app_id);
    }

    fn normalize_loaded(&mut self) {
        for (app_id, list) in &mut self.entries {
            let mut seen = Vec::<String>::with_capacity(list.len());
            let mut deduped = Vec::<RecentFileEntry>::with_capacity(list.len().min(MAX_RECENT_FILES));
            for mut entry in list.drain(..) {
                entry.app_id = *app_id;
                entry.path = clean_display_path(Path::new(&entry.path));
                let key = normalized_path_key(&entry.path);
                if key.is_empty() || seen.contains(&key) {
                    continue;
                }
                seen.push(key);
                deduped.push(entry);
                if deduped.len() >= MAX_RECENT_FILES {
                    break;
                }
            }
            *list = deduped;
        }
    }
}

/// Lexically cleans `.` and `..` components and strips Windows `\\?\` extended prefix without
/// requiring the target file to exist on disk.
pub fn clean_display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let without_verbatim = trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed);
    let normalized_sep = if cfg!(windows) {
        without_verbatim.replace('/', "\\")
    } else {
        without_verbatim.replace('\\', "/")
    };

    let mut out = PathBuf::new();
    for comp in Path::new(&normalized_sep).components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(
                    out.components().next_back(),
                    Some(Component::RootDir | Component::Prefix(_))
                ) {
                    out.pop();
                }
            }
            other => out.push(other.as_os_str()),
        }
    }

    let result = out.to_string_lossy().into_owned();
    if result.is_empty() {
        normalized_sep
    } else {
        result
    }
}

/// Produces a canonical comparison key for deduplication (case-insensitive on Windows).
pub fn normalized_path_key(path: &str) -> String {
    let cleaned = clean_display_path(Path::new(path));
    if cfg!(windows) {
        cleaned.replace('/', "\\").to_lowercase()
    } else {
        cleaned
    }
}
