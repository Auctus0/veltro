//! Core domain types, recent-files/settings persistence, atomic writes, and crash recovery
//! for Veltro Office (`Write`, `Grid`, `Deck`).

pub mod app_id;
pub mod atomic;
pub mod error;
pub mod paths;
pub mod recent;
pub mod recovery;
pub mod settings;
pub mod windows_assoc;

pub use app_id::AppId;
pub use atomic::AtomicWriter;
pub use error::{CoreError, Result};
pub use paths::VeltroPaths;
pub use recent::{
    MAX_RECENT_FILES, RecentFileEntry, RecentFilesStore, clean_display_path, normalized_path_key,
};
pub use recovery::{RecoveryManager, RecoverySnapshot};
pub use settings::{AppSettings, DEFAULT_AUTOSAVE_INTERVAL_SECS, Theme};
pub use windows_assoc::{
    AppAssociationProfile, AssociationPlan, FileAssociationSpec, RegistryValueWrite,
    app_association_profile, build_association_plan, format_default_icon_value,
    format_open_command, open_windows_default_apps_settings, register_current_exe_associations,
    register_windows_file_associations,
};

/// Returns the crate version string.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests;
