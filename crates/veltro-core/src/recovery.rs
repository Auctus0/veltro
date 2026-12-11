//! Crash recovery snapshot manager backed by atomic JSON files.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::app_id::AppId;
use crate::atomic::AtomicWriter;
use crate::error::{CoreError, Result};
use crate::paths::VeltroPaths;

/// Auto-saved crash recovery snapshot for an open document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecoverySnapshot {
    pub doc_id: String,
    pub app_id: AppId,
    pub original_path: Option<String>,
    pub title: String,
    pub updated_at: DateTime<Utc>,
    pub payload: serde_json::Value,
}

impl RecoverySnapshot {
    /// Creates a new snapshot stamped with `Utc::now()`.
    pub fn new(
        app_id: AppId,
        doc_id: impl Into<String>,
        original_path: Option<String>,
        title: impl Into<String>,
        payload: serde_json::Value,
    ) -> Self {
        Self {
            doc_id: doc_id.into(),
            app_id,
            original_path,
            title: title.into(),
            updated_at: Utc::now(),
            payload,
        }
    }
}

/// Manages saving, listing, loading, and clearing crash recovery snapshots on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecoveryManager {
    recovery_root: PathBuf,
}

impl RecoveryManager {
    /// Creates a `RecoveryManager` storing snapshots beneath `recovery_root`.
    pub fn new(recovery_root: impl Into<PathBuf>) -> Self {
        Self {
            recovery_root: recovery_root.into(),
        }
    }

    /// Creates a `RecoveryManager` using `VeltroPaths::recovery_root_dir()`.
    pub fn from_paths(paths: &VeltroPaths) -> Self {
        Self::new(paths.recovery_root_dir())
    }

    /// Returns the root directory used by this manager.
    pub fn recovery_root(&self) -> &Path {
        &self.recovery_root
    }

    /// Returns the directory containing recovery snapshots for `app_id`.
    pub fn app_dir(&self, app_id: AppId) -> PathBuf {
        self.recovery_root.join(app_id.as_str())
    }

    /// Saves `snapshot` atomically, returning the path of the written snapshot file.
    pub fn save(&self, snapshot: &RecoverySnapshot) -> Result<PathBuf> {
        let path = self.snapshot_path(snapshot.app_id, &snapshot.doc_id)?;
        AtomicWriter::write_json(&path, snapshot)?;
        Ok(path)
    }

    /// Lists all valid recovery snapshots for `app_id`, ordered most-recently-updated first.
    pub fn list(&self, app_id: AppId) -> Result<Vec<RecoverySnapshot>> {
        let dir = self.app_dir(app_id);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(CoreError::io(&dir, err)),
        };

        let mut snapshots = Vec::new();
        for entry_res in entries {
            let entry = entry_res.map_err(|e| CoreError::io(&dir, e))?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            if !path.is_file() {
                continue;
            }
            let bytes = fs::read(&path).map_err(|e| CoreError::io(&path, e))?;
            let snapshot: RecoverySnapshot = serde_json::from_slice(&bytes)?;
            snapshots.push(snapshot);
        }

        snapshots.sort_by_key(|a| std::cmp::Reverse(a.updated_at));
        Ok(snapshots)
    }

    /// Loads a single snapshot by `app_id` and `doc_id`, returning `Ok(None)` if absent.
    pub fn load(&self, app_id: AppId, doc_id: &str) -> Result<Option<RecoverySnapshot>> {
        let path = self.snapshot_path(app_id, doc_id)?;
        match fs::read(&path) {
            Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(CoreError::io(&path, err)),
        }
    }

    /// Removes a single snapshot by `app_id` and `doc_id`, returning `true` if a file was deleted.
    pub fn remove(&self, app_id: AppId, doc_id: &str) -> Result<bool> {
        let path = self.snapshot_path(app_id, doc_id)?;
        match fs::remove_file(&path) {
            Ok(()) => Ok(true),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(err) => Err(CoreError::io(&path, err)),
        }
    }

    /// Removes all recovery snapshots for `app_id`, returning the number of deleted files.
    pub fn clear(&self, app_id: AppId) -> Result<usize> {
        let dir = self.app_dir(app_id);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(0),
            Err(err) => return Err(CoreError::io(&dir, err)),
        };

        let mut removed = 0;
        for entry_res in entries {
            let entry = entry_res.map_err(|e| CoreError::io(&dir, e))?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("json") && path.is_file() {
                fs::remove_file(&path).map_err(|e| CoreError::io(&path, e))?;
                removed += 1;
            }
        }
        Ok(removed)
    }

    fn snapshot_path(&self, app_id: AppId, doc_id: &str) -> Result<PathBuf> {
        validate_doc_id(doc_id)?;
        Ok(self.app_dir(app_id).join(format!("{doc_id}.json")))
    }
}

fn validate_doc_id(doc_id: &str) -> Result<()> {
    if doc_id.is_empty()
        || doc_id == "."
        || doc_id == ".."
        || doc_id.contains('/')
        || doc_id.contains('\\')
        || doc_id.contains("..")
        || doc_id.contains('\0')
    {
        return Err(CoreError::InvalidInput(format!(
            "invalid recovery doc_id '{doc_id}'"
        )));
    }
    Ok(())
}
