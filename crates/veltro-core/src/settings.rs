//! Global application settings persisted atomically in JSON.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

use crate::atomic::AtomicWriter;
use crate::error::{CoreError, Result};
use crate::paths::VeltroPaths;

/// Default auto-save interval in seconds.
pub const DEFAULT_AUTOSAVE_INTERVAL_SECS: u64 = 30;

/// UI color theme shared across Veltro desktop apps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Theme {
    #[default]
    Light,
    Dark,
    #[serde(alias = "cam", alias = "nokta", alias = "nokta-light")]
    CamLight,
    #[serde(alias = "nokta-dark")]
    CamDark,
}

/// Shared desktop settings across Write, Grid, and Deck.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub theme: Theme,
    pub ribbon_collapsed: bool,
    pub autosave_interval_secs: u64,
    /// Darkens the working surface (page, grid, slide canvas) while a dark theme is active.
    /// Display-only: never affects saved files, PDF export, printing, or presenter mode.
    #[serde(default = "default_dark_canvas")]
    pub dark_canvas: bool,
}

/// Default for [`AppSettings::dark_canvas`]: dark themes darken the working surface.
pub const fn default_dark_canvas() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: Theme::Light,
            ribbon_collapsed: false,
            autosave_interval_secs: DEFAULT_AUTOSAVE_INTERVAL_SECS,
            dark_canvas: default_dark_canvas(),
        }
    }
}

impl AppSettings {
    /// Loads settings from `path`, returning `AppSettings::default()` if the file does not exist.
    pub fn load(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        match fs::read(path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(err) => Err(CoreError::io(path, err)),
        }
    }

    /// Loads settings from the resolved `VeltroPaths::settings_path()`.
    pub fn load_from_paths(paths: &VeltroPaths) -> Result<Self> {
        Self::load(paths.settings_path())
    }

    /// Saves settings atomically to `path`.
    pub fn save(&self, path: impl AsRef<Path>) -> Result<()> {
        AtomicWriter::write_json(path, self)
    }

    /// Saves settings atomically to `VeltroPaths::settings_path()`.
    pub fn save_to_paths(&self, paths: &VeltroPaths) -> Result<()> {
        self.save(paths.settings_path())
    }
}
