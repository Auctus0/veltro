//! Standard directory resolution for Veltro Office configuration, data, and recovery.

use directories::ProjectDirs;
use std::fs;
use std::path::{Path, PathBuf};

use crate::app_id::AppId;
use crate::error::{CoreError, Result};

/// Resolved filesystem directories for Veltro Office desktop apps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VeltroPaths {
    config_dir: PathBuf,
    data_dir: PathBuf,
}

impl VeltroPaths {
    /// Resolves platform-standard directories via `directories::ProjectDirs::from("com", "veltro", "Veltro")`.
    pub fn resolve() -> Result<Self> {
        let proj = ProjectDirs::from("com", "veltro", "Veltro")
            .ok_or(CoreError::DirectoryResolution)?;
        Ok(Self {
            config_dir: proj.config_dir().to_path_buf(),
            data_dir: proj.data_local_dir().to_path_buf(),
        })
    }

    /// Creates a deterministic `VeltroPaths` rooted at `root` for unit tests and portable profiles.
    pub fn with_root(root: impl AsRef<Path>) -> Self {
        let root = root.as_ref();
        Self {
            config_dir: root.join("config"),
            data_dir: root.join("data"),
        }
    }

    /// Directory storing shared configuration (`settings.json`, `recent_files.json`).
    pub fn config_dir(&self) -> &Path {
        &self.config_dir
    }

    /// Directory storing application data and crash recovery snapshots.
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// Path to `settings.json`.
    pub fn settings_path(&self) -> PathBuf {
        self.config_dir.join("settings.json")
    }

    /// Path to `recent_files.json`.
    pub fn recent_files_path(&self) -> PathBuf {
        self.config_dir.join("recent_files.json")
    }

    /// Root directory for crash recovery snapshots.
    pub fn recovery_root_dir(&self) -> PathBuf {
        self.data_dir.join("recovery")
    }

    /// App-specific directory for crash recovery snapshots.
    pub fn recovery_dir(&self, app_id: AppId) -> PathBuf {
        self.recovery_root_dir().join(app_id.as_str())
    }

    /// Creates all base directories if they do not exist yet.
    pub fn ensure_dirs(&self) -> Result<()> {
        for dir in [&self.config_dir, &self.data_dir, &self.recovery_root_dir()] {
            fs::create_dir_all(dir).map_err(|e| CoreError::io(dir, e))?;
        }
        Ok(())
    }
}
