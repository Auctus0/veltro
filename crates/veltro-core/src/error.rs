//! Error types for `veltro-core`.

use std::path::PathBuf;
use thiserror::Error;

/// Unified result alias for `veltro-core`.
pub type Result<T> = std::result::Result<T, CoreError>;

/// Errors returned by `veltro-core` infrastructure operations.
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("I/O error at {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("JSON serialization error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Could not resolve Veltro application directories")]
    DirectoryResolution,

    #[error("Invalid input: {0}")]
    InvalidInput(String),
}

impl CoreError {
    pub(crate) fn io(path: impl Into<PathBuf>, source: std::io::Error) -> Self {
        Self::Io {
            path: path.into(),
            source,
        }
    }
}
