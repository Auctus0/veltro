//! Core domain types, recent-files/settings persistence, atomic writes, and crash recovery
//! for Veltro Office (`Write`, `Grid`, `Deck`).

pub mod app_id;
pub mod atomic;
pub mod error;
pub mod paths;
pub mod recent;
pub mod recovery;
pub mod settings;

pub use app_id::AppId;
pub use atomic::AtomicWriter;
pub use error::{CoreError, Result};
pub use paths::VeltroPaths;
pub use recent::{
    MAX_RECENT_FILES, RecentFileEntry, RecentFilesStore, clean_display_path, normalized_path_key,
};
pub use recovery::{RecoveryManager, RecoverySnapshot};
pub use settings::{AppSettings, DEFAULT_AUTOSAVE_INTERVAL_SECS, Theme};

/// Returns the crate version string.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests;
